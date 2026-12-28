import fs from 'node:fs';
import path from 'node:path';
import bigInt from 'big-integer';
import {
  Api,
  HttpProxyTransport,
  SocksTransport,
  TelegramClient,
  type Transport,
} from 'teleproto';
import { CustomFile } from 'teleproto/client/uploads';
import { StringSession } from 'teleproto/sessions';
import { LogLevel } from 'teleproto/extensions/Logger';
import { env } from '../config/env';
import {
  clearFirestoreQuotaExceeded,
  getDb,
  isFirestoreQuotaExceeded,
  isQuotaError,
  markFirestoreQuotaExceeded,
} from '../db/firebase';
import {
  detectPhoneCountry,
  localVault,
  maskPhone,
} from '../db/localStore';
import { dropAccount, putAccount } from './chatBook';
import { invalidateAvatarCache } from '../server/mediaServer';
import type {
  AccountAuthState,
  AccountConnectionStatus,
  AccountPublicDoc,
  ProxyConfig,
  VaultAccount,
} from '../types';

interface PendingAuthFlow {
  client: TelegramClient;
  resolveCode?: (code: string) => void;
  rejectCode?: (err: Error) => void;
  resolvePassword?: (pw: string) => void;
  rejectPassword?: (err: Error) => void;
  timeoutHandle: NodeJS.Timeout;
  cancelled: boolean;
}

export interface RuntimeAccountState {
  status: AccountConnectionStatus;
  authState: AccountAuthState;
  telegramUserId?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  bio?: string;
  isPremium?: boolean;
  hasPhoto?: boolean;
  avatarUpdatedAt?: number;
  floodWaitUntil?: number | null;
  spamStatus?: string | null;
  lastError?: string | null;
  lastSyncedAt?: number | null;
  dialogsCount?: number;
}

type OnClientConnectedHook = (accountId: string, client: TelegramClient) => void;

class AccountManager {
  private clients = new Map<string, TelegramClient>();
  private runtime = new Map<string, RuntimeAccountState>();
  private pendingAuth = new Map<string, PendingAuthFlow>();
  private onConnectedHooks: OnClientConnectedHook[] = [];
  private publicDocSeq = new Map<string, number>();
  private publicDocQueue = new Map<string, Promise<void>>();

  onClientConnected(hook: OnClientConnectedHook): void {
    this.onConnectedHooks.push(hook);
  }

  getClient(accountId: string): TelegramClient | undefined {
    return this.clients.get(accountId);
  }

  getRuntime(accountId: string): RuntimeAccountState {
    return (
      this.runtime.get(accountId) || {
        status: 'offline',
        authState: 'unauthenticated',
      }
    );
  }

  /** Chat với chính mình = Saved Messages của nick đó */
  isSavedMessages(accountId: string, chatId: string): boolean {
    const selfId = this.getRuntime(accountId).telegramUserId;
    return Boolean(selfId && selfId === chatId);
  }

  getConnectedCount(): number {
    let count = 0;
    for (const [id, client] of this.clients.entries()) {
      if (client.connected && this.runtime.get(id)?.status === 'online') {
        count++;
      }
    }
    return count;
  }

  private buildTransport(proxy?: ProxyConfig): Transport | undefined {
    if (!proxy || !proxy.enabled || !proxy.host || !proxy.port) {
      return undefined;
    }
    if (proxy.type === 'http') {
      return new HttpProxyTransport({
        host: proxy.host,
        port: Number(proxy.port),
        username: proxy.username || undefined,
        password: proxy.password || undefined,
        timeout: 10,
      });
    }
    return new SocksTransport({
      host: proxy.host,
      port: Number(proxy.port),
      version: proxy.type === 'socks4' ? 4 : 5,
      username: proxy.username || undefined,
      password: proxy.password || undefined,
      timeout: 10,
    });
  }

  private createClient(account: VaultAccount): TelegramClient {
    const session = new StringSession(account.sessionString || '');
    const transport = this.buildTransport(account.proxy);
    const client = new TelegramClient(session, account.apiId, account.apiHash, {
      connectionRetries: 5,
      reconnectRetries: Infinity,
      timeout: 15,
      deviceModel: account.deviceModel || 'Desktop',
      systemVersion: account.systemVersion || 'Windows 11',
      appVersion: account.appVersion || '5.9.0',
      langCode: account.langCode || 'vi',
      systemLangCode: account.langCode || 'vi',
      ...(transport ? { transport } : {}),
    });
    client.setLogLevel(LogLevel.WARN);
    return client;
  }

