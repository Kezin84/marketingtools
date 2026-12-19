import os from 'node:os';
import {
  getDb,
  hasServiceAccountFile,
  initFirebaseAdmin,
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
import { syncAccountDialogs } from './telegram/dialogSync';
import { attachInboxListener } from './telegram/inboxHandler';

async function main(): Promise<void> {
  console.log('======================================================');
  console.log('  TeleHub Worker — MTProto 11-Account Manager');
  console.log('======================================================');

  // 1. Load encrypted local vault; seed 11 accounts automatically on first boot
  localVault.load();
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

  // 3. Attach realtime Inbox listener & auto-sync Main + Archive dialogs when needed (skips if synced within 30 min)
  accountManager.onClientConnected((accountId, client) => {
    attachInboxListener(accountId, client);
    setTimeout(async () => {
      try {
        const snap = await db.collection('accounts').doc(accountId).get();
        const lastSyncedAt = Number(snap.data()?.lastSyncedAt || 0);
        const dialogsCount = Number(snap.data()?.dialogsCount || 0);
        if (dialogsCount === 0 || Date.now() - lastSyncedAt > 30 * 60 * 1000) {
          await syncAccountDialogs(accountId, 200);
        }
      } catch (err) {
        console.warn(`[AutoSync][${accountId}] Lỗi đồng bộ hội thoại:`, (err as Error).message);
      }
    }, 1500);
  });

  // 4. Sync safe public metadata of all accounts to Firestore
  await accountManager.syncAllPublicDocs();

  // 5. Watch notification settings & start command queue listener
  const unsubSettings = watchNotificationSettings();
  const unsubCommands = startCommandListener();

  // 6. Start local/Cloudflare Tunnel Media Proxy & Upload Server
  startMediaServer();

  // 7. Start Worker heartbeat to Firestore so Web UI knows Worker is online
  const updateHeartbeat = async (online: boolean) => {
    try {
      await db.collection('system').doc('worker').set(
        {
          online,
          hostname: os.hostname(),
          accountsTotal: localVault.getAll().length,
          accountsConnected: accountManager.getConnectedCount(),
          lastHeartbeatAt: Date.now(),
        },
        { merge: true }
      );
    } catch {
      // Ignore transient network errors
    }
  };

  await updateHeartbeat(true);
  const heartbeatTimer = setInterval(() => {
    void updateHeartbeat(true);
  }, 25_000);

  // 8. Connect saved Telegram accounts gently (staggered) & start recurring scheduler
  await accountManager.connectSavedAccountsStaggered();
  await updateHeartbeat(true);
  startRecurringScheduler();

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(`\n[Worker] Nhận tín hiệu ${signal}, đang ngắt kết nối an toàn...`);
    clearInterval(heartbeatTimer);
    stopRecurringScheduler();
    unsubSettings();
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
