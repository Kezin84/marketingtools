import crypto from 'node:crypto';
import { assertVaultSecret } from '../config/env';

const ALGO = 'aes-256-gcm';

export interface EncryptedBlob {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

export function encryptJson<T>(payload: T): EncryptedBlob {
  const key = assertVaultSecret();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const plain = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
}

export function decryptJson<T>(blob: EncryptedBlob): T {
  const key = assertVaultSecret();
  const iv = Buffer.from(blob.iv, 'base64');
  const tag = Buffer.from(blob.tag, 'base64');
  const data = Buffer.from(blob.data, 'base64');

  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8')) as T;
}
