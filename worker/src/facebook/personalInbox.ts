import { env } from '../config/env';
import { cookieMap, createNickInbox, type InboxNick } from '../inbox/nickInbox';
import {
  extractCookieKeys,
  getPersonalRecord,
  listPersonalRecords,
  updatePersonalRecord,
} from './facebookPersonalStore';

export { inboxTiming, type InboxMessage } from '../inbox/nickInbox';

/** Tin nhắn Messenger của nick cá nhân. */
const COOKIE_HELP = 'Hãy lấy lại cookie đầy đủ rồi bấm Cập nhật ở mục Nick cá nhân.';

function cookiesOf(r: InboxNick): Record<string, string> {
  const keys = extractCookieKeys(r.cookie);
  const missing = ['c_user', 'xs', 'datr'].filter((k) => !keys.includes(k));
  if (missing.length > 0) {
    throw new Error(
      r.cookie
        ? `Cookie của nick này thiếu ${missing.join(', ')} nên chưa đọc được tin nhắn. ${COOKIE_HELP}`
        : `Nick này đăng nhập bằng token, mà tin nhắn cần cookie. ${COOKIE_HELP}`
    );
  }
  return cookieMap(r.cookie);
}

export const messengerInbox = createNickInbox({
  platform: 'messenger',
  name: 'Messenger',
  service: 'Facebook',
  dir: 'fbmsg',
  alertTag: 'fbm',
  path: '/facebook/messages',
  maxText: 20_000,
  cookieHelp: COOKIE_HELP,
  get: getPersonalRecord,
  list: listPersonalRecords,
  setEnabled: (id, inboxEnabled) => void updatePersonalRecord(id, { inboxEnabled }),
  cookies: cookiesOf,
});

export const {
  setInboxListener,
  enableInbox,
  submitInboxPin,
  disableInbox,
  forgetInbox,
  reloginInbox,
  restartInbox,
  inboxReady,
  inboxHasHistory,
  inboxMessages,
  inboxOpen,
  inboxSend,
  stopPersonalInboxes,
} = messengerInbox;

export function startPersonalInboxes(): void {
  if (env.allowedAdminEmail) messengerInbox.startPersonalInboxes();
}
