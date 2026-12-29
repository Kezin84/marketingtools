import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';

export interface FacebookPage {
  id: string;
  name: string;
  /** Rỗng = Trang lấy từ nick cookie, chưa kết nối API */
  token: string;
  enabled: boolean;
  /** Gọi điện với khách ngay trong SUPER SONAI */
  calls?: boolean;
  /** Mã hồ sơ kiểu mới (dùng cho cookie i_user), có sẵn đỡ phải mở lại trang Giới thiệu */
  profileId?: string;
  /** Các nick cá nhân (mã trong facebook-personal.enc) quản lý Trang này qua cookie */
  viaNickIds?: string[];
}

/** Đánh dấu riêng của SUPER SONAI cho từng cuộc trò chuyện, Facebook không biết tới. */
export interface FacebookFlags {
  pageId: string;
  pinned?: boolean;
  archived?: boolean;
  /** Giờ hết tắt thông báo, -1 = tắt hẳn */
  mutedUntil?: number;
  /** Đã xử lý tới tin có giờ này, khách nhắn tiếp thì lại tính là chưa rep */
  doneAt?: number;
  /** Đã mở xem tới tin có giờ này */
  seenAt?: number;
  /** Tự đánh dấu chưa rep */
  marked?: boolean;
  blocked?: boolean;
  spam?: boolean;
}

/** Đánh dấu "đã xử lý" mọi bình luận của một Trang tính tới một giờ */
export const allCommentsKey = (pageId: string): string => `comments_${pageId}`;
/** Mã bình luận có dạng số_số, mã cuộc trò chuyện thì không. */
export const isCommentKey = (id: string): boolean => /^(\d+_\d+|comments_\d+)$/.test(id);

export interface FacebookState {
  appId: string;
  appSecret: string;
  configId: string;
  userId: string;
  userName: string;
  userToken: string;
  /** 0 = Facebook không báo hạn */
  userTokenExpiresAt: number;
  needsReconnect: boolean;
  pages: FacebookPage[];
  flags: Record<string, FacebookFlags>;
  /** Tin nhắn Trang đã xóa khỏi SUPER SONAI (mã rút gọn), trên Facebook vẫn còn */
  hiddenMessages?: string[];
  /** Quyền nick đã cho app, chưa có = chưa hỏi Facebook */
  scopes?: string[];
}

const EMPTY: FacebookState = {
  appId: '',
  appSecret: '',
  configId: '',
  userId: '',
  userName: '',
  userToken: '',
  userTokenExpiresAt: 0,
  needsReconnect: false,
  pages: [],
  flags: {},
};

// Mã truy cập chỉ nằm trong file mã hóa trên máy chạy worker, không bao giờ lên Firestore hay ra web.
const filePath = path.join(env.dataDir, 'facebook.enc');
let state: FacebookState | null = null;

export function getFacebookState(): FacebookState {
  if (!state) {
    state = fs.existsSync(filePath)
      ? {
          ...EMPTY,
          ...decryptJson<FacebookState>(
            JSON.parse(fs.readFileSync(filePath, 'utf8')) as EncryptedBlob
          ),
        }
      : { ...EMPTY };
  }
  return state;
}

export function updateFacebookState(patch: Partial<FacebookState>): FacebookState {
  const next = { ...getFacebookState(), ...patch };
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(encryptJson(next)), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  state = next;
  return next;
}

export function clearFacebookConnection(): FacebookState {
  // Ngắt API thì chỉ bỏ token và gọi điện, giữ lại các Trang đang gắn với nick cookie
  const pages = getFacebookState().pages
    .filter((p) => Boolean(p.viaNickIds?.length))
    .map(({ calls: _calls, ...p }) => ({ ...p, token: '' }));
  return updateFacebookState({
    userId: '',
    userName: '',
    userToken: '',
    userTokenExpiresAt: 0,
    needsReconnect: false,
    pages,
    scopes: [],
  });
}

const uniqueStrings = (list: string[]): string[] => [...new Set(list.filter(Boolean))];

