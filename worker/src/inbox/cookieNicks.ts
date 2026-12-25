import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import { formatProxySummary, type PersonalProxyConfig } from '../facebook/facebookHttp';
import { resolveProxyInput } from '../facebook/facebookPersonal';
import { cookieHeader, readCookieInput } from './cookieInput';
import { createNickAutoReply } from './nickAutoReply';
import {
  cookieMap,
  createNickInbox,
  type EngineInput,
  type InboxEngine,
  type InboxNick,
} from './nickInbox';

/** Nick đăng nhập bằng cookie. Đăng nhập được là nhận tin luôn, không có nút bật riêng. */
export interface CookieNickRecord extends InboxNick {
  /** Số ds_user_id trong cookie */
  uid: string;
  username: string;
  /** Mã của nick trong tin nhắn, khác ds_user_id */
  chatUid: string;
  /** Tệp ảnh trong hộp thư của nick */
  avatar: string;
  addedAt: number;
  cookieUpdatedAt: number;
}

/** Gửi ra web, không có cookie hay mật khẩu proxy */
export interface CookieNickView {
  id: string;
  uid: string;
  name: string;
  username: string;
  avatar: string;
  note: string;
  cookieNames: string[];
  proxySummary: string;
  addedAt: number;
  cookieUpdatedAt: number;
}

export interface CookieNickLogin {
  /** Rỗng = thêm nick, có = đăng nhập lại nick đó */
  id: string;
  cookie: string;
  note?: string;
  proxy?: string | Partial<PersonalProxyConfig> | null;
}

export interface CookieNicksOptions {
  platform: 'instagram' | 'threads';
  name: string;
  /** Các trang nhận cookie, trang đầu hiện trong câu hướng dẫn */
  hosts: string[];
  idPrefix: string;
  /** Thư mục con trong data/ */
  dir: string;
  alertTag: string;
  maxText: number;
  launch?: (input: EngineInput, onCookies: (header: string) => void) => InboxEngine;
}

const REQUIRED = ['sessionid', 'csrftoken', 'ds_user_id'];
const KEPT = [
  ...REQUIRED,
  ...['mid', 'ig_did', 'datr', 'rur', 'shbid', 'shbts', 'dpr', 'wd', 'ps_l', 'ps_n'],
];

const cleanNote = (note: string): string =>
  note
    .replace(/[\r\n\0]+/g, ' ')
    .trim()
    .slice(0, 120);

type Profile = Pick<CookieNickRecord, 'name' | 'username' | 'avatar' | 'chatUid'>;

