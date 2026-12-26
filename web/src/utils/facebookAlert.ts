import { useInboxStore } from '@/stores/inbox';
import { useMessagePopupStore } from '@/stores/messagePopup';
import {
  formatNotificationContent,
  getEffectiveExternalFormat,
  normalizeNotificationDisplaySettings,
} from '@/utils/notificationFormat';
import { platformOf } from '@/utils/platform';
import { showSystemNotification } from '@/utils/pwa';
import { playRingtone } from '@/utils/sound';

const MAX_POPUPS = 3;

export interface FacebookAlert {
  /** Cùng mã thì khung sau thay khung trước */
  id: string;
  name: string;
  avatarUrl: string;
  text: string;
  count: number;
  at: number;
  url: string;
  /** Đang mở sẵn trước mắt: chỉ kêu chuông */
  onScreen: boolean;
}

/** Chuông, khung nổi và thông báo hệ thống, theo đúng cài đặt thông báo của Telegram. */
export function announceFacebook(
  page: { id: string; name: string },
  alerts: FacebookAlert[],
  open: (url: string) => void
): void {
  const inboxStore = useInboxStore();
  const popupStore = useMessagePopupStore();
  const settings = inboxStore.notifSettings;
  const display = normalizeNotificationDisplaySettings(settings.displayFormat);
  if (alerts.length === 0 || display.byAccount?.[page.id]?.muted) return;
  if (settings.soundEnabled) void playRingtone(settings.ringtoneId);
  if (!settings.browserNotifEnabled) return;

  const external = getEffectiveExternalFormat(display);
  for (const a of [...alerts].sort((x, y) => x.at - y.at).slice(-MAX_POPUPS)) {
    if (!document.hidden && a.onScreen) continue;
    const context = {
      accountId: page.id,
      isPrivate: true,
      isArchived: false,
      accountNick: page.name,
      senderName: a.name,
      chatTitle: a.name,
      messageText: a.text,
      unreadCount: a.count,
    };
    if (!document.hidden) {
      if (!display.inApp.enabled) continue;
      const text = formatNotificationContent(display.inApp, context, 'inApp', display.byAccount);
      popupStore.push(
        {
          id: a.id,
          conversationId: '',
          accountId: page.id,
          accountNick: text.accountLabel,
          accountColor: '#1877f2',
          chatId: '',
          chatTitle: text.title,
          chatType: 'private',
          senderName: text.senderPrefix,
          messageText: text.body,
          unreadCount: a.count,
          timestamp: a.at,
          showAvatar: display.inApp.showAvatar && !text.hideAvatar,
          showAccountBadge: display.inApp.showAccountBadge && !text.hideAvatar,
          facebook: { url: a.url, avatarUrl: a.avatarUrl },
        },
        (display.inApp.durationSec || 5) * 1000
      );
    } else if (external.enabled && !inboxStore.fcmTokenRegistered) {
      // Máy đã đăng ký nhận thông báo nền thì điện thoại gửi rồi, hiện thêm ở đây là báo 2 lần
      const text = formatNotificationContent(external, context, 'external', display.byAccount);
      void showSystemNotification({
        title: text.title,
        body: text.body,
        tag: a.id,
        url: a.url,
        platform: platformOf(a.url),
        onClickFallback: () => open(a.url),
      });
    }
  }
}
