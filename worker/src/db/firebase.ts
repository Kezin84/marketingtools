import fs from 'node:fs';
import path from 'node:path';
import admin from 'firebase-admin';
import { env } from '../config/env';
import type { NotificationSettings } from '../types';
import {
  createDefaultNotificationDisplaySettings,
  normalizeNotificationDisplaySettings,
} from '../utils/notificationFormat';

let initialized = false;

export function hasServiceAccountFile(): boolean {
  return fs.existsSync(env.firebaseServiceAccountPath);
}

export function initFirebaseAdmin(): admin.app.App {
  if (initialized) {
    return admin.app();
  }

  if (!hasServiceAccountFile()) {
    throw new Error(
      [
        `Missing Firebase Admin service account JSON at: ${env.firebaseServiceAccountPath}`,
        'Steps to fix:',
        '1. Open Firebase Console -> Project Settings -> Service accounts',
        '2. Click "Generate new private key"',
        `3. Save the downloaded JSON file to: ${env.firebaseServiceAccountPath}`,
      ].join('\n')
    );
  }

  const serviceAccount = JSON.parse(
    fs.readFileSync(env.firebaseServiceAccountPath, 'utf8')
  ) as admin.ServiceAccount;

  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    projectId: env.firebaseProjectId,
  });

  initialized = true;
  return admin.app();
}

export function getDb(): admin.firestore.Firestore {
  initFirebaseAdmin();
  return admin.firestore();
}

export function getAuth(): admin.auth.Auth {
  initFirebaseAdmin();
  return admin.auth();
}

export function getMessaging(): admin.messaging.Messaging {
  initFirebaseAdmin();
  return admin.messaging();
}

let cachedNotifSettings: NotificationSettings = {
  notifyDm: true,
  muteArchive: true,
  notifyArchivedDm: false,
  notifyGroupReply: true,
  notifyGroupMention: true,
  notifyMainGroups: true,
  notifyWatchlistGroups: true,
  notifyArchivedGroups: false,
  keywords: [],
  alertBotEnabled: Boolean(env.alertBotToken && env.alertBotChatId),
  alertBotToken: env.alertBotToken,
  alertBotChatId: env.alertBotChatId,
  displayFormat: createDefaultNotificationDisplaySettings(),
};

let cachedFcmTokens: Array<{ id: string; token: string }> = [];
let firestoreQuotaExceededUntil = 0;

export function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('Quota exceeded') ||
    code === '8' ||
    code === 'resource-exhausted'
  );
}

export function markFirestoreQuotaExceeded(cooldownMs = 120_000): void {
  const wasActive = Date.now() < firestoreQuotaExceededUntil;
  firestoreQuotaExceededUntil = Math.max(firestoreQuotaExceededUntil, Date.now() + cooldownMs);
  if (!wasActive) {
    console.warn(
      '[Firestore] ⚠️ Đã chạm hạn mức miễn phí ngày (RESOURCE_EXHAUSTED). Tạm giảm ghi Firestore trong 2 phút và giữ Worker hoạt động bình thường.'
    );
  }
}

export function clearFirestoreQuotaExceeded(): void {
  firestoreQuotaExceededUntil = 0;
}

export function isFirestoreQuotaExceeded(): boolean {
  return Date.now() < firestoreQuotaExceededUntil;
}

export const watchTiming = { first: 5_000, max: 5 * 60_000 };

/**
 * Theo dõi Firestore suốt đời worker. Mất mạng đủ lâu thì Firestore báo lỗi rồi đóng hẳn đường theo dõi,
 * nên phải tự mở lại, nếu không worker dùng mãi dữ liệu cũ tới khi khởi động lại.
 */
export function keepWatching(
  label: string,
  open: (onError: (err: Error) => void) => () => void
): () => void {
  let stopped = false;
  let wait = watchTiming.first;
  let timer: NodeJS.Timeout | null = null;
  let close: () => void = () => undefined;

  const start = (): void => {
    timer = null;
    const openedAt = Date.now();
    close = open((err) => {
      if (stopped || timer) return;
      if (isQuotaError(err)) markFirestoreQuotaExceeded();
      // Đường vừa đứt đã chạy ổn một lúc thì coi như sự cố mới, chờ ngắn lại
      if (Date.now() - openedAt > watchTiming.max) wait = watchTiming.first;
      console.warn(`${label} Mất theo dõi Firestore, mở lại sau ${wait / 1000} giây:`, err.message);
      timer = setTimeout(start, wait);
      wait = Math.min(wait * 2, watchTiming.max);
    });
  };
  start();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    close();
  };
}

const fcmTokensFile = path.join(env.dataDir, 'fcm-tokens.json');

export function watchFcmTokens(): () => void {
  const db = getDb();
  // Warm start from disk so push still works when Firestore quota is exhausted at boot
  try {
    const saved = JSON.parse(fs.readFileSync(fcmTokensFile, 'utf8'));
    if (Array.isArray(saved)) cachedFcmTokens = saved;
  } catch {
    // No cache yet
  }
  let lastLoggedCount = -1;
  return keepWatching('[FCM]', (onError) =>
    db.collection('fcm_tokens').onSnapshot((snap) => {
      clearFirestoreQuotaExceeded();
      cachedFcmTokens = snap.docs
        .map((d) => ({ id: d.id, token: String(d.data().token || '') }))
        .filter((t) => t.token.length > 10);
      try {
        fs.writeFileSync(fcmTokensFile, JSON.stringify(cachedFcmTokens), { mode: 0o600 });
      } catch {
        // Ignore transient disk write errors
      }
      if (cachedFcmTokens.length !== lastLoggedCount) {
        lastLoggedCount = cachedFcmTokens.length;
        console.log(`[FCM] Đang theo dõi ${cachedFcmTokens.length} thiết bị nhận Web Push nền.`);
      }
    }, onError)
  );
}

