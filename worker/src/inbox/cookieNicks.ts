import { resolveProxyInput } from '../facebook/facebookPersonal';
import { cookieHeader, readCookieInput } from './cookieInput';
import { cookieMap } from './nickInbox';
import {
  cleanNote,
  createNicks,
  type NickRecord,
  type NicksOptions,
  type NickView,
  type ProxyInput,
} from './nicks';

/** Nick đăng nhập bằng cookie: Instagram và Threads. */
export interface CookieNickLogin {
  /** Rỗng = thêm nick, có = đăng nhập lại nick đó */
  id: string;
  cookie: string;
  note?: string;
  proxy?: ProxyInput;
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
  launch?: NicksOptions['launch'];
}

const REQUIRED = ['sessionid', 'csrftoken', 'ds_user_id'];
const KEPT = [
  ...REQUIRED,
  ...['mid', 'ig_did', 'datr', 'rur', 'shbid', 'shbts', 'dpr', 'wd', 'ps_l', 'ps_n'],
];

export function createCookieNicks(opt: CookieNicksOptions) {
  const { hosts, idPrefix, ...rest } = opt;
  const nicks = createNicks({
    ...rest,
    cookieHelp: `Hãy lấy lại cookie rồi bấm Đăng nhập lại ở trang Nick ${opt.name}.`,
    cookies: (r) => cookieMap(r.cookie),
  });
  return {
    ...nicks,

    async login(input: CookieNickLogin): Promise<NickView> {
      const pairs = readCookieInput(input.cookie, hosts);
      const missing = REQUIRED.filter((k) => !pairs.get(k));
      if (missing.length > 0) {
        throw new Error(
          `Cookie thiếu ${missing.join(', ')}. Hãy đăng nhập ${hosts[0]} trên trình duyệt rồi lấy lại toàn bộ cookie.`
        );
      }
      const uid = pairs.get('ds_user_id') || '';
      if (!/^\d{1,30}$/.test(uid)) throw new Error('Cookie có ds_user_id không đúng, hãy lấy lại');
      const id = `${idPrefix}_${uid}`;
      if (input.id && input.id !== id) {
        throw new Error(
          `Cookie này là của nick ${opt.name} khác, không phải nick đang đăng nhập lại`
        );
      }
      const old = nicks.get(id);
      const now = Date.now();
      const record: NickRecord = {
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
        await nicks.inbox.signIn(record, () => nicks.saveLogin(record));
      } finally {
        nicks.forgetEarly(id);
      }
      return nicks.view(nicks.get(id) || record);
    },
  };
}
export type CookieNicks = ReturnType<typeof createCookieNicks>;
