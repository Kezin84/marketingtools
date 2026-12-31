import os from 'node:os';
import {
  clearFirestoreQuotaExceeded,
  getDb,
  hasServiceAccountFile,
  initFirebaseAdmin,
  isFirestoreQuotaExceeded,
  isQuotaError,
  markFirestoreQuotaExceeded,
  watchFcmTokens,
  watchNotificationSettings,
} from './db/firebase';
import { localVault } from './db/localStore';
import { runSeedIfAvailable } from './scripts/seedAccounts';
import { startCommandListener } from './commands/commandProcessor';
import {
  startRecurringScheduler,
  stopRecurringScheduler,
} from './scheduler/recurringEngine';
import { stopPersonalInboxes } from './facebook/personalInbox';
import { instagramNicks } from './instagram/instagram';
import { threadsNicks } from './threads/threads';
import { whatsappNicks } from './whatsapp/whatsapp';
import { stopBump } from './facebook/bumpPosts';
import { stopCommentRuns } from './facebook/commentRuns';
import { stopGroupRoams } from './facebook/groupRoams';
import { stopGroupRuns } from './facebook/groupRuns';
import { stopInvites } from './facebook/peopleInvites';
import { stopPeoplePc } from './facebook/peoplePc';
import { stopScans } from './facebook/peopleScans';
import { stopCookiePagePosts } from './facebook/pageCookiePosts';
import { stopPersonalPosts } from './facebook/personalPosts';
import { stopStories } from './facebook/storyQueue';
import { stopZaloAutoReply } from './zalo/zaloAutoReply';
import { stopZaloChats } from './zalo/zaloChat';
import { stopFriendQueue } from './zalo/zaloFriendQueue';
import { stopPostRuns } from './telegram/postRuns';
import { stopZaloPosts } from './zalo/zaloPosts';
import { stopOutreach } from './outreach/outreachEngine';
import { stopAiReply } from './ai/aiReply';
import { flushSentBy } from './autoReply/sentBy';
import { stopFacebookAutoReply } from './facebook/facebookAutoReply';
import { startMediaServer } from './server/mediaServer';
import { accountManager } from './telegram/accountManager';
import {
  loadAutoReplyFromDisk,
  stopAutoReplyEngine,
  watchAutoReplySettings,
} from './telegram/autoReplyEngine';
import {
  flushKeywordMonitorToDisk,
  loadKeywordMonitorFromDisk,
  watchKeywordMonitorSettings,
} from './telegram/keywordMonitorEngine';
import {
  loadCrmFromDisk,
  startCrmReminderScheduler,
  stopCrmReminderScheduler,
} from './telegram/crmEngine';
import {
  loadBulkDmFromDisk,
  stopBulkDmEngine,
} from './telegram/bulkDmEngine';
import {
  loadStoriesFromDisk,
  startStoryScheduler,
  stopStoryEngine,
} from './telegram/storyEngine';
import {
  loadSeedingFromDisk,
  stopSeedingEngine,
} from './telegram/seedingEngine';
import {
  loadPlaybooksFromDisk,
  startPlaybookScheduler,
  stopPlaybookEngine,
} from './telegram/playbookEngine';
import {
  getAccountLastSyncedAtLocal,
  loadDialogMetaCacheFromDisk,
  saveDialogMetaCacheToDisk,
  syncAccountDialogs,
} from './telegram/dialogSync';
import {
  loadOrdersFromDisk,
  startOrderReminders,
  stopOrderReminders,
} from './telegram/orderEngine';
import { loadTodosFromDisk, startTodoAlerts, stopTodoAlerts } from './todo/todoEngine';
import { closeBook, loadBook } from './telegram/chatBook';
import { finishBook, openBook } from './telegram/chatBookStart';
import {
  catchUpTelegram,
  catchUpTiming,
  startTelegramCatchUp,
  stopTelegramCatchUp,
} from './telegram/catchUp';
import { folderTiming, startFolderMoves, sweepArchive } from './telegram/folderMoves';
import { attachInboxListener, fixSavedMessagesTitle } from './telegram/inboxHandler';
import { stopCalls } from './calls/callHub';
import { attachCallListener } from './calls/telegramCalls';
import { startWakeWatch, stopWakeWatch } from './utils/wakeWatch';

