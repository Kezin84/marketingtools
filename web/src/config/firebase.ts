import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth,
  type Auth,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import { getMessaging, isSupported, type Messaging } from 'firebase/messaging';
import type {
  GroupMemberItem,
  MediaAttachment,
  OutboxReadStatusItem,
  TelegramEntityProfile,
} from '@/types';
import { directBroken, viaDirect } from '@/utils/direct';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyDU-w0IT2C5ucG28EQGVWJffjlsm23agpo',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'marketingtool-9b258.firebaseapp.com',
  databaseURL:
    import.meta.env.VITE_FIREBASE_DATABASE_URL ||
    'https://marketingtool-9b258-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'marketingtool-9b258',
  storageBucket:
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'marketingtool-9b258.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '685301782628',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:685301782628:web:e11ea3f6e7b2c63ccee771',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'G-JP19QMBJ5V',
};

export const firebaseApp = initializeApp(firebaseConfig);

function createPersistentAuth(): Auth {
  try {
    return initializeAuth(firebaseApp, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(firebaseApp);
  }
}

export const auth = createPersistentAuth();

function createCachedFirestore(): Firestore {
  try {
    return initializeFirestore(firebaseApp, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
  } catch {
    return getFirestore(firebaseApp);
  }
}

export const db = createCachedFirestore();

let messagingPromise: Promise<Messaging | null> | null = null;
export function getFirebaseMessaging(): Promise<Messaging | null> {
  if (!messagingPromise) {
    messagingPromise = isSupported()
      .then((ok) => (ok ? getMessaging(firebaseApp) : null))
      .catch(() => null);
  }
  return messagingPromise;
}

const WORKER_URL_KEY = 'telehub_worker_url';

export function getWorkerBaseUrl(): string {
  const custom = localStorage.getItem(WORKER_URL_KEY)?.trim();
  const base = custom || import.meta.env.VITE_WORKER_URL || 'http://localhost:3847';
  // Trang HTTPS bị trình duyệt chặn gọi http:// -> đi qua chính tên miền này (edge/index.js chuyển tiếp /api/*)
  if (window.location.protocol === 'https:' && !base.startsWith('https://')) {
    return window.location.origin;
  }
  return base.replace(/\/+$/, '');
}

export function setWorkerBaseUrl(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!cleaned) {
    localStorage.removeItem(WORKER_URL_KEY);
  } else {
    localStorage.setItem(WORKER_URL_KEY, cleaned);
  }
}

export async function getAuthIdToken(forceRefresh = false): Promise<string> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw new Error('Chưa đăng nhập');
  return user.getIdToken(forceRefresh);
}

/**
 * Authenticated fetch wrapper for Worker API:
 * automatically refreshes an expired 1-hour Firebase ID Token on HTTP 401 and retries once silently.
 */
export async function fetchWithAuth(
  input: string,
  init: RequestInit = {}
): Promise<Response> {
  let token = await getAuthIdToken(false);
  const buildHeaders = (t: string) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${t}`);
    return headers;
  };
  const url = await viaDirect(input);
  let res = await fetch(url, { ...init, headers: buildHeaders(token) }).catch((err) => {
    if (url !== input) directBroken();
    throw err;
  });
  if (res.status === 401 && auth.currentUser) {
    token = await getAuthIdToken(true);
    res = await fetch(url, { ...init, headers: buildHeaders(token) });
  }
  return res;
}

export async function uploadMediaFiles(files: File[]): Promise<MediaAttachment[]> {
  const form = new FormData();
  for (const f of files.slice(0, 10)) {
    form.append('files', f);
  }

  const res = await fetchWithAuth(`${getWorkerBaseUrl()}/api/media/upload`, {
    method: 'POST',
    body: form,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Upload thất bại (HTTP ${res.status})`);
  }
  return (data.attachments || []) as MediaAttachment[];
}

