export type WorkflowStepType =
  // Dùng chung
  | 'wait'
  | 'loop'
  | 'notify'
  // Trình duyệt ảo (Camoufox / Playwright)
  | 'open_url'
  | 'scroll'
  | 'click_text'
  | 'click_selector'
  | 'type_text'
  | 'view_photo'
  | 'scan_keywords'
  /** Lướt bảng tin Facebook cả một lượt: cuộn, đọc, xem ảnh, thả Like */
  | 'surf_feed'
  // Các việc làm được trên mọi trang web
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

/** Các bước chứa bước con */
export const BOX_TYPES = new Set<WorkflowStepType>(['loop', 'each_row', 'if', 'changed']);
/** Các bước có hai ngả */
export const FORK_TYPES = new Set<WorkflowStepType>(['if', 'changed']);

/** Một chỗ trên trang mà người dùng đã chỉ vào */
export interface PageTarget {
  /** Nhiều cách tìm cùng một chỗ, cách chắc chắn đứng trước */
  css: string[];
  /** Chữ trên nút, để tìm lại khi trang đổi khung */
  text?: string;
  /** Tên dễ đọc để hiện trong kịch bản */
  label: string;
  /** Chỗ này nằm trong khung lồng nào */
  frame?: string;
}

export interface WorkflowStep {
  id: string;
  type: WorkflowStepType;
  label?: string;
  enabled: boolean;
  /** Xác suất thực hiện bước này (1-100%, mặc định 100%) để hành vi tự nhiên hơn */
  chance?: number;
  params: Record<string, unknown>;
  /** Các bước con của vòng lặp, từng dòng, hoặc ngả đúng */
  steps?: WorkflowStep[];
  /** Các bước của ngả không đúng */
  other?: WorkflowStep[];
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  builtIn?: boolean;
  /** Biến dùng chung trong kịch bản, thay thế dạng {{ten_bien}} */
  variables: Record<string, string>;
  steps: WorkflowStep[];
  createdAt: number;
  updatedAt: number;
}

export interface TelegramAlertConfig {
  enabled: boolean;
  botToken: string;
  chatId: string;
}

/** Bản an toàn gửi ra Web UI — ẩn phần lớn Bot Token */
export interface TelegramAlertConfigView {
  enabled: boolean;
  hasToken: boolean;
  tokenPreview: string;
  chatId: string;
}

export interface KeywordHitRecord {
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

export interface WorkflowRunView {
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
  currentStepId: string;
  status: 'waiting' | 'running' | 'stopping';
  /** Đang làm dòng nào của bảng */
  row: string;
  /** Chỉ có khi chạy từng bước */
  debug?: RunDebugView;
}

/** Một thứ kịch bản đang nhớ */
export interface RunValueView {
  name: string;
  text: string;
  /** Tên tệp ảnh trong lượt chạy */
  img?: string;
}

export interface RunDebugView {
  /** Bước sắp làm, trống là đang làm dở hoặc đã hết */
  nextId: string;
  /** Bước vừa hỏng, chờ sửa hoặc bỏ qua */
  error: string;
  values: RunValueView[];
  /** Kết quả mới nhất của từng bước */
  notes: Record<string, { ok: boolean; note: string }>;
}

/** Một việc đã làm trong lượt chạy */
export interface TraceEntry {
  stepId: string;
  title: string;
  row: string;
  at: number;
  ms: number;
  ok: boolean;
  note: string;
  img?: string;
}

/** Số lần mỗi bước đã làm trong một lượt chạy */
export interface StepCount {
  n: number;
  /** Riêng bước tìm bài: đã xem bao nhiêu bài, khớp bao nhiêu bài */
  seen?: number;
  hits?: number;
}

export type RunResult = 'ok' | 'stopped' | 'login' | 'checkpoint' | 'verify' | 'error';

/** Một lượt chạy đã xong, để xem lại */
export interface WorkflowRunRecord {
  runId: string;
  workflowId: string;
  workflowName: string;
  profileId: string;
  profileName: string;
  startedAt: number;
  endedAt: number;
  result: RunResult;
  error: string;
  stepsDone: number;
  hitsFound: number;
  counts: Record<string, StepCount>;
  /** Có nhật ký từng bước để xem lại */
  traced?: boolean;
  /** Dòng đang làm lúc ngưng, để chạy tiếp từ đó */
  rowNo?: number;
}

export interface WorkflowStateResponse {
  workflows: WorkflowDefinition[];
  alertConfig: TelegramAlertConfigView;
  hits: KeywordHitRecord[];
  activeRuns: WorkflowRunView[];
  history: WorkflowRunRecord[];
}