async function main(): Promise<void> {
  console.log('======================================================');
  console.log('  SUPER SONAI Worker — MTProto 11-Account Manager');
  console.log('======================================================');

  // 1. Load encrypted local vault & local dialog/auto-reply/keyword caches (0 Firestore reads!)
  localVault.load();
  loadDialogMetaCacheFromDisk();
  loadBook();
  loadAutoReplyFromDisk();
  loadKeywordMonitorFromDisk();
  loadCrmFromDisk();
  loadBulkDmFromDisk();
  loadStoriesFromDisk();
  loadSeedingFromDisk();
  loadPlaybooksFromDisk();
  loadOrdersFromDisk();
  loadTodosFromDisk();
  if (localVault.getAll().length === 0) {
    await runSeedIfAvailable(false);
  }
  console.log(`[Vault] Đang quản lý ${localVault.getAll().length} tài khoản trong vault mã hóa.`);

  // 2. Verify Firebase Admin credentials
  if (!hasServiceAccountFile()) {
    console.error('\n❌ CHƯA CÓ FILE Firebase Service Account JSON!');
    console.error('Hãy làm 3 bước sau:');
    console.error('  1. Mở Firebase Console -> Project Settings -> Service accounts');
    console.error('  2. Bấm "Generate new private key"');
    console.error('  3. Đổi tên file tải về thành serviceAccountKey.json và đặt vào thư mục worker/\n');
    process.exit(1);
  }

  initFirebaseAdmin();
  const db = getDb();

  const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
    Promise.race([
      promise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`${label} timeout (${ms}ms)`)), ms)
      ),
    ]);

  // Prevent background Firestore retry timeouts from crashing the 11-account MTProto Worker
  process.on('unhandledRejection', (reason) => {
    if (isQuotaError(reason)) {
      markFirestoreQuotaExceeded();
      return;
    }
    console.warn('[Worker] Unhandled promise rejection (kept alive):', (reason as Error)?.message || reason);
  });

  // 3. Start local/Cloudflare Tunnel Media Proxy & Health Server FIRST (never blocked by Firestore quota!)
  startMediaServer();
  startWakeWatch();

  // 4. Attach realtime Inbox listener & auto-sync only if local cache has never synced this account
  accountManager.onClientConnected((accountId, client) => {
    attachInboxListener(accountId, client);
    attachCallListener(accountId, client);
    setTimeout(() => void catchUpTelegram(accountId), catchUpTiming.afterConnect);
    setTimeout(
      () => void sweepArchive(accountId, folderTiming.sweepAgain),
      folderTiming.sweepAfterConnect
    );
    fixSavedMessagesTitle(accountId);
    const lastSyncedLocal = getAccountLastSyncedAtLocal(accountId);
    if (lastSyncedLocal === 0) {
      setTimeout(() => {
        syncAccountDialogs(accountId, 200).catch((err) => {
          if (isQuotaError(err)) markFirestoreQuotaExceeded();
          else console.warn(`[AutoSync][${accountId}] Lỗi đồng bộ hội thoại:`, (err as Error).message);
        });
      }, 2000);
    }
  });

  // 5. Watch notification, auto-reply, keyword monitor settings, RAM-cached FCM tokens & command queue
  const unsubSettings = watchNotificationSettings();
  const unsubAutoReply = watchAutoReplySettings();
  const unsubKeywordMonitor = watchKeywordMonitorSettings();
  const unsubFcmTokens = watchFcmTokens();
  const unsubCommands = startCommandListener();

  // 6. Sync safe public metadata of all accounts to Firestore (non-blocking if Firestore quota exceeded)
  withTimeout(accountManager.syncAllPublicDocs(), 10_000, 'syncAllPublicDocs').catch((err) => {
    if (isQuotaError(err)) {
      markFirestoreQuotaExceeded();
    } else {
      console.warn('[Firestore] Tạm không đồng bộ được accounts metadata lúc khởi động:', (err as Error).message);
    }
  });

  // 7. Start Worker heartbeat to Firestore so Web UI knows Worker is online
  const updateHeartbeat = async (online: boolean) => {
    if (online && isFirestoreQuotaExceeded()) return;
    try {
      await withTimeout(
        db.collection('system').doc('worker').set(
          {
            online,
            hostname: os.hostname(),
            accountsTotal: localVault.getAll().length,
            accountsConnected: accountManager.getConnectedCount(),
            lastHeartbeatAt: Date.now(),
          },
          { merge: true }
        ),
        10_000,
        'updateHeartbeat'
      );
      clearFirestoreQuotaExceeded();
    } catch (err) {
      if (isQuotaError(err)) {
        markFirestoreQuotaExceeded();
      }
    }
  };

  void updateHeartbeat(true);
  const heartbeatTimer = setInterval(() => {
    void updateHeartbeat(true);
  }, 120_000);

  // 8. Connect saved Telegram accounts gently (staggered) & start recurring schedulers
  startFolderMoves();
  await openBook();
  await accountManager.connectSavedAccountsStaggered();
  void finishBook();
  accountManager.startPeriodicProfileSync();
  accountManager.startConnectionWatchdog();
  startTelegramCatchUp();
  void updateHeartbeat(true);
  startRecurringScheduler();
  startCrmReminderScheduler();
  startStoryScheduler();
  startPlaybookScheduler();
  startOrderReminders();
  startTodoAlerts();

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(`\n[Worker] Nhận tín hiệu ${signal}, đang ngắt kết nối an toàn...`);
    clearInterval(heartbeatTimer);
    await stopCalls();
    stopWakeWatch();
    stopTelegramCatchUp();
    saveDialogMetaCacheToDisk();
    await closeBook();
    stopRecurringScheduler();
    stopAutoReplyEngine();
    stopCrmReminderScheduler();
    stopBulkDmEngine();
    stopStoryEngine();
    stopSeedingEngine();
    stopPlaybookEngine();
    stopOrderReminders();
    stopTodoAlerts();
    stopPersonalPosts();
    stopCookiePagePosts();
    stopGroupRuns();
    stopCommentRuns();
    stopGroupRoams();
    stopPeoplePc();
    stopScans();
    stopInvites();
    stopStories();
    stopBump();
    stopFacebookAutoReply();
    stopAiReply();
    flushSentBy();
    stopZaloAutoReply();
    stopFriendQueue();
    stopZaloPosts();
    stopPostRuns();
    stopOutreach();
    stopZaloChats();
    await Promise.all([
      stopPersonalInboxes(),
      ...[instagramNicks, threadsNicks, whatsappNicks].map((nicks) => nicks.stop()),
    ]);
    flushKeywordMonitorToDisk();
    unsubSettings();
    unsubAutoReply();
    unsubKeywordMonitor();
    unsubFcmTokens();
    unsubCommands();
    await updateHeartbeat(false);
    await accountManager.shutdownAll();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[Worker] Lỗi khởi động nghiêm trọng:', err);
  process.exit(1);
});
