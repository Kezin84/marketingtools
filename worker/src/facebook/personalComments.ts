import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import { isFacebookHost } from './facebookPersonal';
import { getPersonalRecord, type PersonalAccountRecord } from './facebookPersonalStore';
import { listPersonalPosts } from './personalPosts';
import type { UploadedFile } from './facebookService';
import {
  dig,
  mutate,
  mutationError,
  openPage,
  openSession,
  relayVars,
  uploadPhoto,
} from './personalWeb';

/**
 * Bình luận dưới bài trên tường nick cá nhân. Facebook không có API nên worker mở trang bài viết
 * bằng cookie rồi đọc dữ liệu có sẵn trong trang. Chỉ đọc khi người dùng bấm, không quét ngầm.
 */
export interface PersonalComment {
  id: string;
  /** Rỗng = bình luận gốc */
  parentId: string;
  /** Mã Facebook dùng để trả lời bình luận này */
  feedbackId: string;
  authorId: string;
  authorName: string;
  mine: boolean;
  text: string;
  hasMedia: boolean;
  createdAt: number;
}

export interface PersonalWallPost {
  id: string;
  url: string;
  feedbackId: string;
  text: string;
  createdAt: number;
  readAt: number;
  error: string;
  comments: PersonalComment[];
}

export interface PersonalWall {
  readAt: number;
  posts: PersonalWallPost[];
}

const MAX_READ = 5;
const MAX_KEPT = 20;
const MAX_REPLY = 2000;
/** Mở trang dồn dập hay trả lời liên tục dễ bị khóa nick */
const REFRESH_GAP_MS = 2 * 60_000;
const REPLY_GAP_MS = 15_000;
const REPLIES_PER_DAY = 40;
const REACTS_PER_DAY = 20;
const DAY_MS = 24 * 60 * 60_000;
export const commentTiming = { minGap: 1_200, maxGap: 2_800 };

// Lấy từ mã nguồn trang web Facebook ngày 2026-12-23, Facebook đổi thì phải cập nhật
const COMMENT_DOC_ID = '41427720646818810';
const COMMENT_PROVIDERS = {
  CometUFICommentActionLinkStableIDs: false,
  CometUFICommentActionLinksRewriteEnabled: false,
  CometUFICommentAutoTranslationType: 'ORIGINAL',
  CometUFICommentAvatarStickerAnimatedImage: false,
  IsWorkUser: false,
  ShowWorkplaceAgentAttribution: false,
  groups_comet_use_glv: false,
};

// Lấy từ mã nguồn trang web Facebook thật
const REACT_DOC_ID = '29394295053516066';
const REACT_PROVIDERS = { CometUFIReactionsEnableShortName: false };

export const REACTION_IDS = {
  like: '1635855486666999',
  love: '1678524932434102',
  haha: '115940658764963',
  wow: '478547315650144',
  care: '613557422527858',
  sad: '908563459236466',
  angry: '444813342392137',
} as const;
export type ReactionKind = keyof typeof REACTION_IDS;
/** 5 loại cảm xúc cho chọn trên app */
export const APP_REACTIONS: ReactionKind[] = ['like', 'love', 'haha', 'wow', 'care'];

interface Store {
  walls: Record<string, PersonalWall>;
  /** Giờ của các lần trả lời/bình luận trong 24 giờ qua, theo nick */
  replies: Record<string, number[]>;
  /** Giờ của các lần thả cảm xúc trong 24 giờ qua, theo nick */
  reactions?: Record<string, number[]>;
}
const filePath = path.join(env.dataDir, 'facebook-personal-comments.enc');
let store: Store | null = null;
const busy = new Set<string>();

function load(): Store {
  if (!store) {
    store = fs.existsSync(filePath)
      ? decryptJson<Store>(JSON.parse(fs.readFileSync(filePath, 'utf8')) as EncryptedBlob)
      : { walls: {}, replies: {} };
  }
  return store;
}

function save(next: Store): void {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(encryptJson(next)), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
  store = next;
}

