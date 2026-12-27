import { reactive } from 'vue';
import type { BulkDmMessageVariant } from '@/types';

/** Đợt nhắn Telegram đang soạn. Mỗi nick một bản, sang trang khác quay lại vẫn còn. */
export interface ScopeDraft {
  campaignName: string;
  rawListText: string;
  multiAccountIds: string[];
  variants: BulkDmMessageVariant[];
  activeVariantIdx: number;
  variantStrategy: 'round_robin' | 'random';
  delayMinSec: number;
  delayMaxSec: number;
  maxPerAccount: number;
  simulateTyping: boolean;
  skipExistingInbox: boolean;
  skipPreviouslySent: boolean;
  skipBlacklist: boolean;
  autoCrmTagIds: string[];
}
export const MULTI = '__multi__';
export const bulkDrafts = reactive<Record<string, ScopeDraft>>({});

export const makeEmptyVariant = (index: number): BulkDmMessageVariant => ({
  id: `var_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 5)}`,
  label: `Mẫu ${index}`,
  html: '',
  attachments: [],
  linkPreview: true,
  silent: false,
  invertMedia: false,
});
