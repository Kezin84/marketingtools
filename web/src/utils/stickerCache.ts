/**
 * Nhãn dán, icon động, GIF và danh sách các bộ đã tải được giữ ngay trên trình duyệt này,
 * không đưa lên Firebase. Có giới hạn dung lượng, cái lâu không dùng tự bị bỏ.
 * Trình duyệt không cho lưu thì mọi hàm coi như chưa có gì, phần nhãn dán vẫn chạy như thường.
 */

const DB_NAME = 'super-sonai-stickers';
const FILES = 'files';
/** Cỡ và lần dùng cuối của từng tệp, để dọn mà không phải đọc cả tệp */
const USES = 'uses';
const LISTS = 'lists';

const DAY_MS = 24 * 60 * 60_000;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const MAX_FILES = 6000;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
/** Lâu vậy không dùng tới thì bỏ */
const UNUSED_MS = 60 * DAY_MS;
/** Dọn thì dọn dư ra một ít, khỏi phải dọn liên tục */
const KEEP_AFTER_PRUNE = 0.8;
const PRUNE_DELAY_MS = 5_000;
const OPEN_TIMEOUT_MS = 2_000;
const RETRY_OPEN_MS = 60_000;

interface SavedFile {
  type: string;
  data: ArrayBuffer;
  savedAt: number;
}
interface Use {
  size: number;
  usedAt: number;
}
interface SavedList {
  at: number;
  json: string;
}

let opening: Promise<IDBDatabase | null> | null = null;

function connect(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let late = false;
    const timer = window.setTimeout(() => {
      late = true;
      resolve(null);
    }, OPEN_TIMEOUT_MS);
    const done = (db: IDBDatabase | null): void => {
      window.clearTimeout(timer);
      if (late) db?.close();
      else resolve(db);
    };
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        for (const name of [FILES, USES, LISTS]) req.result.createObjectStore(name);
      };
      req.onsuccess = () => {
        const db = req.result;
        const forget = (): void => {
          opening = null;
        };
        db.onclose = forget;
        db.onversionchange = () => {
          db.close();
          forget();
        };
        done(db);
      };
      req.onerror = () => done(null);
    } catch {
      done(null);
    }
  });
}

function open(): Promise<IDBDatabase | null> {
  opening ||= connect().then((db) => {
    if (!db) window.setTimeout(() => (opening = null), RETRY_OPEN_MS);
    return db;
  });
  return opening;
}

/** Chạy một lượt đọc ghi, hỏng thì trả về null chứ không báo lỗi */
async function run<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction, give: (value: T) => void) => void
): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    let result: T | null = null;
    try {
      const tx = db.transaction(stores, mode);
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => {
        if (tx.error?.name === 'QuotaExceededError') pruneSoon(0.5);
        resolve(null);
      };
      work(tx, (value) => (result = value));
    } catch {
      opening = null;
      resolve(null);
    }
  });
}

/* ---------- Tệp ---------- */

const isMedia = (type: string): boolean => /^(image|video)\/|tgsticker/.test(type);

export async function readSavedFile(key: string, maxAgeMs = Infinity): Promise<Blob | null> {
  const found = await run<{ file?: SavedFile; use?: Use }>(
    [FILES, USES],
    'readonly',
    (tx, give) => {
      const out: { file?: SavedFile; use?: Use } = {};
      give(out);
      const file = tx.objectStore(FILES).get(key) as IDBRequest<SavedFile | undefined>;
      file.onsuccess = () => (out.file = file.result);
      const use = tx.objectStore(USES).get(key) as IDBRequest<Use | undefined>;
      use.onsuccess = () => (out.use = use.result);
    }
  );
  if (!found?.file || Date.now() - found.file.savedAt > maxAgeMs) return null;
  const { file, use } = found;
  // Ghi lại lần dùng cuối, mỗi ngày một lần là đủ để biết cái nào nên giữ
  if (!use || Date.now() - use.usedAt > DAY_MS) {
    void run([USES], 'readwrite', (tx) => {
      tx.objectStore(USES).put({ size: file.data.byteLength, usedAt: Date.now() }, key);
    });
  }
  return new Blob([file.data], { type: file.type });
}

