import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import { dispatchPushNotification } from '../db/firebase';
import { getPersonalRecord } from './facebookPersonalStore';
import { resolveUpload, type UploadedFile } from './facebookService';
import type { PostExtras } from './postExtras';
import { createStory } from './personalStory';
import { openSession, UnsureError, uploadPhoto } from './personalWeb';
import { expandSpin } from '../utils/spintax';

/**
 * Đăng bài lên tường nick cá nhân. Facebook không có API cho việc này nên có hai cách:
 * - remind: tới giờ thì báo, người dùng tự bấm đăng trên app Facebook.
 * - auto: gửi đúng lệnh mà trang web Facebook gửi khi bấm Đăng, bằng cookie của nick.
 */
export type PersonalPostMode = 'remind' | 'auto';
export type PersonalPostAudience = 'EVERYONE' | 'FRIENDS' | 'SELF';

export interface PersonalPost {
  id: string;
  accountId: string;
  mode: PersonalPostMode;
  text: string;
  files: UploadedFile[];
  audience: PersonalPostAudience;
  at: number;
  createdAt: number;
  doneAt: number;
  /** due = tới giờ, chờ người dùng tự đăng */
  state: 'scheduled' | 'running' | 'due' | 'done' | 'failed';
  error: string;
  /** Mất liên lạc sau khi đã gửi lệnh đăng: có thể bài đã lên rồi */
  unsure: boolean;
  url: string;
  /** Bài tạo từ bản cũ không có */
  extras?: PostExtras;
}

const MAX_TEXT = 20_000;
const MAX_PHOTOS = 10;
const MAX_PHOTO_MB = 10;
const MAX_VIDEO_MB = 50;
const MAX_AHEAD_MS = 60 * 24 * 60 * 60_000;
const MAX_KEPT = 200;
const TICK_MS = 15_000;
/** Đăng dày dễ bị khóa nick, nên giới hạn ngay trên worker */
const AUTO_GAP_MS = 30 * 60_000;
const AUTO_PER_DAY = 5;
const DAY_MS = 24 * 60 * 60_000;
/** Worker tắt đúng lúc tới giờ: trễ hơn chừng này thì không tự đăng nữa */
const LATE_MS = 60 * 60_000;

const filePath = path.join(env.dataDir, 'facebook-personal-posts.enc');
let posts: PersonalPost[] | null = null;
let timer: NodeJS.Timeout | null = null;
let queue: Promise<void> = Promise.resolve();

function load(): PersonalPost[] {
  if (!posts) {
    posts = fs.existsSync(filePath)
      ? decryptJson<PersonalPost[]>(JSON.parse(fs.readFileSync(filePath, 'utf8')) as EncryptedBlob)
      : [];
  }
  return posts;
}

function save(next: PersonalPost[]): void {
  const waiting = next.filter((p) => ['scheduled', 'running', 'due'].includes(p.state));
  const finished = next
    .filter((p) => !waiting.includes(p))
    .sort((a, b) => b.doneAt - a.doneAt)
    .slice(0, MAX_KEPT);
  const kept = [...waiting, ...finished];
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(encryptJson(kept)), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
  posts = kept;
}

function patch(id: string, change: Partial<PersonalPost>): void {
  save(load().map((p) => (p.id === id ? { ...p, ...change } : p)));
}

const finish = (id: string, change: Partial<PersonalPost>): void =>
  patch(id, { ...change, doneAt: Date.now() });

export const listPersonalPosts = (): PersonalPost[] =>
  [...load()].sort((a, b) => (b.doneAt || b.at) - (a.doneAt || a.at));

