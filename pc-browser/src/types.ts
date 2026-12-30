export type ProxyType = 'http' | 'https' | 'socks5';

export interface ProxyConfig {
  enabled: boolean;
  type: ProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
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
  note: string;
  enabled: boolean;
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
  mode: 'surf' | 'manual' | 'import';
  startedAt: number;
  targetSec: number;
  elapsedSec: number;
  scrollCount: number;
  expandedCount: number;
  photosViewed: number;
  likesDone: number;
  currentAction: string;
}

/** Dữ liệu an toàn gửi ra web UI — không bao giờ trả mật khẩu proxy hay cookie gốc. */
export interface BrowserProfileView {
  id: string;
  name: string;
  note: string;
  enabled: boolean;
  proxyEnabled: boolean;
  proxySummary: string;
  proxyType: ProxyType | '';
  proxyHost: string;
  proxyPort: number;
  proxyUsername: string;
  proxyHasAuth: boolean;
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
}

export interface SurfSettings {
  /** Số cửa sổ trình duyệt mở chạy đồng thời (tùy chỉnh tự do, mặc định 2 cho máy 16GB) */
  concurrency: number;
  /** false = Hiện cửa sổ thật (khuyên dùng), true = Chạy ẩn hoàn toàn */
  headless: boolean;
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
  };
  runner: {
    activeCount: number;
    manualCount: number;
    queuedIds: string[];
    paused: boolean;
  };
  settings: SurfSettings;
  profiles: BrowserProfileView[];
  logs: ActivityLogEntry[];
}