export async function saveFile(key: string, blob: Blob): Promise<void> {
  if (!blob.size || blob.size > MAX_FILE_BYTES || !isMedia(blob.type)) return;
  const data = await blob.arrayBuffer();
  const now = Date.now();
  await run([FILES, USES], 'readwrite', (tx) => {
    tx.objectStore(FILES).put({ type: blob.type, data, savedAt: now } satisfies SavedFile, key);
    tx.objectStore(USES).put({ size: data.byteLength, usedAt: now } satisfies Use, key);
  });
  pruneSoon();
}

/* ---------- Danh sách ---------- */

export async function readSavedList<T>(key: string): Promise<{ at: number; value: T } | null> {
  const saved = await run<SavedList>([LISTS], 'readonly', (tx, give) => {
    const req = tx.objectStore(LISTS).get(key) as IDBRequest<SavedList | undefined>;
    req.onsuccess = () => req.result && give(req.result);
  });
  try {
    return saved && { at: saved.at, value: JSON.parse(saved.json) as T };
  } catch {
    return null;
  }
}

/** at là lúc hỏi được từ điện thoại, sửa tại chỗ thì giữ nguyên lúc cũ */
export async function saveList(key: string, value: unknown, at = Date.now()): Promise<void> {
  const json = JSON.stringify(value);
  await run([LISTS], 'readwrite', (tx) => {
    tx.objectStore(LISTS).put({ at, json } satisfies SavedList, key);
  });
}

/* ---------- Dọn ---------- */

let pruneTimer = 0;
let pruneShare = 1;
function pruneSoon(share = 1): void {
  pruneShare = Math.min(pruneShare, share);
  window.clearTimeout(pruneTimer);
  pruneTimer = window.setTimeout(() => {
    const now = pruneShare;
    pruneShare = 1;
    void prune(now);
  }, PRUNE_DELAY_MS);
}

/** share < 1 khi máy đã hết chỗ: giữ lại ngần đó phần của những gì đang có */
async function prune(share: number): Promise<void> {
  await run([FILES, USES, LISTS], 'readwrite', (tx) => {
    const uses = tx.objectStore(USES);
    const keysReq = uses.getAllKeys();
    const usesReq = uses.getAll() as IDBRequest<Use[]>;
    usesReq.onsuccess = () => {
      const all = usesReq.result
        .map((use, i) => ({ ...use, key: keysReq.result[i] }))
        .sort((a, b) => b.usedAt - a.usedAt);
      const total = all.reduce((sum, f) => sum + f.size, 0);
      const full = share < 1 || total > MAX_TOTAL_BYTES || all.length > MAX_FILES;
      const maxBytes = full ? Math.min(MAX_TOTAL_BYTES * KEEP_AFTER_PRUNE, total * share) : total;
      const maxFiles = full ? MAX_FILES * KEEP_AFTER_PRUNE : all.length;
      const oldest = Date.now() - UNUSED_MS;
      let kept = 0;
      let bytes = 0;
      for (const f of all) {
        if (f.usedAt >= oldest && kept < maxFiles && bytes + f.size <= maxBytes) {
          kept++;
          bytes += f.size;
          continue;
        }
        uses.delete(f.key);
        tx.objectStore(FILES).delete(f.key);
      }
    };
    const lists = tx.objectStore(LISTS).openCursor();
    lists.onsuccess = () => {
      const cursor = lists.result;
      if (!cursor) return;
      if ((cursor.value as SavedList).at < Date.now() - UNUSED_MS) cursor.delete();
      cursor.continue();
    };
  });
}

/** Đăng xuất thì không để lại gì trên máy */
export async function clearStickerCache(): Promise<void> {
  await run([FILES, USES, LISTS], 'readwrite', (tx) => {
    for (const name of [FILES, USES, LISTS]) tx.objectStore(name).clear();
  });
}