/** Bài chắc chắn chưa lên thì không tính vào giới hạn */
function assertAutoPace(accountId: string, at: number, self = ''): void {
  const others = load().filter(
    (p) =>
      p.id !== self &&
      p.mode === 'auto' &&
      p.accountId === accountId &&
      (p.state !== 'failed' || p.unsure)
  );
  const when = (p: PersonalPost) => p.doneAt || p.at;
  if (others.some((p) => Math.abs(when(p) - at) < AUTO_GAP_MS)) {
    throw new Error('Hai bài tự đăng của cùng một nick phải cách nhau ít nhất 30 phút');
  }
  if (others.filter((p) => Math.abs(when(p) - at) < DAY_MS).length >= AUTO_PER_DAY) {
    throw new Error(`Mỗi nick chỉ tự đăng tối đa ${AUTO_PER_DAY} bài trong 24 giờ để tránh bị khoá`);
  }
}

export interface NewPersonalPost {
  id: string;
  accountId: string;
  mode: PersonalPostMode;
  text: string;
  files: UploadedFile[];
  audience: PersonalPostAudience;
  /** 0 = ngay bây giờ */
  at: number;
  extras: PostExtras;
}

/** Gọi lại cùng mã thì trả về bài đã có, không tạo thêm bài nữa. */
export async function createPersonalPost(input: NewPersonalPost): Promise<PersonalPost> {
  if (!/^[\w-]{8,64}$/.test(input.id)) throw new Error('Mã bài đăng không hợp lệ');
  const existing = load().find((p) => p.id === input.id);
  if (existing) return existing;

  const rec = getPersonalRecord(input.accountId);
  if (!rec) throw new Error('Không tìm thấy nick cá nhân này');
  const text = expandSpin(input.text).trim();
  if (!text && input.files.length === 0) throw new Error('Bài chưa có nội dung');
  if (text.length > MAX_TEXT) throw new Error('Nội dung quá dài');
  const videos = input.files.filter((f) => f.mimeType.startsWith('video/')).length;
  const photos = input.files.filter((f) => f.mimeType.startsWith('image/')).length;
  if (videos + photos < input.files.length) throw new Error('Bài đăng chỉ kèm được ảnh hoặc video');
  if (videos > 1 || (videos && photos)) throw new Error('Mỗi bài chỉ kèm một video, hoặc nhiều ảnh');
  if (photos > MAX_PHOTOS) throw new Error(`Mỗi bài tối đa ${MAX_PHOTOS} ảnh`);
  for (const f of input.files) await resolveUpload(f, videos ? MAX_VIDEO_MB : MAX_PHOTO_MB);

  // Trong lúc chờ đọc tệp có thể đã có lệnh trùng mã chạy trước
  const raced = load().find((p) => p.id === input.id);
  if (raced) return raced;

  const now = Date.now();
  if (input.at && input.at < now - 60_000) throw new Error('Giờ hẹn đã qua');
  if (input.at > now + MAX_AHEAD_MS) throw new Error('Chỉ hẹn trước được tối đa 60 ngày');
  const at = Math.max(input.at, now);
  if (input.mode === 'auto') {
    if (!rec.cookie) throw new Error('Nick này chưa có cookie nên không tự đăng được');
    if (videos) throw new Error('Tự đăng chỉ kèm được ảnh. Bài có video hãy chọn "Nhắc tôi đăng"');
    if (input.extras.feeling) throw new Error('Tự đăng chưa gắn được cảm xúc');
    assertAutoPace(rec.id, at);
  }

  const post: PersonalPost = {
    id: input.id,
    accountId: rec.id,
    mode: input.mode,
    text,
    files: input.files,
    audience: input.audience,
    at,
    createdAt: now,
    doneAt: 0,
    state: input.mode === 'remind' && !input.at ? 'due' : 'scheduled',
    error: '',
    unsure: false,
    url: '',
    extras: input.extras,
  };
  save([...load(), post]);
  if (at <= now) tick();
  return post;
}

