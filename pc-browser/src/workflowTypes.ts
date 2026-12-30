export type WorkflowTarget = 'browser' | 'android';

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
  // Giả lập Android (LDPlayer / ADB)
  | 'android_launch_app'
  | 'android_swipe'
  | 'android_tap'
  | 'android_key'
  | 'android_text';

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
  target: WorkflowTarget;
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
  target: WorkflowTarget;
  targetId: string;
  targetName: string;
  startedAt: number;
  elapsedSec: number;
  stepsDone: number;
  hitsFound: number;
  currentStep: string;
  status: 'running' | 'stopping';
}

export interface WorkflowStateResponse {
  workflows: WorkflowDefinition[];
  alertConfig: TelegramAlertConfigView;
  hits: KeywordHitRecord[];
  activeRuns: WorkflowRunView[];
}
