import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import { formatProxySummary, type PersonalProxyConfig } from '../facebook/facebookHttp';
import { resolveProxyInput } from '../facebook/facebookPersonal';
import { createNickAutoReply } from './nickAutoReply';
import {
  cookieMap,
  createNickInbox,
  type EngineInput,
  type InboxEngine,
  type InboxNick,
  type NickInboxOptions,
} from './nickInbox';

/** Nick Instagram, Threads, WhatsApp. Đăng nhập được là nhận tin luôn, không có nút bật riêng. */
export interface NickRecord extends InboxNick {
  /** Số ds_user_id trong cookie, ở WhatsApp là số điện thoại */
  uid: string;
  username: string;
  /** Mã của nick trong tin nhắn, có thể khác uid */
  chatUid: string;
  /** Tệp ảnh trong hộp thư của nick */
  avatar: string;
  addedAt: number;
  /** Lần đăng nhập gần nhất */
  cookieUpdatedAt: number;
}

/** Gửi ra web, không có cookie hay mật khẩu proxy */
export interface NickView {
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

export type ProxyInput = string | Partial<PersonalProxyConfig> | null;

export interface NicksOptions extends Pick<
  NickInboxOptions,
  'cookies' | 'reasons' | 'onLink' | 'onCall' | 'maxText' | 'alertTag' | 'dir' | 'cookieHelp'
> {
  platform: 'instagram' | 'threads' | 'whatsapp';
  name: string;
  launch?: (input: EngineInput, onCookies: (header: string) => void) => InboxEngine;
  /** Chạy trước khi xóa dữ liệu của nick */
  beforeRemove?: (id: string) => Promise<void>;
}

export const cleanNote = (note: string): string =>
  note
    .replace(/[\r\n\0]+/g, ' ')
    .trim()
    .slice(0, 120);

type Profile = Pick<NickRecord, 'name' | 'username' | 'avatar' | 'chatUid'>;

/** Danh sách nick của một nền tảng, mỗi nền tảng thêm cách đăng nhập của mình vào */
export function createNicks(opt: NicksOptions) {
  const { name: service } = opt;
  const filePath = path.join(env.dataDir, `${opt.platform}-accounts.enc`);
  let records: NickRecord[] | null = null;
  /** Tên và ảnh về trước khi nick mới kịp lưu */
  const early = new Map<string, Profile>();

  function load(): NickRecord[] {
    if (!records) {
      const saved = fs.existsSync(filePath)
        ? decryptJson<NickRecord[]>(JSON.parse(fs.readFileSync(filePath, 'utf8')) as EncryptedBlob)
        : [];
      records = Array.isArray(saved) ? saved : [];
    }
    return records;
  }

  function save(next: NickRecord[]): void {
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(encryptJson(next)), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, filePath);
    records = next;
  }

  const find = (id: string): NickRecord | undefined => load().find((r) => r.id === id);
  const mustFind = (id: string): NickRecord => {
    const r = find(id);
    if (!r) throw new Error(`Không tìm thấy nick ${service} này`);
    return r;
  };
  function patch(id: string, change: Partial<NickRecord>): NickRecord {
    const next = { ...mustFind(id), ...change, id };
    save(load().map((r) => (r.id === id ? next : r)));
    return next;
  }

  const profileOf = ({ name, username, avatar, chatUid }: NickRecord): Profile => ({
    name,
    username,
    avatar,
    chatUid,
  });

  const view = (r: NickRecord): NickView => ({
    id: r.id,
    uid: r.uid,
    name: r.name || r.username || `Nick ${service}`,
    username: r.username,
    avatar: r.avatar,
    note: r.note,
    cookieNames: Object.keys(cookieMap(r.cookie || '')),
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
    cookieHelp: opt.cookieHelp,
    reasons: opt.reasons,
    onLink: opt.onLink,
    onCall: opt.onCall,
    get: find,
    list: () => [...load()],
    setEnabled: (id, inboxEnabled) => void patch(id, { inboxEnabled }),
    cookies: opt.cookies,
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
    isOurs: (uid) => Boolean(uid) && load().some((r) => r.chatUid === uid || r.uid === uid),
  });

  return {
    platform: opt.platform,
    name: service,
    alertTag: opt.alertTag,
    inbox,
    autoReply,
    get: find,
    records: (): NickRecord[] => [...load()],
    list: (): NickView[] => load().map(view),

    /** Lưu nick vừa đăng nhập xong, giữ tên và ảnh đã biết */
    saveLogin(record: NickRecord): void {
      const known = find(record.id);
      const next = { ...record, ...early.get(record.id), ...(known ? profileOf(known) : {}) };
      save(known ? load().map((r) => (r.id === record.id ? next : r)) : [...load(), next]);
    },
    /** Đăng nhập xong hoặc bỏ dở */
    forgetEarly: (id: string): void => void early.delete(id),
    view,

    async update(id: string, change: { note?: string; proxy?: ProxyInput }): Promise<NickView> {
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
      await opt.beforeRemove?.(id);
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
export type Nicks = ReturnType<typeof createNicks>;