export function buildUploadedMediaUrl(filename: string, idToken: string): string {
  return `${getWorkerBaseUrl()}/api/media/uploads/${encodeURIComponent(filename)}?token=${encodeURIComponent(idToken)}`;
}

export function buildTelegramMediaUrl(
  accountId: string,
  chatId: string,
  msgId: number,
  idToken: string,
  cacheVersion?: number | null
): string {
  const v = cacheVersion ? `&v=${encodeURIComponent(String(cacheVersion))}` : '';
  return `${getWorkerBaseUrl()}/api/media/telegram/${encodeURIComponent(accountId)}/${encodeURIComponent(chatId)}/${msgId}?token=${encodeURIComponent(idToken)}${v}`;
}

export function buildStoryMediaUrl(
  accountId: string,
  storyId: number,
  idToken: string
): string {
  return `${getWorkerBaseUrl()}/api/media/story/${encodeURIComponent(accountId)}/${storyId}?token=${encodeURIComponent(idToken)}`;
}

export function buildTelegramAvatarUrl(
  accountId: string,
  entityId: string,
  idToken: string,
  cacheVersion?: number | null
): string {
  const v = cacheVersion ? `&v=${encodeURIComponent(String(cacheVersion))}` : '';
  return `${getWorkerBaseUrl()}/api/media/avatar/${encodeURIComponent(accountId)}/${encodeURIComponent(entityId)}?token=${encodeURIComponent(idToken)}${v}`;
}

export async function fetchGroupMembers(
  accountId: string,
  chatId: string,
  query = ''
): Promise<GroupMemberItem[]> {
  const qs = query ? `?q=${encodeURIComponent(query)}` : '';
  const res = await fetchWithAuth(
    `${getWorkerBaseUrl()}/api/telegram/participants/${encodeURIComponent(accountId)}/${encodeURIComponent(chatId)}${qs}`
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return [];
  }
  return (data.members || []) as GroupMemberItem[];
}

export async function fetchTelegramEntityProfile(
  accountId: string,
  target: string,
  forceRefresh = false
): Promise<TelegramEntityProfile> {
  const qs = forceRefresh ? '?refresh=1' : '';
  const res = await fetchWithAuth(
    `${getWorkerBaseUrl()}/api/telegram/entity/${encodeURIComponent(accountId)}/${encodeURIComponent(target)}${qs}`
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok || !data.profile) {
    throw new Error(data.error || `Không tải được hồ sơ cho "${target}"`);
  }
  return data.profile as TelegramEntityProfile;
}

export async function fetchChatReadReceipts(
  accountId: string,
  chatId: string,
  msgId?: number | null,
  forceRefresh = false
): Promise<OutboxReadStatusItem | null> {
  try {
    const params = new URLSearchParams();
    if (msgId) params.set('msgId', String(msgId));
    if (forceRefresh) params.set('refresh', '1');
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await fetchWithAuth(
      `${getWorkerBaseUrl()}/api/telegram/read-receipts/${encodeURIComponent(accountId)}/${encodeURIComponent(chatId)}${qs}`
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return null;
    return {
      readOutboxMaxId: Number(data.readOutboxMaxId || 0),
      lastMessageId: data.lastMessageId ?? null,
      lastMessageOut: data.lastMessageOut ?? null,
      isRead: Boolean(data.isRead),
      readers: Array.isArray(data.readers) ? data.readers : [],
      checkedMsgId: data.checkedMsgId ?? null,
    };
  } catch {
    return null;
  }
}

export async function fetchBatchOutboxReadStatus(
  items: Array<{
    accountId: string;
    chatId: string;
    lastMessageId?: number | null;
    chatType?: string;
  }>
): Promise<Record<string, OutboxReadStatusItem>> {
  if (items.length === 0) return {};
  try {
    const res = await fetchWithAuth(`${getWorkerBaseUrl()}/api/telegram/outbox-status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ items }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return {};
    return (data.statuses || {}) as Record<string, OutboxReadStatusItem>;
  } catch {
    return {};
  }
}