const wallOf = (id: string): PersonalWall => load().walls[id] || { readAt: 0, posts: [] };

function saveWall(id: string, wall: PersonalWall): PersonalWall {
  const posts = [...wall.posts].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_KEPT);
  const next = { ...wall, posts };
  save({ ...load(), walls: { ...load().walls, [id]: next } });
  return next;
}

function requireNick(id: string): PersonalAccountRecord {
  const rec = getPersonalRecord(id);
  if (!rec) throw new Error('Không tìm thấy nick cá nhân này');
  if (!rec.cookie) throw new Error('Nick này chưa có cookie nên không đọc được bình luận');
  return rec;
}

/** Mỗi nick chỉ làm một việc một lúc */
export const isNickBusy = (id: string): boolean => busy.has(id);
export async function exclusive<T>(id: string, fn: () => Promise<T>): Promise<T> {
  if (busy.has(id)) throw new Error('Nick này đang đọc hoặc gửi bình luận, chờ một chút');
  busy.add(id);
  try {
    return await fn();
  } finally {
    busy.delete(id);
  }
}

export const getPersonalWall = (id: string): PersonalWall => {
  requireNick(id);
  return wallOf(id);
};

export function forgetPersonalWall(id: string): void {
  const { [id]: _wall, ...walls } = load().walls;
  save({ ...load(), walls });
}

export type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';

/** Duyệt mọi object trong dữ liệu, cha trước con. visit trả về false thì không vào sâu hơn. */
export function walk(root: unknown, visit: (o: Obj) => boolean | void): void {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const v = stack.pop();
    if (!v || typeof v !== 'object') continue;
    if (!Array.isArray(v) && visit(v as Obj) === false) continue;
    const children = Object.values(v);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
}

/** Giá trị đầu tiên hợp lệ dưới một tên trường, không lẫn sang bình luận hay bài được chia sẻ */
function deep<T>(root: Obj, key: string, read: (v: unknown) => T | undefined): T | undefined {
  let found: T | undefined;
  walk(root, (o) => {
    if (found !== undefined) return false;
    if (o !== root && (o.__typename === 'Comment' || o.__typename === 'Story') && o.post_id !== root.post_id && o.post_id) {
      return false;
    }
    if (o.__typename === 'Comment') return false;
    if (key in o) found = read(o[key]);
    return found === undefined;
  });
  return found;
}

const textOf = (v: unknown): string | undefined => str(dig(v, 'text')) || undefined;

export function pageData(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of html.matchAll(/<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      out.push(JSON.parse(m[1]));
    } catch {
      // Khối không phải dữ liệu
    }
  }
  return out;
}

const decodeId = (id: string): string => {
  const plain = Buffer.from(id, 'base64').toString('utf8');
  return /^[\w:]+$/.test(plain) ? plain : '';
};
const encodeId = (plain: string): string => Buffer.from(plain, 'utf8').toString('base64');

export interface FoundStory extends Omit<PersonalWallPost, 'readAt' | 'error' | 'comments'> {
  owner: string;
  ownerName: string;
  /** Rỗng = không phải bài trong nhóm */
  groupId: string;
  groupName: string;
}

