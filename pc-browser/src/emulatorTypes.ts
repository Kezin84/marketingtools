import type { ProxyConfig, ProxyType } from './types.js';

export type EmulatorTargetApp =
  | 'facebook'
  | 'facebook_lite'
  | 'tiktok'
  | 'instagram'
  | 'threads'
  | 'zalo'
  | 'shopee'
  | 'current';

export interface EmulatorDeviceSpec {
  manufacturer: string;
  model: string;
  imei: string;
  phoneNumber: string;
  resolutionWidth: number;
  resolutionHeight: number;
  dpi: number;
  cpu: number;
  memoryMb: number;
}

export interface EmulatorPhonePreset {
  id: string;
  label: string;
  manufacturer: string;
  model: string;
  tac: string;
  width: number;
  height: number;
  dpi: number;
}

export interface EmulatorAppPreset {
  id: EmulatorTargetApp;
  label: string;
  packages: string[];
  defaultPauseMinSec: number;
  defaultPauseMaxSec: number;
}

export interface EmulatorInstanceMeta {
  index: number;
  group: string;
  note: string;
  enabled: boolean;
  targetApp: EmulatorTargetApp;
  /** Chọn proxy từ Kho Proxy dùng chung */
  proxyId?: string;
  /** Hoặc cấu hình proxy riêng cho máy ảo này */
  proxy?: ProxyConfig;
  /** Ghi nhớ cấu hình phần cứng/thiết bị đã đặt cho máy ảo */
  device?: EmulatorDeviceSpec;
  lastSurfedAt: number;
  lastError: string;
  totalSessions: number;
  todaySessions: number;
  todayKey: string;
  updatedAt: number;
}

export interface EmulatorSettings {
  /** Thư mục cài LDPlayer (rỗng = tự động dò) */
  ldplayerDir: string;
  /** Đường dẫn adb.exe (rỗng = ưu tiên của LDPlayer hoặc PATH hệ thống) */
  adbPath: string;
  /** Số máy ảo Android chạy lướt song song (mặc định 2 cho máy 16GB RAM) */
  concurrency: number;
  /** Thời gian lướt tối thiểu mỗi lượt (phút) */
  minMinutes: number;
  /** Thời gian lướt tối đa mỗi lượt (phút) */
  maxMinutes: number;
  /** Nhịp nghỉ đọc/xem tối thiểu giữa các lần vuốt (giây) */
  swipePauseMinSec: number;
  /** Nhịp nghỉ đọc/xem tối đa giữa các lần vuốt (giây) */
  swipePauseMaxSec: number;
  /** Tự mở máy ảo khi bắt đầu lướt nếu máy đang tắt */
  autoBootOnRun: boolean;
  /** Tự tắt máy ảo sau khi lướt xong để giải phóng RAM */
  autoQuitAfterRun: boolean;
  /** Thỉnh thoảng chạm nhẹ/thả tim (mặc định TẮT cho an toàn) */
  tapInteractionEnabled: boolean;
  /** Tối đa số lần tương tác mỗi phiên */
  maxInteractionsPerSession: number;
  /** Tự động chạy theo khung giờ trong ngày */
  autoScheduleEnabled: boolean;
  scheduleStartHour: number;
  scheduleEndHour: number;
  repeatEveryHours: number;
}

export interface EmulatorLiveSession {
  index: number;
  mode: 'surf' | 'booting';
  app: EmulatorTargetApp;
  startedAt: number;
  targetSec: number;
  elapsedSec: number;
  swipeCount: number;
  interactionsDone: number;
  currentAction: string;
}

export type EmulatorStatus =
  | 'stopped'
  | 'booting'
  | 'running'
  | 'queued'
  | 'surfing'
  | 'error';

export interface EmulatorInstanceView {
  index: number;
  name: string;
  group: string;
  note: string;
  enabled: boolean;
  targetApp: EmulatorTargetApp;
  status: EmulatorStatus;
  running: boolean;
  inAndroid: boolean;
  pid: number;
  width: number;
  height: number;
  dpi: number;
  adbSerial: string;
  proxyId: string;
  proxyName: string;
  proxyEnabled: boolean;
  proxySummary: string;
  proxyType: ProxyType | '';
  proxyHost: string;
  proxyPort: number;
  proxyUsername: string;
  proxyHasAuth: boolean;
  proxyBridgeActive: boolean;
  device: EmulatorDeviceSpec;
  lastSurfedAt: number;
  lastError: string;
  totalSessions: number;
  todaySessions: number;
  live: EmulatorLiveSession | null;
}

export interface ExternalAdbDevice {
  serial: string;
  state: string;
  model: string;
  product: string;
}

export interface EmulatorStateResponse {
  installed: boolean;
  ldplayerDir: string;
  ldconsolePath: string;
  adbPath: string;
  adbAvailable: boolean;
  recommendedConcurrency: number;
  settings: EmulatorSettings;
  presets: {
    phones: EmulatorPhonePreset[];
    apps: EmulatorAppPreset[];
    resolutions: Array<{ label: string; width: number; height: number; dpi: number }>;
    cpuOptions: number[];
    memoryOptions: number[];
    groups: string[];
  };
  runner: {
    activeCount: number;
    queuedIndices: number[];
    paused: boolean;
  };
  instances: EmulatorInstanceView[];
  externalDevices: ExternalAdbDevice[];
}
