export type ProxyType = 'http' | 'https' | 'socks5';

export interface ProxyConfig {
  enabled: boolean;
  type: ProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export interface ProxyPoolRecord {
  id: string;
  name: string;
  type: ProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
  note: string;
  lastIp: string;
  lastCountry: string;
  lastLatencyMs: number;
  lastCheckedAt: number;
  lastError: string;
  createdAt: number;
  updatedAt: number;
}

/** Dữ liệu Kho Proxy an toàn gửi ra web UI — không bao giờ trả mật khẩu gốc. */
export interface ProxyPoolView {
  id: string;
  name: string;
  type: ProxyType;
  host: string;
  port: number;
  username: string;
  hasAuth: boolean;
  summary: string;
  note: string;
  assignedCount: number;
  lastIp: string;
  lastCountry: string;
  lastLatencyMs: number;
  lastCheckedAt: number;
  lastError: string;
  createdAt: number;
  updatedAt: number;
}

export type ProfileStatus =
  | 'new'
  | 'ready'
  | 'queued'
  | 'surfing'
  | 'manual'
  | 'login_required'
  | 'checkpoint'
  | 'error';

export interface BrowserProfileRecord {
  id: string;
  name: string;
  /** Nhóm / Thư mục chuẩn GPM Login (VD: Facebook, TikTok, Gmail, Chạy Ads...) */
  group: string;
  /** Trang mở mặc định khi bấm Mở tay (mặc định https://www.facebook.com/) */
  startUrl: string;
  note: string;
  enabled: boolean;
  /** Nếu chọn proxy từ Kho Proxy dùng chung */
  proxyId?: string;
  /** Hoặc nhập proxy riêng trực tiếp cho hồ sơ này */
  proxy?: ProxyConfig;
  status: ProfileStatus;
  fbName: string;
  fbUid: string;
  lastSurfedAt: number;
  lastError: string;
  totalSessions: number;
  todaySessions: number;
  todayKey: string;
  createdAt: number;
  updatedAt: number;
}

export interface LiveSessionInfo {
  profileId: string;
  mode: 'script' | 'manual' | 'import';
  /** Kịch bản đang chạy, chỉ có khi mode là 'script' */
  workflowId?: string;
  workflowName?: string;
  startedAt: number;
  targetSec: number;
  elapsedSec: number;
  scrollCount: number;
  expandedCount: number;
  photosViewed: number;
  likesDone: number;
  currentAction: string;
  /** Mở ẩn để điều khiển từ thiết bị khác, không có cửa sổ trên máy tính */
  hidden?: boolean;
  /** Kịch bản đang nhường cho người dùng tự làm, xem HoldState trong automationRegistry */
  hold?: 'wait' | 'held' | 'code';
  stepNo?: number;
  stepCount?: number;
}

/** Khi nào một kịch bản tự chạy trên hồ sơ */
export type ScriptSchedule =
  | { kind: 'manual' }
  /** Lặp lại, chỉ trong khung giờ Việt Nam đã chọn */
  | { kind: 'every'; hours: number; fromHour: number; toHour: number }
  /** Đúng giờ mỗi ngày, dạng "09:00" */
  | { kind: 'times'; times: string[] };

/** Một kịch bản được gắn vào một hồ sơ */
export interface ProfileScript {
  workflowId: string;
  enabled: boolean;
  schedule: ScriptSchedule;
  /** Lúc bắt đầu lần chạy gần nhất, 0 là chưa chạy lần nào */
  lastRunAt: number;
  addedAt: number;
}

export interface ProfileScriptView extends ProfileScript {
  name: string;
  /** Lượt tự chạy kế tiếp, 0 là chỉ chạy khi bấm */
  nextAt: number;
  /** Lịch đang tạm ngưng vì nick cần đăng nhập hoặc bị xác minh */
  held: boolean;
}

export interface DeviceSpecs {
  os: string;
  screen: string;
  gpu: string;
  cpu: number;
}

export type DeviceOs = 'windows' | 'macos' | 'linux';
export type WebRtcMode = 'auto' | 'block' | 'allow';

export interface WebGlPreset {
  vendor: string;
  renderer: string;
}

export interface FingerprintPresetsResponse {
  webglByOs: Record<DeviceOs, WebGlPreset[]>;
  screens: Array<[number, number]>;
  cpuOptions: number[];
  dprOptions: number[];
  locales: Array<{ locale: string; timezone: string; label: string }>;
}

export interface DeviceFingerprintDetails {
  initialized: boolean;
  engine: string;
  osKey: DeviceOs;
  os: string;
  platform: string;
  userAgent: string;
  screenWidth: number;
  screenHeight: number;
  windowWidth: number;
  windowHeight: number;
  devicePixelRatio: number;
  colorDepth: number;
  cpuCores: number;
  webglVendor: string;
  webglRenderer: string;
  canvasOffset: number;
  fontSeed: number;
  locale: string;
  timezone: string;
  webrtcMode: WebRtcMode;
  webrtcBlocked: boolean;
  webdriverHidden: boolean;
  profileDir: string;
  createdAt: number;
}

export interface UpdateFingerprintInput {
  osKey?: DeviceOs;
  screenWidth?: number;
  screenHeight?: number;
  windowWidth?: number;
  windowHeight?: number;
  devicePixelRatio?: number;
  cpuCores?: number;
  webglVendor?: string;
  webglRenderer?: string;
  canvasOffset?: number;
  fontSeed?: number;
  locale?: string;
  timezone?: string;
  webrtcMode?: WebRtcMode;
}

/** Dữ liệu an toàn gửi ra web UI — không bao giờ trả mật khẩu proxy hay cookie gốc. */
export interface BrowserProfileView {
  id: string;
  name: string;
  group: string;
  startUrl: string;
  note: string;
  enabled: boolean;
  proxyId: string;
  proxyName: string;
  proxyEnabled: boolean;
  proxySummary: string;
  proxyType: ProxyType | '';
  proxyHost: string;
  proxyPort: number;
  proxyUsername: string;
  proxyHasAuth: boolean;
  deviceSummary: string;
  device: DeviceSpecs | null;
  status: ProfileStatus;
  fbName: string;
  fbUid: string;
  lastSurfedAt: number;
  lastError: string;
  totalSessions: number;
  todaySessions: number;
  createdAt: number;
  updatedAt: number;
  live: LiveSessionInfo | null;
  scripts: ProfileScriptView[];
}

export interface SurfSettings {
  /** Số cửa sổ trình duyệt mở chạy đồng thời (tùy chỉnh tự do, mặc định 2 cho máy 16GB) */
  concurrency: number;
  /** false = Hiện cửa sổ thật (khuyên dùng), true = Chạy ẩn hoàn toàn */
  headless: boolean;
  /** Hồ sơ mở ẩn để điều khiển từ xa thì tự đóng sau 10 phút không ai xem */
  remoteAutoClose: boolean;
  /** Thời gian lướt tối thiểu mỗi nick (phút) */
  minMinutes: number;
  /** Thời gian lướt tối đa mỗi nick (phút) */
  maxMinutes: number;
  /** Nghỉ đọc bài tối thiểu giữa các lần cuộn (giây) */
  scrollPauseMinSec: number;
  /** Nghỉ đọc bài tối đa giữa các lần cuộn (giây) */
  scrollPauseMaxSec: number;
  /** Thỉnh thoảng bấm "Xem thêm" mở bài dài */
  expandSeeMore: boolean;
  /** Thỉnh thoảng mở ảnh xem vài giây rồi đóng */
  viewPhotos: boolean;
  /** Công tắc thả Like ngẫu nhiên (mặc định TẮT) */
  likeEnabled: boolean;
  /** Số lượt Like tối đa trong một lần lướt (khi bật thả Like) */
  maxLikesPerSession: number;
  /** Tự động lướt định kỳ trong lúc máy tính đang bật */
  autoScheduleEnabled: boolean;
  /** Giờ bắt đầu khung giờ sinh hoạt (0-23, giờ VN) */
  scheduleStartHour: number;
  /** Giờ kết thúc khung giờ sinh hoạt (1-24, giờ VN) */
  scheduleEndHour: number;
  /** Mỗi nick nghỉ ít nhất bao nhiêu tiếng trước khi tự lướt lượt mới */
  repeatEveryHours: number;
}

export interface ActivityLogEntry {
  id: string;
  at: number;
  level: 'info' | 'ok' | 'warn' | 'error';
  profileId?: string;
  profileName?: string;
  message: string;
}

export interface PcBrowserStateResponse {
  version: number;
  camoufoxInstalled: boolean;
  camoufoxVersion: string;
  camoufoxInstalling: boolean;
  system: {
    totalRamGb: number;
    freeRamGb: number;
    cpuCount: number;
    platform: string;
    recommendedConcurrency: number;
    hostname: string;
    mac: string;
    lanIp: string;
  };
  runner: {
    activeCount: number;
    manualCount: number;
    queuedIds: string[];
    paused: boolean;
  };
  settings: SurfSettings;
  groups: string[];
  proxies: ProxyPoolView[];
  profiles: BrowserProfileView[];
  logs: ActivityLogEntry[];
}
