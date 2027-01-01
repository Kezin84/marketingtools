import {
  normalizePcBrowserUrl,
  PcBrowserOfflineError,
  type PcBrowserConnectionConfig,
} from '@/utils/pcBrowserApi';
import { req, type PcTarget, type PcTraceEntry, type PcWorkflowStep } from '@/utils/pcWorkflowApi';

/** Bảng dữ liệu, ô mật khẩu, tệp, chỉ trên trang và chạy từng bước, tất cả nằm trên máy tính. */

export interface FlowTableInfo {
  id: string;
  name: string;
  cols: string[];
  count: number;
  updatedAt: number;
}
export interface FlowRow {
  id: string;
  c: Record<string, string>;
  run?: { at: number; ok: boolean; note: string };
}
export interface FlowTable extends Omit<FlowTableInfo, 'count'> {
  rows: FlowRow[];
}
export interface FlowSecret {
  name: string;
  site: string;
  updatedAt: number;
}
export interface FlowUpload {
  name: string;
  size: number;
  at: number;
}
export interface FlowState {
  tables: FlowTableInfo[];
  secrets: FlowSecret[];
  uploads: FlowUpload[];
  samples: string[];
}
export interface PickBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PickView {
  id: string;
  image: string;
  url: string;
  title: string;
  w: number;
  h: number;
  tabs: number;
}
export interface PickSpot {
  target: PcTarget;
  box: PickBox;
  text: string;
  number: string;
  link: string;
  image: string;
  kind: 'button' | 'field' | 'check' | 'select' | 'file' | 'password' | 'image' | 'text';
}
export interface PickResult {
  exact: PickSpot;
  act: PickSpot;
  similar: { target: PcTarget; count: number; boxes: PickBox[]; samples: string[] } | null;
}

type Conn = PcBrowserConnectionConfig;
const enc = encodeURIComponent;
const post = <T>(conn: Conn, path: string, body: unknown, timeoutMs?: number): Promise<T> =>
  req<T>(conn, `/api/flow/${path}`, { method: 'POST', body, timeoutMs });

async function raw(
  conn: Conn,
  path: string,
  init: RequestInit & { ms?: number } = {}
): Promise<Response> {
  const { ms = 30_000, ...rest } = init;
  try {
    return await fetch(`${normalizePcBrowserUrl(conn.url)}/api/flow/${path}`, {
      ...rest,
      headers: { 'X-PC-Token': conn.token.trim() },
      signal: AbortSignal.timeout(ms),
    });
  } catch {
    throw new PcBrowserOfflineError();
  }
}

export const pcFlowApi = {
  state: (c: Conn) => req<FlowState>(c, '/api/flow/state'),

  table: (c: Conn, id: string) => req<{ table: FlowTable }>(c, `/api/flow/tables/${enc(id)}`),
  createTable: (c: Conn, name: string, cols: string[]) =>
    post<{ table: FlowTable }>(c, 'tables', { name, cols }),
  patchTable: (
    c: Conn,
    id: string,
    patch: { name?: string; cols?: string[]; rename?: { from: string; to: string } }
  ) =>
    req<{ table: FlowTable }>(c, `/api/flow/tables/${enc(id)}`, { method: 'PATCH', body: patch }),
  removeTable: (c: Conn, id: string) =>
    req<object>(c, `/api/flow/tables/${enc(id)}`, { method: 'DELETE' }),
  addRows: (c: Conn, id: string, rows: Array<Record<string, string>>) =>
    post<{ rows: FlowRow[] }>(c, `tables/${enc(id)}/rows`, { rows }),
  patchRow: (c: Conn, id: string, rowId: string, cells: Record<string, string>) =>
    req<{ row: FlowRow | null }>(c, `/api/flow/tables/${enc(id)}/rows/${enc(rowId)}`, {
      method: 'PATCH',
      body: { cells },
    }),
  removeRows: (c: Conn, id: string, ids: string[]) =>
    post<object>(c, `tables/${enc(id)}/remove-rows`, { ids }),
  resetRows: (c: Conn, id: string) => post<object>(c, `tables/${enc(id)}/reset`, {}),
  async excel(c: Conn, id: string): Promise<Blob> {
    const res = await raw(c, `tables/${enc(id)}/xlsx`);
    if (!res.ok) throw new Error('Máy tính chưa xuất được bảng này');
    return res.blob();
  },

  /** Ảnh cần kèm mã kết nối nên phải tải về rồi mới gắn vào trang được */
  async image(c: Conn, path: string): Promise<string> {
    const res = await raw(c, path);
    return res.ok ? URL.createObjectURL(await res.blob()) : '';
  },

  saveSecret: (c: Conn, body: { name: string; value: string; site: string }) =>
    post<{ secrets: FlowSecret[] }>(c, 'secrets', body),
  removeSecret: (c: Conn, name: string) =>
    req<{ secrets: FlowSecret[] }>(c, `/api/flow/secrets/${enc(name)}`, { method: 'DELETE' }),

  async upload(c: Conn, file: File): Promise<{ name: string; uploads: FlowUpload[] }> {
    const res = await raw(c, `uploads?name=${enc(file.name)}`, {
      method: 'POST',
      body: file,
      ms: 30 * 60_000,
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      name: string;
      uploads: FlowUpload[];
    };
    if (!res.ok) throw new Error(data.error || 'Máy tính không nhận được tệp');
    return data;
  },
  removeUpload: (c: Conn, name: string) =>
    req<{ uploads: FlowUpload[] }>(c, `/api/flow/uploads/${enc(name)}`, { method: 'DELETE' }),

  sample: (c: Conn, kind: string) => req<{ image: string }>(c, `/api/flow/samples/${enc(kind)}`),
  saveSample: (c: Conn, kind: string, image: string) =>
    post<{ samples: string[] }>(c, `samples/${enc(kind)}`, { image }),
  removeSample: (c: Conn, kind: string) =>
    req<{ samples: string[] }>(c, `/api/flow/samples/${enc(kind)}`, { method: 'DELETE' }),

  pickStart: (c: Conn, body: { profileId?: string; url?: string; runId?: string }) =>
    post<{ view: PickView }>(c, 'pick', body, 90_000),
  pickAt: (c: Conn, id: string, x: number, y: number) =>
    post<{ spot: PickResult | null }>(c, `pick/${enc(id)}/at`, { x, y }),
  pickDo: (c: Conn, id: string, act: { do: string } & Record<string, unknown>) =>
    post<{ view: PickView }>(c, `pick/${enc(id)}/do`, act, 60_000),
  pickFind: (c: Conn, id: string, target: PcTarget | null, texts: string[]) =>
    post<{ box: PickBox | null; view: PickView }>(c, `pick/${enc(id)}/find`, { target, texts }),
  pickEnd: (c: Conn, id: string) => post<object>(c, `pick/${enc(id)}/end`, {}),

  control: (
    c: Conn,
    runId: string,
    action: 'next' | 'all' | 'redo' | 'skip' | '',
    step?: PcWorkflowStep
  ) => post<object>(c, `runs/${enc(runId)}/control`, { action, step }),
  trace: (c: Conn, runId: string) =>
    req<{ trace: PcTraceEntry[] }>(c, `/api/flow/runs/${enc(runId)}`),
};
