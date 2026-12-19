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
import { startMediaServer } from './server/mediaServer';
import { accountManager } from './telegram/accountManager';
import {
  getAccountLastSyncedAtLocal,
  loadDialogMetaCacheFromDisk,
  syncAccountDialogs,
} from './telegram/dialogSync';
import { attachInboxListener } from './telegram/inboxHandler';

async function main(): Promise<void> {
  console.log('======================================================');
  console.log('  TeleHub Worker — MTProto 11-Account Manager');
  console.log('======================================================');

  // 1. Load encrypted local vault & local dialog metadata cache (0 Firestore reads!)
  localVault.load();
  loadDialogMetaCacheFromDisk();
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

  // 4. Attach realtime Inbox listener & auto-sync only if local cache has never synced this account
  accountManager.onClientConnected((accountId, client) => {
    attachInboxListener(accountId, client);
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

  // 5. Watch notification settings, RAM-cached FCM tokens & command queue listener
  const unsubSettings = watchNotificationSettings();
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

  // 8. Connect saved Telegram accounts gently (staggered) & start recurring scheduler
  await accountManager.connectSavedAccountsStaggered();
  void updateHeartbeat(true);
  startRecurringScheduler();

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(`\n[Worker] Nhận tín hiệu ${signal}, đang ngắt kết nối an toàn...`);
    clearInterval(heartbeatTimer);
    stopRecurringScheduler();
    unsubSettings();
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