  async syncAllPublicDocs(): Promise<void> {
    const accounts = localVault.getAll();
    for (const acc of accounts) {
      if (!this.runtime.has(acc.id)) {
        this.runtime.set(acc.id, {
          status: 'offline',
          authState: acc.sessionString ? 'authenticated' : 'unauthenticated',
        });
      }
      await this.pushPublicDoc(acc.id);
    }
  }

  /**
   * Mạng chớp (đổi Wi-Fi) làm "offline" và "online" được ghi gần như cùng lúc. Ghi lần lượt từng nick
   * và bỏ bản đã cũ, để trạng thái cuối trên web luôn là trạng thái mới nhất.
   */
  private enqueuePublicDocWrite(accountId: string, write: () => Promise<void>): Promise<void> {
    const seq = (this.publicDocSeq.get(accountId) || 0) + 1;
    this.publicDocSeq.set(accountId, seq);
    const run = (this.publicDocQueue.get(accountId) || Promise.resolve()).then(() =>
      this.publicDocSeq.get(accountId) === seq ? write() : undefined
    );
    // Lượt sau vẫn chạy dù lượt này lỗi; nơi gọi vẫn nhận được lỗi qua `run`
    this.publicDocQueue.set(
      accountId,
      run.catch(() => undefined)
    );
    return run;
  }

