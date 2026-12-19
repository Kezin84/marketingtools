import { addDoc, collection, doc, onSnapshot } from 'firebase/firestore';
import { db, getAuthIdToken, getWorkerBaseUrl } from '@/config/firebase';

export async function dispatchWorkerCommand<T = Record<string, unknown>>(
  type: string,
  payload: Record<string, unknown> = {},
  accountId?: string,
  timeoutMs = 60_000
): Promise<T> {
  // 1. Primary path: Direct authenticated HTTP to local/Tunnel Worker
  //    (0 Firestore reads/writes, instant latency, keeps working even if Firestore daily quota is exceeded!)
  const direct = await tryDirectHttpCommand<T>(type, payload, accountId, timeoutMs);
  if (direct.handled) {
    if (direct.error) {
      throw direct.error;
    }
    return direct.result as T;
  }

  // 2. Fallback path: Firestore commands queue (used when Worker HTTP URL/Tunnel is unreachable from browser)
  const ref = await addDoc(collection(db, 'commands'), {
    type,
    accountId: accountId || (payload.accountId as string) || null,
    payload,
    status: 'pending',
    result: null,
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      unsub();
      reject(
        new Error(
          'Hết thời gian chờ Worker phản hồi. Hãy kiểm tra Worker đang chạy và cấu hình Worker URL (hoặc kiểm tra hạn mức Firebase Firestore).'
        )
      );
    }, timeoutMs);

    const unsub = onSnapshot(
      doc(db, 'commands', ref.id),
      (snap) => {
        const data = snap.data();
        if (!data) return;
        if (data.status === 'done') {
          clearTimeout(timer);
          unsub();
          resolve((data.result || { ok: true }) as T);
        } else if (data.status === 'error') {
          clearTimeout(timer);
          unsub();
          reject(new Error(data.error || 'Worker trả về lỗi không xác định'));
        }
      },
      (err) => {
        clearTimeout(timer);
        unsub();
        reject(err);
      }
    );
  });
}

async function tryDirectHttpCommand<T>(
  type: string,
  payload: Record<string, unknown>,
  accountId: string | undefined,
  timeoutMs: number
): Promise<{ handled: boolean; result?: T; error?: Error }> {
  const baseUrl = getWorkerBaseUrl();
  if (!baseUrl) return { handled: false };

  let token = '';
  try {
    token = await getAuthIdToken();
  } catch {
    return { handled: false };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/api/commands`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        type,
        accountId: accountId || (payload.accountId as string) || undefined,
        payload,
      }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);

    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; result?: T; error?: string }
      | null;

    if (!data) {
      return { handled: false };
    }
    if (res.ok && data.ok) {
      return { handled: true, result: (data.result || ({ ok: true } as unknown)) as T };
    }
    return {
      handled: true,
      error: new Error(data.error || `Worker trả về lỗi (HTTP ${res.status})`),
    };
  } catch (err) {
    window.clearTimeout(timer);
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        handled: true,
        error: new Error('Hết thời gian chờ Worker xử lý lệnh trên Telegram.'),
      };
    }
    // Network / CORS unreachable -> fall back to Firestore queue
    return { handled: false };
  }
}
