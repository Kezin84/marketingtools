import { defineStore } from 'pinia';
import { ref } from 'vue';

/** Nick Telegram đang chọn, dùng chung cho cột nick và nút Nick ở thanh dưới điện thoại. */
export const useMobileAccountStore = defineStore('mobileAccount', () => {
  const inboxAccountId = ref<string>('all');
  const outreachAccountId = ref<string>('');
  const composerAccountId = ref<string>('');
  /** Bảng chọn nick đang mở */
  const sheetOpen = ref(false);

  function pickInboxAccount(accountId: string): void {
    inboxAccountId.value = accountId;
  }
  function pickOutreachAccount(accountId: string): void {
    outreachAccountId.value = accountId;
  }

  return {
    inboxAccountId,
    outreachAccountId,
    composerAccountId,
    sheetOpen,
    pickInboxAccount,
    pickOutreachAccount,
  };
});
