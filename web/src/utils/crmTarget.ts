import type { Router } from 'vue-router';
import { useInboxStore } from '@/stores/inbox';
import type { ConversationDoc, CrmCustomerDoc, CrmReminderDoc, CrmTagDef } from '@/types';
import type { PlatformTab } from '@/utils/platform';
import type { SocialId } from '@/utils/socialApi';

/** Khách của một khung chat, nền tảng nào cũng quy về dạng này để dùng chung hồ sơ khách. */

export type CrmPlatform = 'telegram' | 'messenger' | 'page' | 'zalo' | SocialId;

export interface CrmTarget {
  convId: string;
  accountId: string;
  accountNick: string;
  chatId: string;
  chatTitle: string;
  chatUsername?: string | null;
  chatType: ConversationDoc['chatType'];
  /** Ghi chú có sẵn ở cuộc trò chuyện Telegram, hiện khi hồ sơ chưa có ghi chú */
  note?: string | null;
}

export const CRM_PLATFORM_NAMES: Record<CrmPlatform, string> = {
  telegram: 'Telegram',
  messenger: 'Facebook',
  page: 'Trang Facebook',
  zalo: 'Zalo',
  instagram: 'Instagram',
  threads: 'Threads',
  whatsapp: 'WhatsApp',
};

/** Các bước của khách, theo thứ tự. Lưu chung với nhãn nên mã trùng với nhãn có sẵn. */
export const CRM_STAGES: CrmTagDef[] = [
  { id: 'new', label: 'Khách mới', color: '#38bdf8' },
  { id: 'asking', label: 'Đang hỏi', color: '#fbbf24' },
  { id: 'closed', label: 'Đã chốt', color: '#34d399' },
  { id: 'shipping', label: 'Chờ giao', color: '#a78bfa' },
  { id: 'delivered', label: 'Đã giao', color: '#94a3b8' },
];
const STAGE_IDS = CRM_STAGES.map((s) => s.id);
export const isStage = (tagId: string): boolean => STAGE_IDS.includes(tagId);
/** Hồ sơ cũ có thể có vài bước cùng lúc: lấy bước xa nhất */
export const stageOf = (tags: string[] = []): CrmTagDef | null =>
  [...CRM_STAGES].reverse().find((s) => tags.includes(s.id)) || null;

/** Telegram giữ mã cũ "nick__chat", nền tảng khác có tên ở đầu: "zalo:nick__chat" */
export const crmConvId = (platform: CrmPlatform, account: string, chat: string): string =>
  `${platform === 'telegram' ? '' : `${platform}:`}${account}__${chat}`;
export const crmPlatformOf = (convId: string): CrmPlatform =>
  (/^([a-z]+):/.exec(convId)?.[1] as CrmPlatform | undefined) || 'telegram';
export const crmTabOf = (convId: string): PlatformTab => {
  const p = crmPlatformOf(convId);
  return p === 'messenger' || p === 'page' ? 'facebook' : p;
};

/** Tên thật mình đã ghi, chưa ghi thì tên cuộc trò chuyện */
export const customerName = (c: Pick<CrmCustomerDoc, 'name' | 'chatTitle'>): string =>
  c.name || c.chatTitle;

/** Đường dẫn mở đúng khung chat của khách */
export function crmChatRoute(c: Pick<CrmTarget, 'convId' | 'accountId' | 'chatId'>) {
  const platform = crmPlatformOf(c.convId);
  if (platform === 'telegram') return { path: '/inbox', query: { conv: c.convId } };
  if (platform === 'page') {
    return { path: '/facebook', query: { conv: c.chatId.slice(0, c.chatId.lastIndexOf(':')) } };
  }
  return {
    path: platform === 'messenger' ? '/facebook' : `/${platform}/chat`,
    query: { acc: c.accountId, chat: c.chatId },
  };
}

export function openCrmChat(router: Router, c: CrmCustomerDoc | CrmReminderDoc): void {
  if (crmPlatformOf(c.convId) === 'telegram') {
    const inbox = useInboxStore();
    // Khách lâu không nhắn thì chưa có trong danh sách đang tải
    if (!inbox.conversations.some((x) => x.id === c.convId)) {
      inbox.upsertLocalConversation({
        id: c.convId,
        accountId: c.accountId,
        accountNick: 'accountNick' in c ? c.accountNick : '',
        accountColor: 'accountColor' in c ? c.accountColor : '#0ea5e9',
        chatId: c.chatId,
        chatTitle: c.chatTitle,
        chatUsername: c.chatUsername ?? null,
        chatType: c.chatType,
        category: c.chatType === 'private' ? 'dm' : 'group',
        archived: false,
        hasPhoto: true,
        lastMessageText: c.note,
        lastMessageSender: c.chatTitle,
        lastMessageOut: false,
        lastMessageAt: c.updatedAt,
        unreadCount: 0,
        updatedAt: c.updatedAt,
      });
    }
  }
  void router.push(crmChatRoute(c));
}
