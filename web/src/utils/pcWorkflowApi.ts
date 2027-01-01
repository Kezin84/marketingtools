import {
  normalizePcBrowserUrl,
  PcBrowserAuthError,
  PcBrowserOfflineError,
  type PcBrowserConnectionConfig,
} from '@/utils/pcBrowserApi';

export type PcWorkflowStepType =
  | 'wait'
  | 'loop'
  | 'notify'
  | 'open_url'
  | 'scroll'
  | 'click_text'
  | 'click_selector'
  | 'type_text'
  | 'view_photo'
  | 'scan_keywords'
  | 'surf_feed'
  | 'click'
  | 'wait_for'
  | 'select_option'
  | 'check_box'
  | 'tab'
  | 'go_back'
  | 'close_overlay'
  | 'press_key'
  | 'hotkey'
  | 'hold_click'
  | 'copy'
  | 'paste'
  | 'screenshot'
  | 'read_value'
  | 'read_list'
  | 'each_row'
  | 'write_row'
  | 'calc'
  | 'random_pick'
  | 'export_table'
  | 'if'
  | 'changed'
  | 'stop'
  | 'upload_file'
  | 'download_file';

/** Một chỗ trên trang mà người dùng đã chỉ vào */
export interface PcTarget {
  css: string[];
  text?: string;
  label: string;
  frame?: string;
}

export interface PcWorkflowStep {
  id: string;
  type: PcWorkflowStepType;
  label?: string;
  enabled: boolean;
  chance?: number;
  params: Record<string, unknown>;
  steps?: PcWorkflowStep[];
  /** Các bước của ngả không đúng */
  other?: PcWorkflowStep[];
}

export interface PcWorkflowDefinition {
  id: string;
  name: string;
  description: string;
  builtIn?: boolean;
  variables: Record<string, string>;
  steps: PcWorkflowStep[];
  createdAt: number;
  updatedAt: number;
}

export interface PcTelegramAlertConfig {
  enabled: boolean;
  hasToken: boolean;
  tokenPreview: string;
  chatId: string;
}

export interface PcKeywordHit {
  id: string;
  dedupeKey: string;
  foundAt: number;
  workflowId: string;
  workflowName: string;
  profileId: string;
  profileName: string;
  sourceUrl: string;
  postUrl: string;
  author: string;
  groupName: string;
  text: string;
  matchedKeywords: string[];
  telegramSent: boolean;
  telegramError?: string;
}

export interface PcWorkflowRun {
  runId: string;
  workflowId: string;
  workflowName: string;
  targetId: string;
  targetName: string;
  startedAt: number;
  elapsedSec: number;
  stepsDone: number;
  hitsFound: number;
  currentStep: string;
  currentStepId?: string;
  status: 'waiting' | 'running' | 'stopping';
  /** Đang làm dòng nào của bảng */
  row?: string;
  /** Chỉ có khi chạy từng bước */
  debug?: PcRunDebug;
}
export interface PcRunDebug {
  nextId: string;
  error: string;
  values: Array<{ name: string; text: string; img?: string }>;
  notes: Record<string, { ok: boolean; note: string }>;
}

/** Một việc đã làm trong lượt chạy */
export interface PcTraceEntry {
  stepId: string;
  title: string;
  row: string;
  at: number;
  ms: number;
  ok: boolean;
  note: string;
  img?: string;
}

/** Số lần một bước đã làm trong một lượt chạy */
export interface PcStepCount {
  n: number;
  seen?: number;
  hits?: number;
}

/** Một lượt chạy đã xong */
export interface PcRunRecord {
  runId: string;
  workflowId: string;
  workflowName: string;
  profileId: string;
  profileName: string;
  startedAt: number;
  endedAt: number;
  result: 'ok' | 'stopped' | 'login' | 'checkpoint' | 'verify' | 'error';
  error: string;
  stepsDone: number;
  hitsFound: number;
  counts: Record<string, PcStepCount>;
  traced?: boolean;
  rowNo?: number;
}

export interface PcWorkflowState {
  workflows: PcWorkflowDefinition[];
  alertConfig: PcTelegramAlertConfig;
  hits: PcKeywordHit[];
  activeRuns: PcWorkflowRun[];
  history?: PcRunRecord[];
}

