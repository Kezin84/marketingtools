/** Đọc dữ liệu nằm sẵn trong trang threads.com: ai đang đăng nhập, mã phiên, câu lệnh và mã số của lệnh. */

export type Json = Record<string, unknown>;

export const obj = (v: unknown): Json =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const text = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
export const num = (v: unknown): number => Number(v) || 0;

function* jsonScripts(html: string): Generator<unknown> {
  for (const m of html.matchAll(
    /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g
  )) {
    try {
      yield JSON.parse(m[1]);
    } catch {
      // Đoạn không phải JSON thì bỏ qua
    }
  }
}

/** Đi qua mọi mảng và đối tượng trong dữ liệu */
function walk(root: unknown, visit: (v: Json | unknown[]) => void): void {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const v = stack.pop();
    if (!v || typeof v !== 'object') continue;
    visit(v as Json | unknown[]);
    for (const child of Array.isArray(v) ? v : Object.values(v)) {
      if (child && typeof child === 'object') stack.push(child);
    }
  }
}

export interface Preloaded {
  id: string;
  variables: Json;
}

export interface ThreadsPage {
  /** null = trang không có dữ liệu như mong đợi */
  shared: { viewer: Json | null; deviceId: string } | null;
  mqttDevice: string;
  actor: string;
  dtsg: string;
  lsd: string;
  csrf: string;
  bloks: string;
  site: Json;
  /** Các câu hỏi trang tự hỏi lúc mở, theo tên */
  queries: Map<string, Preloaded>;
  /** Tệp mã của trang, tệp có khả năng chứa lệnh tin nhắn đứng trước */
  scripts: string[];
}

const DEFINES = new Set([
  'BarcelonaSharedData',
  'MqttWebDeviceID',
  'RelayAPIConfigDefaults',
  'DTSGInitialData',
  'DTSGInitData',
  'LSD',
  'InstagramSecurityConfig',
  'WebBloksVersioningID',
  'SiteData',
]);

export function readPage(html: string): ThreadsPage {
  const defs: Record<string, Json> = {};
  const queries = new Map<string, Preloaded>();
  const files = new Map<string, string>();
  const parts: string[][] = [];
  for (const root of jsonScripts(html)) {
    walk(root, (v) => {
      if (Array.isArray(v)) {
        if (typeof v[0] === 'string' && DEFINES.has(v[0]) && v[2] && typeof v[2] === 'object') {
          defs[v[0]] = { ...defs[v[0]], ...obj(v[2]) };
        }
        return;
      }
      if (typeof v.queryName === 'string' && v.variables && text(v.queryID)) {
        queries.set(v.queryName, { id: text(v.queryID), variables: obj(v.variables) });
      }
      for (const [key, child] of Object.entries(v)) {
        const c = obj(child);
        if (c.type === 'js' && typeof c.src === 'string') files.set(key, c.src);
        else if (/Messag|Inbox|Direct/.test(key) && Array.isArray(c.r)) parts.push(c.r.map(text));
      }
    });
  }
  const tags = [
    ...html.matchAll(/<(?:script|link)[^>]*?(?:src|href)="(https:[^"]+\.js[^"]*)"/g),
  ].map((m) => m[1].replace(/&amp;/g, '&'));
  const wanted = parts.flat().flatMap((hash) => files.get(hash) || []);
  const shared = defs.BarcelonaSharedData;
  const viewer = shared && shared.viewer ? obj(shared.viewer) : null;
  return {
    shared: shared ? { viewer, deviceId: text(shared.device_id) } : null,
    mqttDevice: text(defs.MqttWebDeviceID?.clientID),
    actor: text(defs.RelayAPIConfigDefaults?.actorID),
    dtsg: text(defs.DTSGInitialData?.token) || text(defs.DTSGInitData?.token),
    lsd: text(defs.LSD?.token),
    csrf: text(defs.InstagramSecurityConfig?.csrf_token),
    bloks: text(defs.WebBloksVersioningID?.versioningID),
    site: defs.SiteData || {},
    queries,
    scripts: [...new Set([...tags, ...wanted, ...files.values()])].filter((u) =>
      /^https:\/\/static\.(cdninstagram\.com|xx\.fbcdn\.net)\//.test(u)
    ),
  };
}

export interface PagePerson {
  /** Mã trong tin nhắn, rỗng = người này không nhắn tin được */
  id: string;
  name: string;
  username: string;
  picture: string;
}

/** Tìm một người trong trang cá nhân của họ */
export function readPerson(html: string, username: string): PagePerson | null {
  const want = username.toLowerCase();
  let best: PagePerson | null = null;
  for (const root of jsonScripts(html)) {
    walk(root, (v) => {
      if (Array.isArray(v) || text(v.username).toLowerCase() !== want) return;
      const id = text(v.interop_messaging_user_fbid);
      if (best?.id && !id) return;
      best = {
        id: id || best?.id || '',
        name: text(v.full_name) || best?.name || '',
        username: text(v.username),
        picture: text(v.profile_pic_url) || best?.picture || '',
      };
    });
  }
  return best;
}

export interface Operation {
  id: string;
  /** Tên các cài đặt mà lệnh bắt buộc phải có */
  flags: string[];
}

/** Tìm mã số của các lệnh trong một tệp mã của trang */
export function readOperations(code: string, names: string[]): Record<string, Operation> {
  const found: Record<string, Operation> = {};
  for (const name of names) {
    const at = code.indexOf(`__d("${name}_threadsRelayOperation"`);
    if (at < 0) continue;
    const id = /^[^"]*"[^"]+"[^"]*"(\d{8,30})"/.exec(code.slice(at, at + 400))?.[1];
    if (!id) continue;
    const body = code.indexOf(`__d("${name}.threads.graphql"`);
    const end = body < 0 ? -1 : code.indexOf('\n__d(', body + 4);
    const module = body < 0 ? '' : code.slice(body, end < 0 ? undefined : end);
    found[name] = {
      id,
      flags: [
        ...new Set(
          [...module.matchAll(/__relay_internal__pv__(\w+?)relayprovider/g)].map((m) => m[1])
        ),
      ],
    };
  }
  return found;
}