export function getNotificationSettings(): NotificationSettings {
  return cachedNotifSettings;
}

export function watchNotificationSettings(): () => void {
  const db = getDb();
  return keepWatching('[Settings]', (onError) =>
    db
      .collection('settings')
      .doc('notifications')
      .onSnapshot((snap) => {
        if (!snap.exists) return;
        const data = snap.data() || {};
        cachedNotifSettings = {
          notifyDm: data.notifyDm ?? true,
          muteArchive: data.muteArchive ?? true,
          notifyArchivedDm: data.notifyArchivedDm ?? false,
          notifyGroupReply: data.notifyGroupReply ?? true,
          notifyGroupMention: data.notifyGroupMention ?? true,
          notifyMainGroups: data.notifyMainGroups ?? true,
          notifyWatchlistGroups: data.notifyWatchlistGroups ?? true,
          notifyArchivedGroups: data.notifyArchivedGroups ?? false,
          keywords: Array.isArray(data.keywords)
            ? data.keywords.map((k: unknown) => String(k).trim().toLowerCase()).filter(Boolean)
            : [],
          alertBotEnabled: Boolean(
            data.alertBotEnabled ?? (env.alertBotToken && env.alertBotChatId)
          ),
          alertBotToken: String(data.alertBotToken || env.alertBotToken || '').trim(),
          alertBotChatId: String(data.alertBotChatId || env.alertBotChatId || '').trim(),
          displayFormat: normalizeNotificationDisplaySettings(data.displayFormat),
        };
      }, onError)
  );
}

let lastNoTokenWarnAt = 0;

export async function dispatchPushNotification(params: {
  title: string;
  body: string;
  fcmTitle?: string;
  fcmBody?: string;
  fcmEnabled?: boolean;
  fcmTag?: string;
  conversationId: string;
  accountId: string;
  accountNick: string;
  /** Trang mở ra khi bấm thông báo, bỏ trống = hội thoại Telegram */
  url?: string;
  /** Logo nền tảng, ảnh khách, nút bấm. Trang web tự vẽ, xem firebase-messaging-sw.js */
  look?: Partial<
    Record<'platform' | 'head' | 'nick' | 'ticket' | 'face' | 'photo' | 'call', string>
  >;
  /** Quá bao nhiêu giây chưa tới được điện thoại thì bỏ, mặc định một ngày */
  ttl?: number;
}): Promise<void> {
  const db = getDb();

  // 1. Send FCM Web Push using RAM-cached tokens (0 Firestore reads per incoming message!)
  if (params.fcmEnabled !== false) {
    try {
      const tokens = cachedFcmTokens;

      if (tokens.length === 0) {
        if (Date.now() - lastNoTokenWarnAt > 5 * 60_000) {
          lastNoTokenWarnAt = Date.now();
          console.warn(
            '[FCM] Chưa có thiết bị nào đăng ký trong collection fcm_tokens — bỏ qua Web Push nền.'
          );
        }
      } else {
        // Send a high-priority data-only Web Push message (no relative fcmOptions.link, which FCM HTTP v1 rejects,
        // and no top-level notification block, so firebase-messaging-sw.js renders a single notification with click deep-link).
        const response = await getMessaging().sendEachForMulticast({
          tokens: tokens.map((t) => t.token),
          data: {
            title: params.fcmTitle ?? params.title,
            body: params.fcmBody ?? params.body,
            tag: params.fcmTag || params.conversationId || 'telehub-msg',
            conversationId: params.conversationId,
            accountId: params.accountId,
            accountNick: params.accountNick,
            ...(params.url ? { url: params.url } : {}),
            ...params.look,
            sentAt: String(Date.now()),
          },
          webpush: {
            headers: {
              Urgency: 'high',
              TTL: String(params.ttl ?? 86_400),
            },
          },
        });

        // Clean up expired/invalid tokens automatically and log any delivery failure
        response.responses.forEach((res, idx) => {
          if (!res.success) {
            const code = res.error?.code || 'unknown';
            const msg = res.error?.message || '';
            console.warn(
              `[FCM] Gửi Push thất bại tới token ${tokens[idx].id.slice(0, 12)}...: ${code} — ${msg}`
            );
            if (
              code === 'messaging/registration-token-not-registered' ||
              code === 'messaging/invalid-registration-token' ||
              code === 'messaging/mismatched-credential'
            ) {
              db.collection('fcm_tokens').doc(tokens[idx].id).delete().catch(() => undefined);
            }
          }
        });
      }
    } catch (err) {
      if (isQuotaError(err)) {
        markFirestoreQuotaExceeded();
      } else {
        console.warn('[FCM] Push skipped/failed:', (err as Error).message);
      }
    }
  }

  // 2. Optional personal Telegram Bot alert forwarding
  const settings = getNotificationSettings();
  if (settings.alertBotEnabled && settings.alertBotToken && settings.alertBotChatId) {
    try {
      const text = `🔔 <b>${escapeBotHtml(params.title)}</b>\n${escapeBotHtml(params.body)}`;
      await fetch(`https://api.telegram.org/bot${settings.alertBotToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: settings.alertBotChatId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
      });
    } catch (err) {
      console.warn('[AlertBot] Failed to send personal alert:', (err as Error).message);
    }
  }
}

function escapeBotHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