/** Tách bài viết và bình luận từ HTML của Facebook. */
export function readFacebookHtml(
  html: string,
  uid: string
): { stories: FoundStory[]; comments: PersonalComment[] } {
  const stories = new Map<string, FoundStory>();
  const comments = new Map<string, PersonalComment>();
  walk(pageData(html), (o) => {
    const postId = str(o.post_id);
    if (postId && (o.__typename === 'Story' || o.comet_sections || o.feedback)) {
      const old = stories.get(postId);
      const url = [o.permalink_url, o.wwwURL, o.url].map(str).find((u) => u.startsWith('https://')) ||
        deep(o, 'wwwURL', (v) => (str(v).startsWith('https://') ? str(v) : undefined));
      stories.set(postId, {
        id: postId,
        url: old?.url || url || '',
        feedbackId:
          old?.feedbackId || deep(o, 'feedback', (v) => str(dig(v, 'id')) || undefined) || '',
        text: old?.text || deep(o, 'message', textOf) || '',
        createdAt:
          old?.createdAt || (deep(o, 'creation_time', (v) => Number(v) || undefined) || 0) * 1000,
        owner:
          old?.owner ||
          deep(o, 'actors', (v) => (Array.isArray(v) ? str(dig(v[0], 'id')) || undefined : undefined)) ||
          deep(o, 'owning_profile', (v) => str(dig(v, 'id')) || undefined) ||
          '',
        ownerName:
          old?.ownerName ||
          deep(o, 'actors', (v) => (Array.isArray(v) ? str(dig(v[0], 'name')) || undefined : undefined)) ||
          deep(o, 'owning_profile', (v) => str(dig(v, 'name')) || undefined) ||
          '',
        groupId: old?.groupId || deep(o, 'associated_group', (v) => str(dig(v, 'id')) || undefined) || '',
        groupName:
          old?.groupName || deep(o, 'associated_group', (v) => str(dig(v, 'name')) || undefined) || '',
      });
    }

    const id = str(o.id);
    if (!isObj(o.author) || !id || (o.__typename !== undefined && o.__typename !== 'Comment')) return;
    const plain = decodeId(id);
    if (!/^comment:\d+_\d+$/.test(plain)) return;
    const old = comments.get(id);
    const parent = str(dig(o, 'comment_direct_parent', 'id')) || str(dig(o, 'comment_parent', 'id'));
    const authorId = str(o.author.id);
    comments.set(id, {
      id,
      parentId: old?.parentId || (parent === id ? '' : parent),
      feedbackId:
        str(dig(o, 'feedback', 'id')) || old?.feedbackId || encodeId(plain.replace('comment:', 'feedback:')),
      authorId: authorId || old?.authorId || '',
      authorName: str(o.author.name) || old?.authorName || '',
      mine: (authorId || old?.authorId) === uid,
      text: textOf(o.body) || textOf(o.preferred_body) || old?.text || '',
      hasMedia: Boolean(old?.hasMedia) || (Array.isArray(o.attachments) && o.attachments.length > 0),
      createdAt: Number(o.created_time) * 1000 || old?.createdAt || 0,
    });
  });
  return {
    stories: [...stories.values()],
    // Khối không có giờ chỉ là mẩu dữ liệu phụ, không phải bình luận đầy đủ
    comments: [...comments.values()].filter((c) => c.createdAt > 0).sort((a, b) => a.createdAt - b.createdAt),
  };
}

const wallUrl = (uid: string, postId: string): string =>
  `https://www.facebook.com/${uid}/posts/${postId}`;

/** Đọc một bài. known = bài đã biết, giữ lại khi trang thiếu dữ liệu. */
async function readPost(
  rec: PersonalAccountRecord,
  url: string,
  known?: PersonalWallPost
): Promise<{ post: PersonalWallPost; owner: string }> {
  const { html } = await openPage(rec.id, url);
  const { stories, comments } = readFacebookHtml(html, rec.uid);
  const story =
    stories.find((s) => s.id === known?.id) ||
    stories.find((s) => s.owner === rec.uid) ||
    stories[0];
  if (!story && comments.length === 0) {
    throw new Error('Không đọc được bài này. Bài có thể đã xóa, hoặc Facebook vừa đổi trang web.');
  }
  const targetId = decodeId(comments[0]?.id || '').match(/^comment:(\d+)_/)?.[1];
  const id = known?.id || story?.id || targetId;
  if (!id) throw new Error('Không đọc được mã của bài này');
  return {
    owner: story?.owner || '',
    post: {
      id,
      url: known?.url || story?.url || url,
      feedbackId:
        story?.feedbackId || known?.feedbackId || encodeId(`feedback:${targetId || id}`),
      text: story?.text || known?.text || '',
      createdAt: story?.createdAt || known?.createdAt || Date.now(),
      readAt: Date.now(),
      error: '',
      comments,
    },
  };
}

