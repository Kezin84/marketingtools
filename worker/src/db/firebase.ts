import fs from 'node:fs';
import admin from 'firebase-admin';
import { env } from '../config/env';
import type { NotificationSettings } from '../types';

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
  notifyWatchlistGroups: true,
  notifyArchivedGroups: false,
  keywords: [],
  alertBotEnabled: Boolean(env.alertBotToken && env.alertBotChatId),
  alertBotToken: env.alertBotToken,
  alertBotChatId: env.alertBotChatId,
};

export function getNotificationSettings(): NotificationSettings {
  return cachedNotifSettings;
}

export function watchNotificationSettings(): () => void {
  const db = getDb();
  return db
    .collection('settings')
    .doc('notifications')
    .onSnapshot(
      (snap) => {
        if (!snap.exists) return;
        const data = snap.data() || {};
        cachedNotifSettings = {
          notifyDm: data.notifyDm ?? true,
          muteArchive: data.muteArchive ?? true,
          notifyArchivedDm: data.notifyArchivedDm ?? false,
          notifyGroupReply: data.notifyGroupReply ?? true,
          notifyGroupMention: data.notifyGroupMention ?? true,
          notifyWatchlistGroups: data.notifyWatchlistGroups ?? true,
          notifyArchivedGroups: data.notifyArchivedGroups ?? false,
          keywords: Array.isArray(data.keywords)
            ? data.keywords.map((k: unknown) => String(k).trim().toLowerCase()).filter(Boolean)
            : [],
          alertBotEnabled: Boolean(data.alertBotEnabled ?? (env.alertBotToken && env.alertBotChatId)),
          alertBotToken: String(data.alertBotToken || env.alertBotToken || '').trim(),
          alertBotChatId: String(data.alertBotChatId || env.alertBotChatId || '').trim(),
        };
      },
      (err) => {
        console.warn('[Settings] Failed to watch notifications doc:', err.message);
      }
    );
}

export async function dispatchPushNotification(params: {
  title: string;
  body: string;
  conversationId: string;
  accountId: string;
  accountNick: string;
}): Promise<void> {
  const db = getDb();

  // 1. Send FCM Web Push to all registered browser tokens
  try {
    const tokensSnap = await db.collection('fcm_tokens').get();
    const tokens = tokensSnap.docs
      .map((d) => ({ id: d.id, token: String(d.data().token || '') }))
      .filter((t) => t.token.length > 10);

    if (tokens.length > 0) {
      const response = await getMessaging().sendEachForMulticast({
        tokens: tokens.map((t) => t.token),
        notification: {
          title: params.title,
          body: params.body,
        },
        data: {
          title: params.title,
          body: params.body,
          conversationId: params.conversationId,
          accountId: params.accountId,
          accountNick: params.accountNick,
        },
      });

      // Clean up expired/invalid tokens automatically
      response.responses.forEach((res, idx) => {
        if (!res.success) {
          const code = res.error?.code || '';
          if (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token'
          ) {
            db.collection('fcm_tokens').doc(tokens[idx].id).delete().catch(() => undefined);
          }
        }
      });
    }
  } catch (err) {
    console.warn('[FCM] Push skipped/failed:', (err as Error).message);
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