/** Gộp danh sách Trang lấy từ Graph API với các Trang đã lưu (giữ Trang lấy từ cookie). */
export function mergeApiPages(
  incoming: Array<{ id: string; name: string; token: string }>
): FacebookPage[] {
  const old = getFacebookState().pages;
  const matched = new Set<FacebookPage>();
  const out: FacebookPage[] = [];
  for (const item of incoming) {
    const prev = old.find(
      (p) => !matched.has(p) && (p.id === item.id || (p.profileId && p.profileId === item.id))
    );
    if (prev) matched.add(prev);
    out.push({
      id: item.id,
      name: item.name,
      token: item.token,
      enabled: prev?.enabled ?? false,
      ...(prev?.calls ? { calls: true } : {}),
      ...(prev?.profileId ? { profileId: prev.profileId } : {}),
      ...(prev?.viaNickIds?.length ? { viaNickIds: uniqueStrings(prev.viaNickIds) } : {}),
    });
  }
  for (const p of old) {
    if (matched.has(p) || !p.viaNickIds?.length) continue;
    const { calls: _calls, ...rest } = p;
    out.push({ ...rest, token: '' });
  }
  return out;
}

/** Gộp các Trang quét được từ cookie của một nick vào danh sách chung. */
export function mergeCookiePages(
  nickId: string,
  found: Array<{ id: string; profileId: string; name: string }>
): { added: number; mergedIds: string[] } {
  const next = getFacebookState().pages.map((p) => ({
    ...p,
    ...(p.viaNickIds ? { viaNickIds: [...p.viaNickIds] } : {}),
  }));
  let added = 0;
  const mergedIds: string[] = [];

  for (const item of found) {
    const idx = next.findIndex(
      (p) =>
        p.id === item.id ||
        (item.profileId && (p.profileId === item.profileId || p.id === item.profileId)) ||
        (p.profileId && p.profileId === item.id)
    );
    if (idx >= 0) {
      const prev = next[idx];
      // Nếu trước đó mới lưu tạm bằng profileId mà giờ biết mã Trang gốc thì đổi sang mã Trang gốc
      const id =
        !prev.token && item.profileId && item.id !== item.profileId && prev.id === item.profileId
          ? item.id
          : prev.id;
      const profileId = item.profileId || prev.profileId;
      next[idx] = {
        ...prev,
        id,
        name: prev.token ? prev.name : item.name || prev.name,
        ...(profileId ? { profileId } : {}),
        viaNickIds: uniqueStrings([...(prev.viaNickIds || []), nickId]),
      };
      mergedIds.push(id);
    } else {
      next.push({
        id: item.id,
        name: item.name,
        token: '',
        enabled: false,
        ...(item.profileId ? { profileId: item.profileId } : {}),
        viaNickIds: [nickId],
      });
      added++;
      mergedIds.push(item.id);
    }
  }

  updateFacebookState({ pages: next });
  return { added, mergedIds: uniqueStrings(mergedIds) };
}

/** Ghi nhớ mã hồ sơ kiểu mới (i_user) để lần sau chuyển vai Trang không phải mở thêm trang Giới thiệu. */
export function setPageProfileId(pageId: string, profileId: string): void {
  if (!pageId || !profileId) return;
  const s = getFacebookState();
  const page = s.pages.find((p) => p.id === pageId);
  if (!page || page.profileId === profileId) return;
  updateFacebookState({
    pages: s.pages.map((p) => (p.id === pageId ? { ...p, profileId } : p)),
  });
}

/** Gỡ nick khỏi các Trang cookie khi xoá nick cá nhân; Trang không còn API lẫn nick thì bỏ. */
export function unlinkNickPages(nickId: string): void {
  const s = getFacebookState();
  let changed = false;
  const pages: FacebookPage[] = [];
  for (const p of s.pages) {
    if (!p.viaNickIds?.includes(nickId)) {
      pages.push(p);
      continue;
    }
    changed = true;
    const viaNickIds = p.viaNickIds.filter((id) => id !== nickId);
    if (!p.token && viaNickIds.length === 0) continue;
    const { viaNickIds: _old, ...rest } = p;
    pages.push(viaNickIds.length > 0 ? { ...rest, viaNickIds } : rest);
  }
  if (changed) updateFacebookState({ pages });
}

/** Xoá một Trang lấy từ cookie (Trang có API thì không xoá kiểu này). */
export function deleteCookiePage(pageId: string): void {
  const s = getFacebookState();
  const page = s.pages.find((p) => p.id === pageId);
  if (!page) throw new Error('Không tìm thấy Trang này');
  if (page.token) {
    throw new Error('Trang này đang nối bằng API, hãy gạt tắt hoặc ngắt kết nối API');
  }
  updateFacebookState({ pages: s.pages.filter((p) => p.id !== pageId) });
}