const rest = (): Promise<void> =>
  new Promise((resolve) =>
    setTimeout(
      resolve,
      commentTiming.minGap + Math.random() * (commentTiming.maxGap - commentTiming.minGap)
    )
  );

const put = (posts: PersonalWallPost[], post: PersonalWallPost): PersonalWallPost[] => [
  post,
  ...posts.filter((p) => p.id !== post.id),
];

/** Xem tường nick rồi mở lần lượt vài bài mới nhất. */
export function refreshPersonalWall(id: string): Promise<PersonalWall> {
  const rec = requireNick(id);
  const wait = wallOf(id).readAt + REFRESH_GAP_MS - Date.now();
  if (wait > 0) {
    throw new Error(`Vừa đọc xong, chờ thêm ${Math.ceil(wait / 1000)} giây để Facebook khỏi nghi`);
  }
  return exclusive(id, async () => {
    const { html } = await openPage(id, `https://www.facebook.com/profile.php?id=${rec.uid}`);
    let posts = wallOf(id).posts;
    for (const s of readFacebookHtml(html, rec.uid).stories) {
      if (s.owner !== rec.uid || posts.some((p) => p.id === s.id)) continue;
      const {
        owner: _owner,
        ownerName: _ownerName,
        groupId: _group,
        groupName: _name,
        ...story
      } = s;
      posts = put(posts, {
        ...story,
        url: story.url || wallUrl(rec.uid, story.id),
        createdAt: story.createdAt || Date.now(),
        readAt: 0,
        error: '',
        comments: [],
      });
    }
    // Bài SUPER SONAI vừa tự đăng mà tường chưa hiện
    const own = listPersonalPosts()
      .filter((p) => p.accountId === id && p.state === 'done' && p.mode === 'auto')
      .map((p) => p.url)
      .filter((u) => /\/posts\/|story_fbid=/.test(u) && !posts.some((p) => p.url === u))
      .slice(0, 2);
    const targets: Array<{ url: string; known?: PersonalWallPost }> = [
      ...own.map((url) => ({ url })),
      ...[...posts].sort((a, b) => b.createdAt - a.createdAt).map((known) => ({ url: known.url, known })),
    ].slice(0, MAX_READ);
    if (targets.length === 0) {
      saveWall(id, { readAt: Date.now(), posts });
      throw new Error(
        'Không thấy bài nào trên tường nick. Dán link một bài vào ô bên dưới để đọc bài đó.'
      );
    }
    for (const t of targets) {
      await rest();
      try {
        posts = put(posts, (await readPost(rec, t.url, t.known)).post);
      } catch (err) {
        const message = (err as Error).message;
        if (/đăng xuất|xác minh/.test(message)) throw err;
        if (t.known) posts = put(posts, { ...t.known, error: message });
      }
    }
    return saveWall(id, { readAt: Date.now(), posts });
  });
}

/** Chỉ nhận link bài trên facebook.com */
export function cleanPostUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new Error('Link không hợp lệ');
  }
  if (!isFacebookHost(url.hostname) || url.pathname === '/') {
    throw new Error('Hãy dán link của một bài viết trên facebook.com');
  }
  return `https://www.facebook.com${url.pathname}${url.search}`;
}

export function addPersonalWallPost(id: string, rawUrl: string): Promise<PersonalWall> {
  const rec = requireNick(id);
  const url = cleanPostUrl(rawUrl.trim());
  return exclusive(id, async () => {
    const { post, owner } = await readPost(rec, url);
    if (owner !== rec.uid) throw new Error('Đây không phải bài của nick này');
    const wall = wallOf(id);
    return saveWall(id, { ...wall, posts: put(wall.posts, post) });
  });
}

