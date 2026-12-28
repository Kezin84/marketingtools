import { chatNameOf } from '../crm/chatNameBook';
import { dispatchPushNotification, getNotificationSettings } from '../db/firebase';
import { formatExternalPushNotification } from './notificationFormat';
import { pushTicket, type PushPlatform, type PushRef } from './pushTicket';

const MAX_PHOTO_REF = 400;

export interface ChatPush {
  platform: PushPlatform;
  /** Nick hoặc Trang nhận tin */
  account: string;
  nick: string;
  /** Tin riêng, không phải tin nhóm */
  dm: boolean;
  archived?: boolean;
  sender: string;
  /** Tên cuộc trò chuyện */
  chatTitle: string;
  text: string;
  /** Dòng đầu khi chuyển tiếp qua bot Telegram */
  botTitle: string;
  tag: string;
  url: string;
  /** Có thì hiện được ảnh khách và nút "Đã xem" */
  ref?: Omit<PushRef, 'p' | 'a'>;
  /** Đang có người gọi: hết hạn sau một phút */
  call?: boolean;
  /** Chuyện của app, như mất kết nối: dùng logo SUPER SONAI */
  system?: boolean;
}

/** Thông báo một tin nhắn ra điện thoại, mọi nền tảng dùng chung một kiểu */
export function pushChat(push: ChatPush): void {
  // Cuộc trò chuyện đã đổi tên trên SUPER SONAI thì thông báo cũng dùng tên đó
  const own = push.system ? '' : chatNameOf(push.platform, push.account, push.ref);
  const n = own
    ? {
        ...push,
        chatTitle: own,
        sender: push.dm ? own : push.sender,
        botTitle: push.botTitle.replace(push.chatTitle, () => own),
      }
    : push;
  const fmt = formatExternalPushNotification(getNotificationSettings().displayFormat, {
    accountId: n.account,
    isPrivate: n.dm,
    isArchived: n.archived === true,
    accountNick: n.nick,
    senderName: n.sender,
    chatTitle: n.chatTitle,
    messageText: n.text,
  });
  const { m, ...chat } = n.ref || { c: '' };
  const photo = Boolean(m) && m!.length <= MAX_PHOTO_REF && fmt.showMessage;
  void dispatchPushNotification({
    title: n.botTitle,
    body: n.text,
    fcmTitle: fmt.title,
    fcmBody: fmt.body,
    fcmEnabled: fmt.enabled && !fmt.muted,
    fcmTag: fmt.groupByChat ? n.tag : `${n.tag}_${Date.now()}`,
    conversationId: n.platform === 'telegram' ? n.tag : '',
    accountId: n.account,
    accountNick: n.nick,
    url: n.url,
    ...(n.call ? { ttl: 60 } : {}),
    look: {
      ...(n.call ? { call: '1' } : {}),
      platform:
        n.system || fmt.masked
          ? 'app'
          : n.platform === 'page' || n.platform === 'messenger'
            ? 'facebook'
            : n.platform,
      ...(fmt.head ? { head: fmt.head, nick: fmt.nick } : {}),
      ...(n.ref && !fmt.masked
        ? {
            ticket: pushTicket({ p: n.platform, a: n.account, ...chat, ...(photo ? { m } : {}) }),
            ...(fmt.showPerson ? { face: '1' } : {}),
            ...(photo ? { photo: '1' } : {}),
          }
        : {}),
    },
  }).catch((err) => console.warn('[Push] Lỗi gửi thông báo:', (err as Error).message));
}