export function createCookieNicks(opt: CookieNicksOptions) {
  const { name: service } = opt;
  const filePath = path.join(env.dataDir, `${opt.platform}-accounts.enc`);
  let records: CookieNickRecord[] | null = null;
  /** Tên và ảnh về trước khi nick mới kịp lưu */
  const early = new Map<string, Profile>();

  function load(): CookieNickRecord[] {
    if (!records) {
      const saved = fs.existsSync(filePath)
        ? decryptJson<CookieNickRecord[]>(
            JSON.parse(fs.readFileSync(filePath, 'utf8')) as EncryptedBlob
          )
        : [];
      records = Array.isArray(saved) ? saved : [];
    }
    return records;
  }

  function save(next: CookieNickRecord[]): void {
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(encryptJson(next)), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, filePath);
    records = next;
  }

  const find = (id: string): CookieNickRecord | undefined => load().find((r) => r.id === id);
  const mustFind = (id: string): CookieNickRecord => {
    const r = find(id);
    if (!r) throw new Error(`Không tìm thấy nick ${service} này`);
    return r;
  };
  function patch(id: string, change: Partial<CookieNickRecord>): CookieNickRecord {
    const next = { ...mustFind(id), ...change, id };
    save(load().map((r) => (r.id === id ? next : r)));
    return next;
  }

  const profileOf = ({ name, username, avatar, chatUid }: CookieNickRecord): Profile => ({
    name,
    username,
    avatar,
    chatUid,
  });

  const view = (r: CookieNickRecord): CookieNickView => ({
    id: r.id,
    uid: r.uid,
    name: r.name || r.username || `Nick ${service}`,
    username: r.username,
    avatar: r.avatar,
    note: r.note,
    cookieNames: Object.keys(cookieMap(r.cookie)),
    proxySummary: formatProxySummary(r.proxy),
    addedAt: r.addedAt,
    cookieUpdatedAt: r.cookieUpdatedAt,
  });

  const { launch } = opt;
  const inbox = createNickInbox({
    platform: opt.platform,
    name: service,
    service,
    dir: opt.dir,
    alertTag: opt.alertTag,
    path: `/${opt.platform}/chat`,
    maxText: opt.maxText,
    cookieHelp: `Hãy lấy lại cookie rồi bấm Đăng nhập lại ở trang Nick ${service}.`,
    get: find,
    list: () => [...load()],
    setEnabled: (id, inboxEnabled) => void patch(id, { inboxEnabled }),
    cookies: (r) => cookieMap(r.cookie),
    ...(launch
      ? {
          launch: (input: EngineInput) =>
            launch(input, (cookie) => {
              if (find(input.nick.id)) patch(input.nick.id, { cookie });
            }),
        }
      : {}),
    onProfile(id, p) {
      const r = find(id);
      if (!r) return void early.set(id, { ...p, chatUid: p.uid });
      if (!p.name && !p.username && !p.avatar) return;
      const next: Profile = {
        name: p.name || r.name,
        username: p.username || r.username,
        avatar: p.avatar || r.avatar,
        chatUid: p.uid || r.chatUid,
      };
      if ((Object.keys(next) as Array<keyof Profile>).every((k) => next[k] === r[k])) return;
      patch(id, next);
    },
  });

  const autoReply = createNickAutoReply({
    platform: opt.platform,
    name: service,
    inbox,
    list: () => [...load()],
    isOurs: (uid) => load().some((r) => r.chatUid === uid),
  });

  return {
    platform: opt.platform,
    name: service,
    inbox,
    autoReply,
    get: find,
    records: (): CookieNickRecord[] => [...load()],
    list: (): CookieNickView[] => load().map(view),

    async login(input: CookieNickLogin): Promise<CookieNickView> {
      const pairs = readCookieInput(input.cookie, opt.hosts);
      const missing = REQUIRED.filter((k) => !pairs.get(k));
      if (missing.length > 0) {
        throw new Error(
          `Cookie thiếu ${missing.join(', ')}. Hãy đăng nhập ${opt.hosts[0]} trên trình duyệt rồi lấy lại toàn bộ cookie.`
        );
      }
      const uid = pairs.get('ds_user_id') || '';
      if (!/^\d{1,30}$/.test(uid)) throw new Error('Cookie có ds_user_id không đúng, hãy lấy lại');
      const id = `${opt.idPrefix}_${uid}`;
      if (input.id && input.id !== id) {
        throw new Error(
          `Cookie này là của nick ${service} khác, không phải nick đang đăng nhập lại`
        );
      }
      const old = find(id);
      const now = Date.now();
      const record: CookieNickRecord = {
        id,
        uid,
        name: old?.name || '',
        username: old?.username || '',
        chatUid: old?.chatUid || '',
        avatar: old?.avatar || '',
        note: cleanNote(input.note ?? old?.note ?? ''),
        cookie: cookieHeader(new Map([...pairs].filter(([k]) => KEPT.includes(k)))),
        proxy: resolveProxyInput(input.proxy, old?.proxy),
        inboxEnabled: true,
        addedAt: old?.addedAt || now,
        cookieUpdatedAt: now,
      };
      try {
        await inbox.signIn(record, () => {
          const known = find(id);
          const next = { ...record, ...early.get(id), ...(known ? profileOf(known) : {}) };
          save(known ? load().map((r) => (r.id === id ? next : r)) : [...load(), next]);
        });
      } finally {
        early.delete(id);
      }
      return view(find(id) || record);
    },

    async update(
      id: string,
      change: { note?: string; proxy?: CookieNickLogin['proxy'] }
    ): Promise<CookieNickView> {
      const r = mustFind(id);
      const next = patch(id, {
        ...(change.note !== undefined ? { note: cleanNote(change.note) } : {}),
        ...(change.proxy !== undefined ? { proxy: resolveProxyInput(change.proxy, r.proxy) } : {}),
      });
      if (change.proxy !== undefined) void inbox.restartInbox(id);
      return view(next);
    },

    async remove(id: string): Promise<void> {
      if (!find(id)) return;
      save(load().filter((r) => r.id !== id));
      await inbox.forgetInbox(id);
    },

    start(): void {
      if (!env.allowedAdminEmail) return;
      autoReply.start();
      inbox.startPersonalInboxes();
    },
    async stop(): Promise<void> {
      autoReply.stop();
      await inbox.stopPersonalInboxes();
    },
  };
}
export type CookieNicks = ReturnType<typeof createCookieNicks>;