/** Đọc lại đúng một bài */
export function reloadPersonalWallPost(id: string, postId: string): Promise<PersonalWall> {
  const rec = requireNick(id);
  const known = wallOf(id).posts.find((p) => p.id === postId);
  if (!known) throw new Error('Không tìm thấy bài này');
  if (Date.now() - known.readAt < 30_000) throw new Error('Bài này vừa đọc xong, chờ nửa phút nhé');
  return exclusive(id, async () => {
    const { post } = await readPost(rec, known.url, known);
    const wall = wallOf(id);
    return saveWall(id, { ...wall, posts: put(wall.posts, post) });
  });
}

/** Giờ của các bình luận nick đã gửi trong 24 giờ qua */
const sentToday = (id: string): number[] =>
  (load().replies[id] || []).filter((at) => Date.now() - at < DAY_MS);

/** Ghi trước khi gửi, để lần gửi không rõ kết quả cũng được tính */
export const noteSent = (id: string): void =>
  save({ ...load(), replies: { ...load().replies, [id]: [...sentToday(id), Date.now()] } });

/** Số bình luận nick đã gửi trong 24 giờ qua (dùng chung cho trả lời, up bài và bình luận dạo) */
export const sentTodayCount = (id: string): number => sentToday(id).length;

/** Giờ các bình luận nick đã gửi trong 24 giờ qua, xếp từ cũ tới mới */
export const sentTodayTimes = (id: string): number[] => [...sentToday(id)].sort((a, b) => a - b);

export const tooManySent = (id: string): boolean => sentToday(id).length >= REPLIES_PER_DAY;

/** Giờ các lần thả cảm xúc trong 24 giờ qua, tách riêng khỏi sổ đếm bình luận */
const reactedToday = (id: string): number[] =>
  (load().reactions?.[id] || []).filter((at) => Date.now() - at < DAY_MS);

/** Ghi trước khi gửi cảm xúc để lần không rõ kết quả vẫn được tính */
export const noteReacted = (id: string): void => {
  const cur = load();
  save({
    ...cur,
    reactions: { ...(cur.reactions || {}), [id]: [...reactedToday(id), Date.now()] },
  });
};

export const reactedTodayCount = (id: string): number => reactedToday(id).length;

export const reactedTodayTimes = (id: string): number[] =>
  [...reactedToday(id)].sort((a, b) => a - b);

export const tooManyReacted = (id: string): boolean =>
  reactedToday(id).length >= REACTS_PER_DAY;

/** Gửi đúng lệnh thả cảm xúc của trang web Facebook */
export async function reactFeedback(
  rec: PersonalAccountRecord,
  input: { feedbackId: string; reaction: ReactionKind }
): Promise<void> {
  const reactionId = REACTION_IDS[input.reaction];
  if (!reactionId) throw new Error('Loại cảm xúc không hợp lệ');
  const { lines, res } = await mutate(rec, 'CometUFIFeedbackReactMutation', REACT_DOC_ID, {
    canUseNicknameOnComet: false,
    input: {
      client_mutation_id: '1',
      actor_id: rec.uid,
      feedback_id: input.feedbackId,
      feedback_reaction_id: reactionId,
      feedback_source: 'OBJECT',
      is_tracking_encrypted: true,
      tracking: [],
      session_id: crypto.randomUUID(),
    },
    scale: 1,
    useDefaultActor: false,
    ...relayVars(REACT_PROVIDERS),
  });
  if (!lines.some((l) => Boolean(dig(l, 'data', 'feedback_react')))) {
    throw mutationError(lines, res);
  }
}

