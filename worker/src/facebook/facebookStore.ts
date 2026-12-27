import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';

export interface FacebookPage {
  id: string;
  name: string;
  token: string;
  enabled: boolean;
  /** Gọi điện với khách ngay trong SUPER SONAI */
  calls?: boolean;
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
  return updateFacebookState({
    userId: '',
    userName: '',
    userToken: '',
    userTokenExpiresAt: 0,
    needsReconnect: false,
    pages: [],
    scopes: [],
  });
}
