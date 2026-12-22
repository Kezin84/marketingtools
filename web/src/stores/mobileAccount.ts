import { defineStore } from 'pinia';
import { ref } from 'vue';

export const useMobileAccountStore = defineStore('mobileAccount', () => {
  // Shared selected account state across desktop rails, mobile views, and MobileBottomNav
  const inboxAccountId = ref<string>('all');
  const outreachAccountId = ref<string>('');
  const composerAccountId = ref<string>('');
  const schedulerAccountId = ref<string>('');
  const schedulerMode = ref<'native' | 'recurring'>('native');

  // Live Composer target counts for badge rendering inside the mobile bottom sheet
  const composerTargetCountTotal = ref<number>(0);
  const composerTargetCountByAccount = ref<Record<string, number>>({});

  // Bottom sheet state & selection notification tick
  const sheetOpen = ref(false);
  const sheetPickTick = ref(0);

  function pickInboxAccount(accountId: string): void {
    inboxAccountId.value = accountId;
    sheetPickTick.value += 1;
  }

  function pickOutreachAccount(accountId: string): void {
    outreachAccountId.value = accountId;
    sheetPickTick.value += 1;
  }

  function pickComposerAccount(accountId: string): void {
    composerAccountId.value = accountId;
    sheetPickTick.value += 1;
  }

  function pickSchedulerAccount(accountId: string, mode?: 'native' | 'recurring'): void {
    schedulerAccountId.value = accountId;
    if (mode) {
      schedulerMode.value = mode;
    }
    sheetPickTick.value += 1;
  }

  return {
    inboxAccountId,
    outreachAccountId,
    composerAccountId,
    schedulerAccountId,
    schedulerMode,
    composerTargetCountTotal,
    composerTargetCountByAccount,
    sheetOpen,
    sheetPickTick,
    pickInboxAccount,
    pickOutreachAccount,
    pickComposerAccount,
    pickSchedulerAccount,
  };
});
