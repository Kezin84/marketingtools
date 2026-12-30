import {
  normalizePcBrowserUrl,
  PcBrowserAuthError,
  PcBrowserOfflineError,
  type PcBrowserConnectionConfig,
} from '@/utils/pcBrowserApi';

export type PcWorkflowTarget = 'browser' | 'android';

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
  | 'android_launch_app'
  | 'android_swipe'
  | 'android_tap'
  | 'android_key'
  | 'android_text';

export interface PcWorkflowStep {
  id: string;
  type: PcWorkflowStepType;
  label?: string;
  enabled: boolean;
  chance?: number;
  params: Record<string, unknown>;
  steps?: PcWorkflowStep[];
}

export interface PcWorkflowDefinition {
  id: string;
  name: string;
  target: PcWorkflowTarget;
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
  target: PcWorkflowTarget;
  targetId: string;
  targetName: string;
  startedAt: number;
  elapsedSec: number;
  stepsDone: number;
  hitsFound: number;
  currentStep: string;
  status: 'running' | 'stopping';
}

export interface PcWorkflowState {
  workflows: PcWorkflowDefinition[];
  alertConfig: PcTelegramAlertConfig;
  hits: PcKeywordHit[];
  activeRuns: PcWorkflowRun[];
}

export interface StepCatalogItem {
  type: PcWorkflowStepType;
  label: string;
  target: 'browser' | 'android' | 'both';
  hint: string;
  defaultParams: () => Record<string, unknown>;
}

export const STEP_CATALOG: StepCatalogItem[] = [
  {
    type: 'scan_keywords',
    label: 'Quét & Bắt từ khóa bài viết',
    target: 'browser',
    hint: 'Đọc bài viết trên Facebook, lọc từ khóa cần có & loại trừ, lưu bảng Bài khớp và báo Telegram.',
    defaultParams: () => ({
      includeKeywords: '{{keywords}}',
      excludeKeywords: '{{exclude_keywords}}',
      ignoreSponsored: true,
      autoExpandSeeMore: true,
      notifyTelegram: true,
      minTextLength: 15,
    }),
  },
  {
    type: 'open_url',
    label: 'Mở trang URL',
    target: 'browser',
    hint: 'Mở 1 hoặc nhiều link (mỗi link 1 dòng hoặc dùng biến {{group_urls}}).',
    defaultParams: () => ({ urls: 'https://www.facebook.com/', pickMode: 'first' }),
  },
  {
    type: 'scroll',
    label: 'Cuộn trang tự nhiên',
    target: 'browser',
    hint: 'Lăn chuột mượt như người thật đọc bảng tin.',
    defaultParams: () => ({ minFlicks: 2, maxFlicks: 4, allowScrollBack: true }),
  },
  {
    type: 'click_text',
    label: 'Bấm nút theo chữ',
    target: 'browser',
    hint: 'Tìm nút đang hiển thị khớp chữ (VD: Xem thêm, See more, Thích).',
    defaultParams: () => ({ texts: 'Xem thêm, See more', scope: 'article' }),
  },
  {
    type: 'view_photo',
    label: 'Mở ảnh xem rồi đóng',
    target: 'browser',
    hint: 'Bấm xem 1 ảnh bài viết vài giây rồi đóng gọn không F5.',
    defaultParams: () => ({ minSec: 3, maxSec: 6 }),
  },
  {
    type: 'click_selector',
    label: 'Bấm theo CSS Selector',
    target: 'browser',
    hint: 'Dành cho thao tác nâng cao trên trang web cụ thể.',
    defaultParams: () => ({ selector: '' }),
  },
  {
    type: 'type_text',
    label: 'Gõ chữ vào ô nhập',
    target: 'browser',
    hint: 'Gõ từng ký tự có độ trễ tự nhiên vào ô CSS selector.',
    defaultParams: () => ({ selector: '', text: '', pressEnter: false }),
  },
  {
    type: 'android_launch_app',
    label: 'Mở ứng dụng Android',
    target: 'android',
    hint: 'Mở Facebook, TikTok, Zalo, Instagram, Threads, Shopee hoặc tên package.',
    defaultParams: () => ({ app: 'tiktok' }),
  },
  {
    type: 'android_swipe',
    label: 'Vuốt màn hình Android',
    target: 'android',
    hint: 'Vuốt lên/xuống/trái/phải với độ lệch & tốc độ ngẫu nhiên.',
    defaultParams: () => ({ direction: 'up' }),
  },
  {
    type: 'android_tap',
    label: 'Chạm tọa độ màn hình (%)',
    target: 'android',
    hint: 'Chạm theo tỉ lệ % rộng/cao để chạy đúng trên mọi độ phân giải.',
    defaultParams: () => ({ xPercent: 50, yPercent: 50 }),
  },
  {
    type: 'android_key',
    label: 'Bấm phím Android',
    target: 'android',
    hint: 'Quay lại (Back), Màn hình chính (Home), Đa nhiệm, Enter.',
    defaultParams: () => ({ key: 'back' }),
  },
  {
    type: 'android_text',
    label: 'Gõ chữ trên Android',
    target: 'android',
    hint: 'Gõ chữ không dấu hoặc số vào ô đang chọn trên Android.',
    defaultParams: () => ({ text: '' }),
  },
  {
    type: 'wait',
    label: 'Nghỉ ngẫu nhiên (giây)',
    target: 'both',
    hint: 'Dừng đọc bài hoặc xem video một khoảng ngẫu nhiên.',
    defaultParams: () => ({ minSec: 4, maxSec: 10 }),
  },
  {
    type: 'loop',
    label: 'Vòng lặp (chứa bước con)',
    target: 'both',
    hint: 'Lặp các bước bên trong trong X–Y phút hoặc N lần.',
    defaultParams: () => ({ mode: 'duration', minMinutes: 3, maxMinutes: 5, minTimes: 5, maxTimes: 8 }),
  },
  {
    type: 'notify',
    label: 'Gửi thông báo Telegram',
    target: 'both',
    hint: 'Gửi tin nhắn tùy chỉnh về Telegram (dùng được {{profile}}, {{url}}, {{hits}}).',
    defaultParams: () => ({ message: 'Hoàn tất kịch bản trên {{profile}} (bắt được {{hits}} bài).' }),
  },
];

