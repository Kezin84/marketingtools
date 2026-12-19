import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const workerRoot = path.resolve(__dirname, '../..');
const dataDir = path.join(workerRoot, 'data');
const uploadsDir = path.join(dataDir, 'uploads');
const cacheDir = path.join(dataDir, 'cache');

for (const dir of [dataDir, uploadsDir, cacheDir]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export const env = {
  workerRoot,
  dataDir,
  uploadsDir,
  cacheDir,
  vaultPath: path.join(dataDir, 'vault.enc'),
  seedPath: path.join(dataDir, 'accounts.seed.json'),
  firebaseServiceAccountPath: path.resolve(
    workerRoot,
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH || './serviceAccountKey.json'
  ),
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID || 'marketingtool-9b258',
  vaultSecret: process.env.VAULT_SECRET || '',
  mediaServerPort: Number(process.env.MEDIA_SERVER_PORT || 3847),
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  allowedAdminEmail: (process.env.ALLOWED_ADMIN_EMAIL || '').trim().toLowerCase(),
  alertBotToken: (process.env.ALERT_BOT_TOKEN || '').trim(),
  alertBotChatId: (process.env.ALERT_BOT_CHAT_ID || '').trim(),
};

export function assertVaultSecret(): Buffer {
  if (!env.vaultSecret || env.vaultSecret.length < 32) {
    throw new Error(
      'VAULT_SECRET is missing or too short in worker/.env. Generate 64 hex chars via: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(env.vaultSecret)) {
    return Buffer.from(env.vaultSecret, 'hex');
  }
  return Buffer.from(env.vaultSecret.padEnd(32, '0').slice(0, 32), 'utf8');
}