export class PcWorkflowOutdatedError extends Error {
  constructor() {
    super(
      'Phần trình duyệt ảo trên máy tính đang chạy bản cũ. Hãy khởi động lại nó để dùng kịch bản.'
    );
    this.name = 'PcWorkflowOutdatedError';
  }
}

export async function req<T>(
  conn: PcBrowserConnectionConfig,
  path: string,
  opts: { method?: string; body?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const base = normalizePcBrowserUrl(conn.url);
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (conn.token) headers['X-PC-Token'] = conn.token.trim();

  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
    });
  } catch (err) {
    const name = (err as Error)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new PcBrowserOfflineError('Máy tính trả lời quá lâu.');
    }
    throw new PcBrowserOfflineError();
  }

  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    // ignore
  }
  if (res.status === 401) {
    throw new PcBrowserAuthError(typeof data.error === 'string' ? data.error : 'Sai mã kết nối máy tính.');
  }
  if (res.status === 404) throw new PcWorkflowOutdatedError();
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Máy tính báo lỗi (mã ${res.status})`);
  }
  return data as T;
}

export const pcWorkflowApi = {
  getState: (conn: PcBrowserConnectionConfig) =>
    req<PcWorkflowState>(conn, '/api/workflows/state', { timeoutMs: 8_000 }),

  create: (
    conn: PcBrowserConnectionConfig,
    input: {
      name: string;
      description?: string;
      variables?: Record<string, string>;
      steps: PcWorkflowStep[];
    }
  ) =>
    req<{ ok: boolean; workflow: PcWorkflowDefinition }>(conn, '/api/workflows', {
      method: 'POST',
      body: input,
    }),

  update: (
    conn: PcBrowserConnectionConfig,
    id: string,
    patch: Partial<{
      name: string;
      description: string;
      variables: Record<string, string>;
      steps: PcWorkflowStep[];
    }>
  ) =>
    req<{ ok: boolean; workflow: PcWorkflowDefinition }>(
      conn,
      `/api/workflows/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: patch }
    ),

  remove: (conn: PcBrowserConnectionConfig, id: string) =>
    req<{ ok: boolean }>(conn, `/api/workflows/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  clone: (conn: PcBrowserConnectionConfig, id: string, name?: string) =>
    req<{ ok: boolean; workflow: PcWorkflowDefinition }>(
      conn,
      `/api/workflows/${encodeURIComponent(id)}/clone`,
      { method: 'POST', body: name ? { name } : {} }
    ),

  restorePresets: (conn: PcBrowserConnectionConfig) =>
    req<{ ok: boolean; workflows: PcWorkflowDefinition[] }>(conn, '/api/workflows/restore-presets', {
      method: 'POST',
    }),

  run: (
    conn: PcBrowserConnectionConfig,
    id: string,
    targetIds: Array<string | number>,
    opts: { debug?: boolean; startRow?: number } = {}
  ) =>
    req<{ ok: boolean; started: number; skipped: string[]; runId?: string }>(
      conn,
      `/api/workflows/${encodeURIComponent(id)}/run`,
      { method: 'POST', body: { targetIds, ...opts } }
    ),

  stopRuns: (conn: PcBrowserConnectionConfig, runId?: string) =>
    req<{ ok: boolean; stopped: number }>(conn, '/api/workflows/runs/stop', {
      method: 'POST',
      body: runId ? { runId } : {},
    }),

  saveAlertConfig: (
    conn: PcBrowserConnectionConfig,
    patch: { enabled?: boolean; botToken?: string; chatId?: string }
  ) =>
    req<{ ok: boolean; alertConfig: PcTelegramAlertConfig }>(conn, '/api/workflows/alert-config', {
      method: 'PATCH',
      body: patch,
    }),

  testAlert: (conn: PcBrowserConnectionConfig, override?: { botToken?: string; chatId?: string }) =>
    req<{ ok: boolean }>(conn, '/api/workflows/alert-test', {
      method: 'POST',
      body: override || {},
      timeoutMs: 18_000,
    }),

  deleteHit: (conn: PcBrowserConnectionConfig, id: string) =>
    req<{ ok: boolean }>(conn, `/api/workflows/hits/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  clearHits: (conn: PcBrowserConnectionConfig, clearDedupe = false) =>
    req<{ ok: boolean }>(conn, '/api/workflows/hits/clear', {
      method: 'POST',
      body: { clearDedupe },
    }),
};