export function stepMetaOf(type: PcWorkflowStepType): StepCatalogItem {
  return STEP_CATALOG.find((x) => x.type === type) || STEP_CATALOG[0]!;
}

export function createBlankStep(type: PcWorkflowStepType): PcWorkflowStep {
  const meta = stepMetaOf(type);
  return {
    id: `st_${Math.random().toString(36).slice(2, 9)}`,
    type,
    label: meta.label,
    enabled: true,
    chance: 100,
    params: meta.defaultParams(),
    ...(type === 'loop' ? { steps: [] } : {}),
  };
}

export class PcWorkflowOutdatedError extends Error {
  constructor() {
    super(
      'Trạm PC trên máy tính đang chạy bản cũ chưa có Bộ tạo kịch bản & Bắt từ khóa. Hãy khởi động lại Trạm PC (bat-trinh-duyet-ao.bat) để bật.'
    );
    this.name = 'PcWorkflowOutdatedError';
  }
}

async function req<T>(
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
      throw new PcBrowserOfflineError('Trạm PC phản hồi quá lâu.');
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
    throw new PcBrowserAuthError(typeof data.error === 'string' ? data.error : 'Sai mã kết nối Trạm PC.');
  }
  if (res.status === 404) throw new PcWorkflowOutdatedError();
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Lỗi Trạm PC (mã ${res.status})`);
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
      target: PcWorkflowTarget;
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
      target: PcWorkflowTarget;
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

  run: (conn: PcBrowserConnectionConfig, id: string, targetIds: Array<string | number>) =>
    req<{ ok: boolean; started: number; skipped: string[] }>(
      conn,
      `/api/workflows/${encodeURIComponent(id)}/run`,
      { method: 'POST', body: { targetIds } }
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
