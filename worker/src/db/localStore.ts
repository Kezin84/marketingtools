import fs from 'node:fs';
import { env } from '../config/env';
import { decryptJson, encryptJson, type EncryptedBlob } from '../crypto/vault';
import type { ProxyConfig, VaultAccount } from '../types';

interface VaultFileSchema {
  accounts: VaultAccount[];
}

class LocalVaultStore {
  private accounts = new Map<string, VaultAccount>();
  private loaded = false;

  load(): VaultAccount[] {
    if (!fs.existsSync(env.vaultPath)) {
      this.accounts.clear();
      this.loaded = true;
      return [];
    }

    const raw = fs.readFileSync(env.vaultPath, 'utf8');
    const blob = JSON.parse(raw) as EncryptedBlob;
    const decoded = decryptJson<VaultFileSchema>(blob);

    this.accounts.clear();
    for (const acc of decoded.accounts || []) {
      this.accounts.set(acc.id, acc);
    }
    this.loaded = true;
    return this.getAll();
  }

  private ensureLoaded(): void {
    if (!this.loaded) {
      this.load();
    }
  }

  private save(): void {
    const payload: VaultFileSchema = {
      accounts: Array.from(this.accounts.values()),
    };
    const encrypted = encryptJson(payload);
    const tmpPath = `${env.vaultPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(encrypted, null, 2), 'utf8');
    fs.renameSync(tmpPath, env.vaultPath);
  }

  getAll(): VaultAccount[] {
    this.ensureLoaded();
    return Array.from(this.accounts.values());
  }

  getById(id: string): VaultAccount | undefined {
    this.ensureLoaded();
    return this.accounts.get(id);
  }

  upsert(account: VaultAccount): VaultAccount {
    this.ensureLoaded();
    const updated: VaultAccount = {
      ...account,
      updatedAt: Date.now(),
    };
    this.accounts.set(updated.id, updated);
    this.save();
    return updated;
  }

  updateSession(id: string, sessionString: string): VaultAccount | undefined {
    const existing = this.getById(id);
    if (!existing) return undefined;
    return this.upsert({
      ...existing,
      sessionString,
    });
  }

  updateProxy(id: string, proxy: ProxyConfig | undefined): VaultAccount | undefined {
    const existing = this.getById(id);
    if (!existing) return undefined;
    return this.upsert({
      ...existing,
      proxy,
    });
  }

  updateNick(id: string, nick: string): VaultAccount | undefined {
    const clean = nick.trim();
    if (!clean) return this.getById(id);
    const existing = this.getById(id);
    if (!existing) return undefined;
    if (existing.nick === clean) return existing;
    return this.upsert({
      ...existing,
      nick: clean,
    });
  }

  delete(id: string): boolean {
    this.ensureLoaded();
    const existed = this.accounts.delete(id);
    if (existed) {
      this.save();
    }
    return existed;
  }
}

export const localVault = new LocalVaultStore();

export function maskPhone(phone: string): string {
  const clean = phone.trim();
  if (clean.length <= 6) return clean;
  return `${clean.slice(0, 4)}****${clean.slice(-3)}`;
}

export function detectPhoneCountry(phone: string): string {
  const clean = phone.trim();
  if (clean.startsWith('+84')) return 'VN';
  if (clean.startsWith('+63')) return 'PH';
  if (clean.startsWith('+1')) return 'US';
  return 'INTL';
}
