import fs from 'node:fs';
import { env } from '../config/env';
import { hasServiceAccountFile } from '../db/firebase';
import { localVault } from '../db/localStore';
import { accountManager } from '../telegram/accountManager';

interface SeedAccountItem {
  id: string;
  nick: string;
  phone: string;
  apiId: number;
  apiHash: string;
  color: string;
  deviceModel: string;
  systemVersion: string;
  appVersion: string;
  langCode: string;
}

export async function runSeedIfAvailable(syncFirestore = true): Promise<number> {
  if (!fs.existsSync(env.seedPath)) {
    console.log('[Seed] Không thấy file accounts.seed.json — bỏ qua seed.');
    return 0;
  }

  const raw = JSON.parse(fs.readFileSync(env.seedPath, 'utf8')) as SeedAccountItem[];
  let imported = 0;

  for (const item of raw) {
    const existing = localVault.getById(item.id);
    const now = Date.now();
    localVault.upsert({
      id: item.id,
      nick: item.nick,
      phone: item.phone,
      apiId: Number(item.apiId),
      apiHash: item.apiHash,
      sessionString: existing?.sessionString || '',
      color: existing?.color || item.color || '#0ea5e9',
      deviceModel: existing?.deviceModel || item.deviceModel || 'Desktop',
      systemVersion: existing?.systemVersion || item.systemVersion || 'Windows 11',
      appVersion: existing?.appVersion || item.appVersion || '5.9.0',
      langCode: existing?.langCode || item.langCode || 'vi',
      proxy: existing?.proxy,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });
    imported++;
  }

  console.log(`[Seed] ✅ Đã mã hóa & lưu ${imported} tài khoản vào vault local (${env.vaultPath})`);

  if (syncFirestore && hasServiceAccountFile()) {
    await accountManager.syncAllPublicDocs();
    console.log(`[Seed] ✅ Đã đồng bộ metadata an toàn của ${imported} tài khoản lên Firestore.`);
  } else if (syncFirestore) {
    console.log(
      '[Seed] ℹ️ Chưa có serviceAccountKey.json — chỉ lưu vault local. Khi thêm file key và chạy worker, metadata sẽ tự đồng bộ lên Firestore.'
    );
  }

  return imported;
}

if (require.main === module) {
  runSeedIfAvailable(true)
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Seed] Lỗi:', err);
      process.exit(1);
    });
}