  async pushPublicDoc(accountId: string, patch?: Partial<RuntimeAccountState>): Promise<void> {
    const acc = localVault.getById(accountId);
    if (!acc) return;

    const current: RuntimeAccountState = {
      status: 'offline',
      authState: acc.sessionString ? 'authenticated' : 'unauthenticated',
      ...(this.runtime.get(accountId) || {}),
      ...(patch || {}),
    };
    this.runtime.set(accountId, current);

    const doc: AccountPublicDoc = {
      id: acc.id,
      nick: acc.nick,
      phoneMasked: maskPhone(acc.phone),
      phoneCountry: detectPhoneCountry(acc.phone),
      color: acc.color,
      deviceModel: acc.deviceModel,
      systemVersion: acc.systemVersion,
      appVersion: acc.appVersion,
      langCode: acc.langCode,
      hasSession: Boolean(acc.sessionString),
      status: current.status,
      authState: current.authState,
      telegramUserId: current.telegramUserId,
      username: current.username,
      firstName: current.firstName,
      lastName: current.lastName,
      bio: current.bio,
      isPremium: Boolean(current.isPremium),
      hasPhoto: Boolean(current.hasPhoto),
      avatarUpdatedAt: current.avatarUpdatedAt,
      proxyEnabled: Boolean(acc.proxy?.enabled),
      proxySummary: acc.proxy?.enabled
        ? `${acc.proxy.type.toUpperCase()}://${acc.proxy.host}:${acc.proxy.port}`
        : undefined,
      dialogsCount: current.dialogsCount,
      floodWaitUntil: current.floodWaitUntil ?? null,
      spamStatus: current.spamStatus ?? null,
      lastError: current.lastError ?? null,
      lastSyncedAt: current.lastSyncedAt ?? null,
      updatedAt: Date.now(),
    };

    putAccount(acc.id, { ...doc });
    await this.enqueuePublicDocWrite(accountId, async () => {
      if (isFirestoreQuotaExceeded()) return;
      try {
        const db = getDb();
        await Promise.race([
          db.collection('accounts').doc(acc.id).set(stripUndefined(doc), { merge: true }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('pushPublicDoc timeout (5000ms)')), 5_000)
          ),
        ]);
        clearFirestoreQuotaExceeded();
      } catch (err) {
        if (isQuotaError(err)) {
          markFirestoreQuotaExceeded();
        }
      }
    });
  }

  async connectSavedAccountsStaggered(): Promise<void> {
    const accounts = localVault.getAll().filter((a) => Boolean(a.sessionString));
    if (accounts.length === 0) {
      console.log('[Accounts] Chưa có tài khoản nào đăng nhập. Hãy mở Web UI -> Tài khoản để login OTP.');
      return;
    }

    console.log(`[Accounts] Đang kết nối tuần tự ${accounts.length} tài khoản đã lưu session...`);
    for (let i = 0; i < accounts.length; i++) {
      const acc = accounts[i];
      await this.connectAccount(acc.id).catch((err) => {
        console.error(`[Accounts] Lỗi kết nối ${acc.nick}:`, (err as Error).message);
      });
      if (i < accounts.length - 1) {
        await delay(1500);
      }
    }
  }

  async connectAccount(accountId: string): Promise<TelegramClient> {
    const acc = localVault.getById(accountId);
    if (!acc) throw new Error(`Không tìm thấy tài khoản ${accountId}`);
    if (!acc.sessionString) {
      throw new Error(`Tài khoản ${acc.nick} chưa có session. Vui lòng đăng nhập OTP.`);
    }

    this.manualOffline.delete(accountId);
    await this.disconnectAccount(accountId, false);
    await this.pushPublicDoc(accountId, {
      status: 'connecting',
      lastError: null,
    });

    const client = this.createClient(acc);
    try {
      await client.connect();
      // Do NOT use client.checkAuthorization(): it returns false on ANY error, including network drops.
      let authorized = true;
      try {
        await client.invoke(new Api.updates.GetState());
      } catch (err) {
        const reason = String(
          (err as { errorMessage?: string }).errorMessage || (err as Error).message || ''
        );
        if (!/AUTH_KEY_(UNREGISTERED|INVALID|DUPLICATED)|SESSION_(REVOKED|EXPIRED|PASSWORD_NEEDED)|USER_DEACTIVATED/.test(reason)) {
          throw err; // Temporary problem: keep the saved session, watchdog will retry
        }
        authorized = false;
      }
      if (!authorized) {
        await client.disconnect().catch(() => undefined);
        localVault.updateSession(accountId, '');
        await this.pushPublicDoc(accountId, {
          status: 'offline',
          authState: 'unauthenticated',
          lastError: 'Session đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập OTP lại.',
        });
        throw new Error('Session hết hạn');
      }

      this.registerClientLifecycle(accountId, client);
      this.clients.set(accountId, client);

      const profile = await this.syncProfileFromClient(accountId, client, false);

      console.log(
        `[Accounts] ✅ Online: ${profile.nick} (@${profile.username || profile.telegramUserId || accountId})`
      );
      for (const hook of this.onConnectedHooks) {
        hook(accountId, client);
      }
      return client;
    } catch (err) {
      if (this.clients.get(accountId) === client) this.clients.delete(accountId);
      await client.disconnect().catch(() => undefined);
      await this.pushPublicDoc(accountId, {
        status: 'error',
        lastError: (err as Error).message,
      });
      throw err;
    }
  }

  async disconnectAccount(accountId: string, updateDoc = true): Promise<void> {
    const existing = this.clients.get(accountId);
    if (existing) {
      this.clients.delete(accountId);
      await existing.disconnect().catch(() => undefined);
    }
    if (updateDoc) {
      this.manualOffline.add(accountId); // User pressed "disconnect": watchdog must not reconnect it
      await this.pushPublicDoc(accountId, {
        status: 'offline',
      });
    }
  }

  async logoutAccount(accountId: string): Promise<void> {
    const existing = this.clients.get(accountId);
    if (existing) {
      try {
        await existing.invoke(new Api.auth.LogOut());
      } catch {
        // Ignore if already disconnected
      }
      this.clients.delete(accountId);
      await existing.disconnect().catch(() => undefined);
    }
    localVault.updateSession(accountId, '');
    await this.pushPublicDoc(accountId, {
      status: 'offline',
      authState: 'unauthenticated',
      telegramUserId: undefined,
      username: undefined,
      lastError: null,
    });
  }

  async startAuth(accountId: string): Promise<void> {
    const acc = localVault.getById(accountId);
    if (!acc) throw new Error(`Không tìm thấy tài khoản ${accountId}`);

    // Clean any previous auth attempt or active client
    await this.cancelAuth(accountId);
    await this.disconnectAccount(accountId, false);

    const client = this.createClient({ ...acc, sessionString: '' });
    const flow: PendingAuthFlow = {
      client,
      cancelled: false,
      timeoutHandle: setTimeout(() => {
        this.cancelAuth(accountId, 'Hết thời gian chờ nhập mã OTP (3 phút).').catch(() => undefined);
      }, 3 * 60 * 1000),
    };
    this.pendingAuth.set(accountId, flow);

    await this.pushPublicDoc(accountId, {
      status: 'connecting',
      authState: 'unauthenticated',
      lastError: null,
    });

    // Launch client.start() in background; it resolves when login succeeds or errors
    void (async () => {
      try {
        await client.start({
          phoneNumber: async () => acc.phone,
          phoneCode: async (_isCodeViaApp, info) => {
            if (flow.cancelled) throw new Error('AUTH_USER_CANCEL');
            const delivery = info?.type ? ` (${info.type})` : '';
            console.log(`[Auth] Đã gửi mã OTP cho ${acc.nick}${delivery}`);
            await this.pushPublicDoc(accountId, {
              status: 'connecting',
              authState: 'awaiting_code',
              lastError: null,
            });
            return await new Promise<string>((resolve, reject) => {
              flow.resolveCode = resolve;
              flow.rejectCode = reject;
            });
          },
          password: async (hint) => {
            if (flow.cancelled) throw new Error('AUTH_USER_CANCEL');
            console.log(`[Auth] Tài khoản ${acc.nick} yêu cầu mật khẩu 2FA (hint: ${hint || 'none'})`);
            await this.pushPublicDoc(accountId, {
              status: 'connecting',
              authState: 'awaiting_password',
              lastError: hint ? `Gợi ý 2FA: ${hint}` : null,
            });
            return await new Promise<string>((resolve, reject) => {
              flow.resolvePassword = resolve;
              flow.rejectPassword = reject;
            });
          },
          onError: async (err) => {
            console.warn(`[Auth] Lỗi trong quá trình login ${acc.nick}:`, err.message);
            await this.pushPublicDoc(accountId, {
              lastError: err.message,
            });
            // Stop auth loop on fatal / user cancel errors so UI shows clearly
            if (
              flow.cancelled ||
              err.message.includes('AUTH_USER_CANCEL') ||
              err.message.includes('PHONE_NUMBER_BANNED') ||
              err.message.includes('API_ID_INVALID') ||
              err.message.includes('FLOOD')
            ) {
              return true;
            }
            return false;
          },
        });

        clearTimeout(flow.timeoutHandle);
        this.pendingAuth.delete(accountId);

        const sessionStr = String(client.session.save() || '');
        localVault.updateSession(accountId, sessionStr);

        this.registerClientLifecycle(accountId, client);
        this.clients.set(accountId, client);

        const profile = await this.syncProfileFromClient(accountId, client, true);

        console.log(`[Auth] 🎉 Đăng nhập thành công: ${profile.nick}`);
        for (const hook of this.onConnectedHooks) {
          hook(accountId, client);
        }
      } catch (err) {
        clearTimeout(flow.timeoutHandle);
        this.pendingAuth.delete(accountId);
        await client.disconnect().catch(() => undefined);
        const message = (err as Error).message;
        if (!flow.cancelled) {
          await this.pushPublicDoc(accountId, {
            status: 'error',
            authState: 'unauthenticated',
            lastError: message,
          });
        }
      }
    })();
  }

  async submitAuthCode(accountId: string, code: string): Promise<void> {
    const flow = this.pendingAuth.get(accountId);
    if (!flow || !flow.resolveCode) {
      throw new Error('Không có phiên chờ nhập OTP cho tài khoản này. Hãy bấm Đăng nhập lại.');
    }
    const resolver = flow.resolveCode;
    flow.resolveCode = undefined;
    resolver(code.trim());
  }

  async submitAuthPassword(accountId: string, password: string): Promise<void> {
    const flow = this.pendingAuth.get(accountId);
    if (!flow || !flow.resolvePassword) {
      throw new Error('Không có phiên chờ nhập mật khẩu 2FA cho tài khoản này.');
    }
    const resolver = flow.resolvePassword;
    flow.resolvePassword = undefined;
    resolver(password);
  }

  async cancelAuth(accountId: string, reason?: string): Promise<void> {
    const flow = this.pendingAuth.get(accountId);
    if (!flow) return;
    flow.cancelled = true;
    clearTimeout(flow.timeoutHandle);
    this.pendingAuth.delete(accountId);
    flow.rejectCode?.(new Error('AUTH_USER_CANCEL'));
    flow.rejectPassword?.(new Error('AUTH_USER_CANCEL'));
    await flow.client.disconnect().catch(() => undefined);
    await this.pushPublicDoc(accountId, {
      status: 'offline',
      authState: localVault.getById(accountId)?.sessionString ? 'authenticated' : 'unauthenticated',
      lastError: reason || null,
    });
  }

  async updateProxy(accountId: string, proxy: ProxyConfig | undefined): Promise<void> {
    const updated = localVault.updateProxy(accountId, proxy);
    if (!updated) throw new Error('Không tìm thấy tài khoản');
    await this.pushPublicDoc(accountId);
    if (this.clients.has(accountId) && updated.sessionString) {
      await this.connectAccount(accountId);
    }
  }

  async addAccount(input: {
    nick: string;
    phone: string;
    apiId: number;
    apiHash: string;
    color?: string;
    deviceModel?: string;
    systemVersion?: string;
    appVersion?: string;
    langCode?: string;
    proxy?: ProxyConfig;
  }): Promise<VaultAccount> {
    const slug = input.nick
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28);
    const id = `acc-${slug || 'user'}-${Date.now().toString(36).slice(-4)}`;
    const now = Date.now();
    const acc = localVault.upsert({
      id,
      nick: input.nick.trim(),
      phone: input.phone.trim(),
      apiId: Number(input.apiId),
      apiHash: input.apiHash.trim(),
      sessionString: '',
      color: input.color || '#0ea5e9',
      deviceModel: input.deviceModel || 'Desktop Windows 11',
      systemVersion: input.systemVersion || 'Windows 11',
      appVersion: input.appVersion || '5.9.0 x64',
      langCode: input.langCode || 'vi',
      proxy: input.proxy,
      createdAt: now,
      updatedAt: now,
    });
    await this.pushPublicDoc(acc.id);
    return acc;
  }

  async deleteAccount(accountId: string): Promise<void> {
    await this.cancelAuth(accountId);
    await this.disconnectAccount(accountId, false);
    localVault.delete(accountId);
    dropAccount(accountId);
    this.runtime.delete(accountId);
    const db = getDb();
    await db.collection('accounts').doc(accountId).delete();
  }

  async checkSpamBot(accountId: string): Promise<string> {
    const client = this.requireOnlineClient(accountId);
    await client.sendMessage('SpamBot', { message: '/start' });
    await delay(2500);
    const msgs = await client.getMessages('SpamBot', { limit: 2 });
    const reply = msgs.find((m) => !m.out)?.message || 'Không nhận được phản hồi từ @SpamBot';
    await this.pushPublicDoc(accountId, { spamStatus: reply });
    return reply;
  }

  private async syncProfileFromClient(
    accountId: string,
    client: TelegramClient,
    refreshAvatar = false
  ): Promise<{
    nick: string;
    firstName: string;
    lastName: string;
    username: string;
    bio: string;
    telegramUserId?: string;
    isPremium: boolean;
    hasPhoto: boolean;
    avatarUpdatedAt?: number;
  }> {
    const acc = localVault.getById(accountId);
    const me = (await client.getMe()) as Api.User;
    const full = await client
      .invoke(new Api.users.GetFullUser({ id: new Api.InputUserSelf() }))
      .catch(() => null);

    const firstName = (me?.firstName || '').trim();
    const lastName = (me?.lastName || '').trim();
    const fullName = [firstName, lastName].filter(Boolean).join(' ').trim();
    const username = (me?.username || '').trim();
    const bio = (full?.fullUser?.about || '').trim();
    const hasPhoto = Boolean(me?.photo && !(me.photo instanceof Api.UserProfilePhotoEmpty));
    const isPremium = Boolean(me?.premium);
    const telegramUserId = me?.id?.toString();

    const realNick = fullName || (username ? `@${username}` : acc?.nick || accountId);
    localVault.updateNick(accountId, realNick);

    let avatarUpdatedAt: number | undefined;
    if (refreshAvatar) {
      invalidateAvatarCache(accountId, 'me');
      avatarUpdatedAt = Date.now();
    }

    await this.pushPublicDoc(accountId, {
      status: 'online',
      authState: 'authenticated',
      telegramUserId,
      username,
      firstName,
      lastName,
      bio,
      isPremium,
      hasPhoto,
      ...(avatarUpdatedAt ? { avatarUpdatedAt } : {}),
      lastError: null,
    });

    return {
      nick: realNick,
      firstName,
      lastName,
      username,
      bio,
      telegramUserId,
      isPremium,
      hasPhoto,
      avatarUpdatedAt,
    };
  }

  async syncProfile(accountId: string): Promise<Record<string, unknown>> {
    const client = this.requireOnlineClient(accountId);
    const profile = await this.syncProfileFromClient(accountId, client, true);
    return { ok: true, accountId, ...profile };
  }

  async syncAllProfiles(): Promise<{
    ok: true;
    synced: number;
    failed: number;
    profiles: Array<Record<string, unknown>>;
  }> {
    return this.syncAllProfilesInternal(true);
  }

  private manualOffline = new Set<string>();
  private watchdogTimer: NodeJS.Timeout | null = null;
  private watchdogBusy = false;

  /** Retries accounts that failed to connect (e.g. phone booted before Wi-Fi was ready). */
  startConnectionWatchdog(intervalMs = 2 * 60 * 1000): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => void this.runWatchdogOnce(), intervalMs);
  }

  stopConnectionWatchdog(): void {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.watchdogTimer = null;
  }

  async runWatchdogOnce(): Promise<void> {
    if (this.watchdogBusy) return;
    this.watchdogBusy = true;
    try {
      for (const acc of localVault.getAll()) {
        if (!acc.sessionString || this.clients.has(acc.id)) continue;
        if (this.manualOffline.has(acc.id) || this.pendingAuth.has(acc.id)) continue;
        console.log(`[Watchdog] Thử nối lại ${acc.nick}...`);
        await this.connectAccount(acc.id).catch((err) => {
          console.warn(`[Watchdog] ${acc.nick} chưa nối được:`, (err as Error).message);
        });
        await delay(1500);
      }
    } finally {
      this.watchdogBusy = false;
    }
  }

  private profileRefreshTimer: NodeJS.Timeout | null = null;

  startPeriodicProfileSync(intervalMs = 4 * 60 * 60 * 1000): void {
    if (this.profileRefreshTimer) return;
    this.profileRefreshTimer = setInterval(() => {
      void this.syncAllProfilesInternal(false).catch(() => undefined);
    }, intervalMs);
  }

  stopPeriodicProfileSync(): void {
    if (this.profileRefreshTimer) {
      clearInterval(this.profileRefreshTimer);
      this.profileRefreshTimer = null;
    }
  }

  private async syncAllProfilesInternal(refreshAvatar: boolean): Promise<{
    ok: true;
    synced: number;
    failed: number;
    profiles: Array<Record<string, unknown>>;
  }> {
    const accounts = localVault.getAll();
    let synced = 0;
    let failed = 0;
    const profiles: Array<Record<string, unknown>> = [];

    for (const acc of accounts) {
      const client = this.clients.get(acc.id);
      if (!client || !client.connected) continue;
      try {
        const p = await this.syncProfileFromClient(acc.id, client, refreshAvatar);
        profiles.push({ accountId: acc.id, ...p });
        synced++;
      } catch {
        failed++;
      }
      await delay(refreshAvatar ? 400 : 1200);
    }

    return { ok: true, synced, failed, profiles };
  }

  async updateProfile(
    accountId: string,
    input: {
      firstName?: string;
      lastName?: string;
      bio?: string;
      username?: string;
    }
  ): Promise<Record<string, unknown>> {
    const client = this.requireOnlineClient(accountId);
    const currentRuntime = this.getRuntime(accountId);

    const nextFirstName =
      typeof input.firstName === 'string'
        ? input.firstName.trim()
        : (currentRuntime.firstName || '').trim();
    const nextLastName =
      typeof input.lastName === 'string'
        ? input.lastName.trim()
        : (currentRuntime.lastName || '').trim();
    const nextBio =
      typeof input.bio === 'string' ? input.bio.trim() : (currentRuntime.bio || '').trim();

    if (!nextFirstName) {
      throw new Error('Tên (First Name) không được để trống.');
    }

    await client.invoke(
      new Api.account.UpdateProfile({
        firstName: nextFirstName,
        lastName: nextLastName,
        about: nextBio,
      })
    );

    if (typeof input.username === 'string') {
      const cleanUsername = input.username.trim().replace(/^@+/, '');
      const currentUsername = (currentRuntime.username || '').trim();
      if (cleanUsername !== currentUsername) {
        try {
          await client.invoke(
            new Api.account.UpdateUsername({
              username: cleanUsername,
            })
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.includes('USERNAME_NOT_MODIFIED')) {
            if (msg.includes('USERNAME_OCCUPIED')) {
              throw new Error(`Username @${cleanUsername} đã có người sử dụng.`);
            }
            if (msg.includes('USERNAME_INVALID')) {
              throw new Error(
                'Username không hợp lệ (chỉ gồm chữ cái a-z, số 0-9, dấu gạch dưới _, dài 5-32 ký tự).'
              );
            }
            throw err;
          }
        }
      }
    }

    const profile = await this.syncProfileFromClient(accountId, client, false);
    return { ok: true, accountId, ...profile };
  }

  async updateProfileAvatar(
    accountId: string,
    filename: string
  ): Promise<Record<string, unknown>> {
    const client = this.requireOnlineClient(accountId);
    const safeName = path.basename(String(filename || ''));
    const fullPath = path.join(env.uploadsDir, safeName);
    if (!safeName || !fs.existsSync(fullPath)) {
      throw new Error('Không tìm thấy file ảnh đại diện trên Worker. Hãy tải lên lại.');
    }

    const stat = fs.statSync(fullPath);
    const uploaded = await client.uploadFile({
      file: new CustomFile(safeName, stat.size, fullPath),
      workers: 1,
    });

    await client.invoke(
      new Api.photos.UploadProfilePhoto({
        file: uploaded,
      })
    );

    const profile = await this.syncProfileFromClient(accountId, client, true);
    return { ok: true, accountId, ...profile };
  }

  requireOnlineClient(accountId: string): TelegramClient {
    const client = this.clients.get(accountId);
    if (!client || !client.connected) {
      const nick = localVault.getById(accountId)?.nick || accountId;
      throw new Error(`Tài khoản "${nick}" hiện đang offline. Hãy kết nối trước.`);
    }
    return client;
  }

  async resolveInputPeer(client: TelegramClient, chatId: string): Promise<Api.TypeInputPeer> {
    const idVal = /^-?\d+$/.test(chatId) ? bigInt(chatId) : chatId;
    try {
      return await client.getInputEntity(idVal);
    } catch {
      // Populate entity cache from Main dialogs first, then Archived dialogs
      await client.getDialogs({ archived: false, limit: 250 });
      try {
        return await client.getInputEntity(idVal);
      } catch {
        await client.getDialogs({ archived: true, limit: 250 });
        return await client.getInputEntity(idVal);
      }
    }
  }

  async recordFloodWait(accountId: string, seconds: number): Promise<void> {
    const until = Date.now() + seconds * 1000;
    await this.pushPublicDoc(accountId, {
      status: 'flood_wait',
      floodWaitUntil: until,
      lastError: `Telegram FloodWait: chờ ${seconds} giây`,
    });
    setTimeout(() => {
      const st = this.runtime.get(accountId);
      if (st?.floodWaitUntil && Date.now() >= st.floodWaitUntil - 1000) {
        const isConn = Boolean(this.clients.get(accountId)?.connected);
        this.pushPublicDoc(accountId, {
          status: isConn ? 'online' : 'offline',
          floodWaitUntil: null,
          lastError: null,
        }).catch(() => undefined);
      }
    }, Math.min(seconds * 1000 + 2000, 2_000_000_000));
  }

  async shutdownAll(): Promise<void> {
    this.stopConnectionWatchdog();
    this.stopPeriodicProfileSync();
    for (const id of Array.from(this.pendingAuth.keys())) {
      await this.cancelAuth(id);
    }
    for (const [id, client] of this.clients.entries()) {
      await client.disconnect().catch(() => undefined);
      await this.pushPublicDoc(id, { status: 'offline' }).catch(() => undefined);
    }
    this.clients.clear();
  }

  private registerClientLifecycle(accountId: string, client: TelegramClient): void {
    client.onDisconnect(() => {
      if (this.clients.get(accountId) === client) {
        this.pushPublicDoc(accountId, { status: 'offline' }).catch(() => undefined);
      }
    });
    client.onReconnect(() => {
      if (this.clients.get(accountId) === client) {
        this.pushPublicDoc(accountId, { status: 'online', lastError: null }).catch(() => undefined);
      }
    });
  }
}

export const accountManager = new AccountManager();

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripUndefined<T extends object>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}