/** Đổi giờ hoặc sửa chữ của bài còn đang chờ. */
export function updatePersonalPost(
  id: string,
  change: { text?: string; at?: number }
): PersonalPost {
  const post = load().find((p) => p.id === id);
  if (!post) throw new Error('Không tìm thấy bài này');
  if (post.state !== 'scheduled') throw new Error('Bài này đã tới giờ, không sửa được nữa');
  const now = Date.now();
  const at = change.at || post.at;
  if (at !== post.at) {
    if (at < now) throw new Error('Giờ hẹn đã qua');
    if (at > now + MAX_AHEAD_MS) throw new Error('Chỉ hẹn trước được tối đa 60 ngày');
    if (post.mode === 'auto') assertAutoPace(post.accountId, at, id);
  }
  const text = change.text === undefined ? post.text : expandSpin(change.text).trim();
  if (!text && !post.files.length) throw new Error('Bài chưa có nội dung');
  if (text.length > MAX_TEXT) throw new Error('Nội dung quá dài');
  patch(id, { at, text });
  return { ...post, at, text };
}

export function deletePersonalPost(id: string): void {
  const post = load().find((p) => p.id === id);
  if (!post) return;
  if (post.state === 'running') throw new Error('Bài đang đăng, chờ xong rồi mới xoá được');
  save(load().filter((p) => p.id !== id));
}

export function markPersonalPostDone(id: string): void {
  const post = load().find((p) => p.id === id);
  if (!post) throw new Error('Không tìm thấy bài này');
  if (post.mode !== 'remind') throw new Error('Bài này do SUPER SONAI tự đăng');
  if (post.state !== 'done') finish(id, { state: 'done' });
}

const nickOf = (accountId: string): string => {
  const rec = getPersonalRecord(accountId);
  return rec?.note || rec?.name || 'Nick Facebook';
};

function notify(post: PersonalPost, title: string, body: string): void {
  void dispatchPushNotification({
    title,
    body,
    fcmTag: `fbpost_${post.id}`,
    conversationId: '',
    accountId: post.accountId,
    accountNick: nickOf(post.accountId),
    url: `/facebook/posts?nick=${encodeURIComponent(post.id)}`,
  }).catch((err) => console.warn('[Đăng bài] Lỗi gửi thông báo:', (err as Error).message));
}

function tick(): void {
  const now = Date.now();
  for (const post of load().filter((p) => p.state === 'scheduled' && p.at <= now)) {
    if (post.mode === 'remind') {
      patch(post.id, { state: 'due' });
      const preview = post.text.slice(0, 120) || '[Ảnh hoặc video]';
      notify(post, `Tới giờ đăng bài: ${nickOf(post.accountId)}`, preview);
    } else if (now - post.at > LATE_MS) {
      fail(post, 'Lúc tới giờ hẹn điện thoại đang tắt nên bài chưa đăng. Hãy hẹn lại.', false);
    } else {
      patch(post.id, { state: 'running' });
      queue = queue.then(() => run(post));
    }
  }
}

function fail(post: PersonalPost, error: string, unsure: boolean): void {
  finish(post.id, { state: 'failed', error, unsure });
  notify(post, `Chưa đăng được bài: ${nickOf(post.accountId)}`, error);
}

async function run(post: PersonalPost): Promise<void> {
  try {
    const url = await publish(post);
    finish(post.id, { state: 'done', url });
  } catch (err) {
    fail(post, (err as Error).message, err instanceof UnsureError);
  }
}

async function publish(post: PersonalPost): Promise<string> {
  const rec = await openSession(post.accountId);
  const photoIds: string[] = [];
  for (const file of post.files) photoIds.push(await uploadPhoto(rec, file));
  const { url } = await createStory(rec, {
    token: post.id,
    text: post.text,
    photoIds,
    privacy: post.audience,
    tagIds: post.extras?.tags?.map((t) => t.id),
    placeId: post.extras?.place?.id,
  });
  return url || rec.profileUrl;
}

export function startPersonalPosts(): void {
  if (!env.allowedAdminEmail || timer) return;
  // Tắt giữa lúc đang đăng thì không biết bài đã lên chưa, không tự đăng lại
  for (const post of load().filter((p) => p.state === 'running')) {
    fail(post, 'Điện thoại khởi động lại lúc đang đăng.', true);
  }
  timer = setInterval(tick, TICK_MS);
}

export function stopPersonalPosts(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
