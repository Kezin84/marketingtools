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
  | 'surf_feed';

export interface WorkflowStep {
  id: string;
  type: WorkflowStepType;
  label?: string;
  enabled: boolean;
  /** Xác suất thực hiện bước này (1-100%, mặc định 100%) để hành vi tự nhiên hơn */
  chance?: number;
  params: Record<string, unknown>;
  /** Các bước con khi type === 'loop' */
  steps?: WorkflowStep[];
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
}

/** Số lần mỗi bước đã làm trong một lượt chạy */
export interface StepCount {
  n: number;
  /** Riêng bước tìm bài: đã xem bao nhiêu bài, khớp bao nhiêu bài */
  seen?: number;
  hits?: number;
}

export type RunResult = 'ok' | 'stopped' | 'login' | 'checkpoint' | 'error';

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
}

export interface WorkflowStateResponse {
  workflows: WorkflowDefinition[];
  alertConfig: TelegramAlertConfigView;
  hits: KeywordHitRecord[];
  activeRuns: WorkflowRunView[];
  history: WorkflowRunRecord[];
}
