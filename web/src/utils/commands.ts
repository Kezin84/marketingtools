import { addDoc, collection, doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/config/firebase';

export async function dispatchWorkerCommand<T = Record<string, unknown>>(
  type: string,
  payload: Record<string, unknown> = {},
  accountId?: string,
  timeoutMs = 60_000
): Promise<T> {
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
          'Hết thời gian chờ Worker phản hồi. Hãy kiểm tra xem Node.js Worker có đang chạy không.'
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