/** Gửi đúng lệnh mà trang web Facebook gửi khi bấm đăng bình luận. Trả về link bình luận nếu có. */
export async function createComment(
  rec: PersonalAccountRecord,
  input: { feedbackId: string; groupId: string; text: string; mediaId: string }
): Promise<string> {
  const { lines, res } = await mutate(rec, 'useCometUFICreateCommentMutation', COMMENT_DOC_ID, {
    feedLocation: input.groupId ? 'GROUP_PERMALINK' : 'PERMALINK',
    feedbackSource: 2,
    groupID: input.groupId || null,
    input: {
      client_mutation_id: '1',
      actor_id: rec.uid,
      attachments: input.mediaId ? [{ media: { id: input.mediaId } }] : null,
      feedback_id: input.feedbackId,
      formatting_style: null,
      message: { ranges: [], text: input.text },
      is_tracking_encrypted: true,
      tracking: [],
      feedback_source: 'OBJECT',
      idempotence_token: `client:${crypto.randomUUID()}`,
      session_id: crypto.randomUUID(),
    },
    inviteShortLinkKey: null,
    renderLocation: null,
    scale: 1,
    useDefaultActor: false,
    focusCommentID: null,
    ...relayVars(COMMENT_PROVIDERS),
  });
  const made = lines.map((l) => dig(l, 'data', 'comment_create')).find(isObj);
  if (!made) throw mutationError(lines, res);
  const url = str(dig(made, 'feedback_comment_edge', 'node', 'url'));
  return url.startsWith('https://') ? url : '';
}

/** commentId rỗng = bình luận mới dưới bài */
export function replyPersonalComment(
  id: string,
  input: { postId: string; commentId: string; text: string; photo?: UploadedFile }
): Promise<PersonalWall> {
  const rec = requireNick(id);
  const text = input.text.trim();
  const { photo } = input;
  if (!text && !photo) throw new Error('Chưa viết nội dung');
  if (photo && !photo.mimeType.startsWith('image/')) throw new Error('Bình luận chỉ kèm được ảnh');
  if (text.length > MAX_REPLY) throw new Error('Nội dung quá dài');
  const post = wallOf(id).posts.find((p) => p.id === input.postId);
  if (!post) throw new Error('Không tìm thấy bài này');
  const target = input.commentId ? post.comments.find((c) => c.id === input.commentId) : undefined;
  if (input.commentId && !target?.feedbackId) {
    throw new Error('Không tìm thấy bình luận này, hãy đọc lại bài');
  }
  const recent = sentToday(id);
  if (tooManySent(id)) {
    throw new Error(`Mỗi nick chỉ trả lời tối đa ${REPLIES_PER_DAY} lần trong 24 giờ để tránh bị khóa`);
  }
  const wait = Math.max(0, ...recent) + REPLY_GAP_MS - Date.now();
  if (wait > 0) throw new Error(`Chờ thêm ${Math.ceil(wait / 1000)} giây rồi gửi tiếp`);

  return exclusive(id, async () => {
    const session = await openSession(id);
    const photoId = photo ? await uploadPhoto(session, photo) : '';
    noteSent(id);
    await createComment(session, {
      feedbackId: target?.feedbackId || post.feedbackId,
      groupId: '',
      text,
      mediaId: photoId,
    });

    const made: PersonalComment = {
      id: `local_${crypto.randomUUID()}`,
      parentId: target ? target.parentId || target.id : '',
      feedbackId: '',
      authorId: rec.uid,
      authorName: rec.name,
      mine: true,
      text,
      hasMedia: Boolean(photo),
      createdAt: Date.now(),
    };
    const wall = wallOf(id);
    const now = wall.posts.find((p) => p.id === post.id) || post;
    return saveWall(id, {
      ...wall,
      posts: put(wall.posts, { ...now, comments: [...now.comments, made] }),
    });
  });
}

/** Tìm đúng bài đang mở trong trang vừa tải */
export function pickStory(html: string, uid: string, storyId: string, url: string): FoundStory {
  const { stories } = readFacebookHtml(html, uid);
  const story =
    stories.find((s) => s.id === storyId) ||
    stories.find((s) => s.id && url.includes(s.id)) ||
    (!storyId || stories.length === 1 ? stories[0] : undefined);
  if (!story?.feedbackId) {
    throw new Error('Tài khoản này không xem được bài. Có thể chưa vào nhóm, hoặc bài đã bị xoá.');
  }
  return { ...story, groupId: story.groupId || url.match(/\/groups\/(\d+)/)?.[1] || '' };
}
