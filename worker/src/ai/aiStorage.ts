import fs from 'node:fs';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';

/** Đọc ghi các tệp mã hóa của phần AI. */
export function readEncrypted<T>(file: string): Partial<T> {
  if (!fs.existsSync(file)) return {};
  try {
    return decryptJson<Partial<T>>(JSON.parse(fs.readFileSync(file, 'utf8')) as EncryptedBlob);
  } catch (err) {
    console.warn('[AI] Không đọc được dữ liệu đã lưu:', (err as Error).message);
    return {};
  }
}

export function writeEncrypted(file: string, value: unknown): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(encryptJson(value)), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
}
