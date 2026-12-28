import { computed, type ComputedRef } from 'vue';
import { useAccountsStore } from '@/stores/accounts';
import { useFacebookStore } from '@/stores/facebook';
import type { MediaAttachment, QuickReplyDoc } from '@/types';
import { useChatPlatform, type ChatPlatformId } from '@/utils/chatPlatform';
import { CRM_PLATFORM_NAMES, type CrmPlatform } from '@/utils/crmTarget';
import { extractPlainText } from '@/utils/telegramFormat';

/** Kho nội dung: mỗi mục thuộc phần chung hoặc của riêng một nick, nền tảng nào cũng dùng được. */
export type KhoItem = QuickReplyDoc;

/** Mã của phần chung */
export const SHARED = 'all';
export const SHARED_NAME = 'Chung, nick nào cũng thấy';

/** Telegram dùng thẳng mã tài khoản như mẫu cũ, nền tảng khác có tên ở đầu: "zalo:mã" */
export const khoKey = (platform: CrmPlatform, id: string): string =>
  platform === 'telegram' ? id : `${platform}:${id}`;

export interface KhoNick {
  key: string;
  platform: CrmPlatform;
  id: string;
  name: string;
}

const PERSONAL: ChatPlatformId[] = ['messenger', 'zalo', 'instagram', 'whatsapp', 'threads'];
export const KHO_PLATFORMS = Object.keys(CRM_PLATFORM_NAMES) as CrmPlatform[];

/** Nick của mọi nền tảng */
export function useKhoNicks(): ComputedRef<KhoNick[]> {
  const accounts = useAccountsStore();
  const pages = useFacebookStore();
  const personal = PERSONAL.map((platform) => ({
    platform,
    store: useChatPlatform(platform).store,
  }));
  return computed(() => {
    const of = (platform: CrmPlatform, id: string, name: string): KhoNick => ({
      key: khoKey(platform, id),
      platform,
      id,
      name: name || CRM_PLATFORM_NAMES[platform],
    });
    return [
      ...accounts.orderedAccounts.map((a) => of('telegram', a.id, a.nick)),
      ...pages.enabledPages.map((p) => of('page', p.id, p.name)),
      ...personal.flatMap(({ platform, store }) =>
        store.enabledIds.map((id) => of(platform, id, store.nickName(id)))
      ),
    ];
  });
}

export const khoText = (item: KhoItem): string => extractPlainText(item.content || '').trim();
export const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const isVoice = (item: KhoItem): boolean => Boolean(item.attachments?.[0]?.voice);
/** Một ảnh hoặc video không kèm chữ: hiện thành ô ảnh, bấm nhiều ô để gửi cùng lúc */
export const isTile = (item: KhoItem): boolean =>
  item.attachments?.length === 1 &&
  item.attachments[0].kind !== 'document' &&
  !item.shortcut &&
  !khoText(item);

const NAMES = { photo: 'ảnh', video: 'video', document: 'tệp' };
/** Ví dụ "3 ảnh, 1 video" */
export function filesText(files: MediaAttachment[] = []): string {
  if (files[0]?.voice) return 'Ghi âm';
  return (['photo', 'video', 'document'] as const)
    .map((kind) => ({ kind, n: files.filter((f) => f.kind === kind).length }))
    .filter((x) => x.n)
    .map((x) => `${x.n} ${NAMES[x.kind]}`)
    .join(', ');
}

/** Nền tảng này gửi được tệp đó không. '' = mọi loại, null = chỉ gửi chữ */
export const canTake = (file: MediaAttachment, accept: string | null): boolean =>
  accept === '' ||
  (accept !== null && accept.split(',').some((a) => file.mimeType.startsWith(a.replace('*', ''))));
