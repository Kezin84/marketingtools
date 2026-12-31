import type { Component } from 'vue';
import {
  BellRing,
  Bookmark,
  Globe,
  Image,
  Keyboard,
  MousePointerClick,
  Newspaper,
  Repeat,
  ScanSearch,
  Search,
  Timer,
  Workflow,
} from 'lucide-vue-next';
import type {
  PcWorkflowDefinition,
  PcWorkflowStep,
  PcWorkflowStepType,
} from '@/utils/pcWorkflowApi';

type Vars = Record<string, string>;

interface StepKind {
  type: PcWorkflowStepType;
  /** Tên trong bảng chọn bước */
  name: string;
  hint: string;
  icon: Component;
  params: () => Record<string, unknown>;
}

/** Các việc ghép được vào kịch bản, việc hay dùng đứng trước */
export const STEP_KINDS: StepKind[] = [
  {
    type: 'open_url',
    name: 'Mở trang web',
    hint: 'Vào một trang, hoặc chọn một trang trong danh sách',
    icon: Globe,
    params: () => ({ urls: '', pickMode: 'first' }),
  },
  {
    type: 'click_text',
    name: 'Bấm nút',
    hint: 'Tìm nút có chữ bạn ghi rồi bấm',
    icon: MousePointerClick,
    params: () => ({ texts: '', scope: 'page' }),
  },
  {
    type: 'type_text',
    name: 'Gõ chữ',
    hint: 'Gõ vào một ô trên trang',
    icon: Keyboard,
    params: () => ({ selector: '', text: '', pressEnter: false }),
  },
  {
    type: 'scroll',
    name: 'Cuộn xuống',
    hint: 'Cuộn từ từ như người đang đọc',
    icon: Newspaper,
    params: () => ({ minFlicks: 2, maxFlicks: 4, allowScrollBack: true }),
  },
  {
    type: 'wait',
    name: 'Nghỉ',
    hint: 'Dừng lại vài giây rồi làm tiếp',
    icon: Timer,
    params: () => ({ minSec: 4, maxSec: 10 }),
  },
  {
    type: 'loop',
    name: 'Lặp lại',
    hint: 'Làm đi làm lại vài bước, theo số lần hoặc theo phút',
    icon: Repeat,
    params: () => ({ mode: 'count', minMinutes: 3, maxMinutes: 5, minTimes: 5, maxTimes: 8 }),
  },
  {
    type: 'notify',
    name: 'Báo qua Telegram',
    hint: 'Nhắn cho bạn một câu khi chạy tới đây',
    icon: BellRing,
    params: () => ({ message: 'Đã chạy xong trên {{profile}}.' }),
  },
  {
    type: 'click_selector',
    name: 'Bấm vào một chỗ',
    hint: 'Cho nút không có chữ, cần biết mã của nút',
    icon: ScanSearch,
    params: () => ({ selector: '' }),
  },
  {
    type: 'scan_keywords',
    name: 'Tìm bài có từ khóa',
    hint: 'Chỉ cho Facebook: bài khớp thì lưu lại và báo',
    icon: Search,
    params: () => ({
      includeKeywords: '',
      excludeKeywords: '',
      ignoreSponsored: true,
      autoExpandSeeMore: true,
      notifyTelegram: true,
      minTextLength: 15,
    }),
  },
  {
    type: 'surf_feed',
    name: 'Lướt bảng tin',
    hint: 'Chỉ cho Facebook: đọc bài, xem ảnh trong vài phút',
    icon: Newspaper,
    params: () => ({
      minMinutes: 3,
      maxMinutes: 6,
      minPauseSec: 4,
      maxPauseSec: 16,
      expandSeeMore: true,
      viewPhotos: true,
      likeEnabled: false,
      maxLikes: 2,
    }),
  },
  {
    type: 'view_photo',
    name: 'Mở ảnh xem',
    hint: 'Chỉ cho Facebook: mở một ảnh vài giây rồi đóng',
    icon: Image,
    params: () => ({ minSec: 3, maxSec: 6 }),
  },
];

const UNKNOWN: StepKind = {
  type: 'wait',
  name: 'Bước lạ',
  hint: '',
  icon: Workflow,
  params: () => ({}),
};
export const kindOf = (type: PcWorkflowStepType): StepKind =>
  STEP_KINDS.find((k) => k.type === type) || UNKNOWN;

const newId = (): string => `st_${Math.random().toString(36).slice(2, 9)}`;

export function createStep(type: PcWorkflowStepType): PcWorkflowStep {
  return {
    id: newId(),
    type,
    enabled: true,
    chance: 100,
    params: kindOf(type).params(),
    ...(type === 'loop' ? { steps: [] } : {}),
  };
}

export function copyStep(step: PcWorkflowStep): PcWorkflowStep {
  const copy = JSON.parse(JSON.stringify(step)) as PcWorkflowStep;
  const renew = (s: PcWorkflowStep): void => {
    s.id = newId();
    s.steps?.forEach(renew);
  };
  renew(copy);
  return copy;
}

// ---- Dữ liệu dùng chung của kịch bản, viết trong bước dạng {{ten}} ----

/** Ô chỉ ghi đúng một tên dữ liệu thì trả về tên đó, sửa ô nghĩa là sửa dữ liệu */
export const soleVar = (raw: unknown): string =>
  String(raw ?? '').match(/^\s*\{\{\s*([a-zA-Z0-9_]+)\s*\}\}\s*$/)?.[1] || '';

export const fillVars = (raw: unknown, vars: Vars): string =>
  String(raw ?? '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (m, k: string) => vars[k] ?? m);

export const splitWords = (raw: string): string[] =>
  raw
    .split(/[\r\n,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);

// ---- Mô tả từng bước bằng lời ----

const num = (v: unknown, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
export const span = (min: unknown, max: unknown, unit: string): string => {
  const a = num(min, 1);
  const b = Math.max(a, num(max, a));
  return a === b ? `${a} ${unit}` : `${a} tới ${b} ${unit}`;
};

const hostOf = (url: string): string => {
  try {
    return new URL(/^https?:/i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** Tên máy đặt sẵn ở bản cũ, không phải tên người dùng tự đặt */
const OLD_NAMES = new Set([
  'Quét & Bắt từ khóa bài viết',
  'Mở trang URL',
  'Cuộn trang tự nhiên',
  'Bấm nút theo chữ',
  'Mở ảnh xem rồi đóng',
  'Bấm theo CSS Selector',
  'Gõ chữ vào ô nhập',
  'Nghỉ ngẫu nhiên (giây)',
  'Vòng lặp (chứa bước con)',
  'Gửi thông báo Telegram',
]);
export const ownName = (s: PcWorkflowStep): string => {
  const label = s.label?.trim() || '';
  return s.type === 'loop' || OLD_NAMES.has(label) ? '' : label;
};

export const loopAmount = (s: PcWorkflowStep): string =>
  s.params.mode === 'count'
    ? span(s.params.minTimes, s.params.maxTimes, 'lần')
    : span(s.params.minMinutes, s.params.maxMinutes, 'phút');

function autoTitle(s: PcWorkflowStep, vars: Vars): string {
  if (s.type === 'loop') {
    return s.params.mode === 'count'
      ? `Lặp lại ${loopAmount(s)}`
      : `Lặp lại trong ${loopAmount(s)}`;
  }
  if (s.type === 'open_url') {
    const urls = splitWords(fillVars(s.params.urls, vars));
    if (urls.length === 1) return `Mở ${hostOf(urls[0]!)}`;
  }
  return kindOf(s.type).name;
}

export const stepTitle = (s: PcWorkflowStep, vars: Vars): string =>
  ownName(s) || autoTitle(s, vars);

function detail(s: PcWorkflowStep, vars: Vars): string {
  const p = s.params;
  switch (s.type) {
    case 'open_url': {
      const urls = splitWords(fillVars(p.urls, vars));
      if (!urls.length) return 'Chưa ghi địa chỉ trang';
      if (urls.length === 1) return urls[0]!;
      const how =
        p.pickMode === 'random'
          ? 'mỗi lần chọn một trang bất kỳ'
          : p.pickMode === 'sequence'
            ? 'lần lượt từng trang'
            : 'chỉ mở trang đầu';
      return `${urls.length} trang, ${how}`;
    }
    case 'wait':
      return span(p.minSec, p.maxSec, 'giây');
    case 'scroll':
      return span(p.minFlicks, p.maxFlicks, 'nhịp');
    case 'click_text':
      return splitWords(fillVars(p.texts, vars)).join(' hoặc ') || 'Chưa ghi chữ trên nút';
    case 'click_selector':
      return String(p.selector || '') || 'Chưa ghi mã của nút';
    case 'type_text':
      return fillVars(p.text, vars) || 'Chưa ghi nội dung';
    case 'view_photo':
      return `${span(p.minSec, p.maxSec, 'giây')} rồi đóng`;
    case 'notify':
      return String(p.message || '') || 'Chưa ghi nội dung';
    case 'surf_feed':
      return `${span(p.minMinutes, p.maxMinutes, 'phút')}${
        p.likeEnabled ? `, thích tối đa ${num(p.maxLikes, 0)} bài` : ', chỉ đọc'
      }`;
    case 'scan_keywords': {
      const words = splitWords(fillVars(p.includeKeywords, vars));
      return words.length ? words.join(', ') : 'Chưa ghi từ khóa';
    }
    case 'loop':
      return s.steps?.length ? 'Làm các bước nhỏ bên dưới' : 'Chưa có bước nào bên trong';
    default:
      return '';
  }
}

export function chanceText(s: PcWorkflowStep): string {
  const c = s.chance ?? 100;
  if (c >= 100) return '';
  return c % 10 === 0 ? `làm ${c / 10} trên 10 lần` : `làm ${c} trên 100 lần`;
}

export const stepDetail = (s: PcWorkflowStep, vars: Vars): string =>
  [detail(s, vars), chanceText(s), s.enabled ? '' : 'đang tắt'].filter(Boolean).join(', ');

// ---- Cây bước ----

export const MAX_LOOP_DEPTH = 2;

export interface StepSpot {
  step: PcWorkflowStep;
  /** Danh sách đang chứa bước */
  list: PcWorkflowStep[];
  index: number;
  /** Số vòng lặp bao ngoài */
  depth: number;
}

export function flatSteps(list: PcWorkflowStep[], depth = 0): StepSpot[] {
  return list.flatMap((step, index) => [
    { step, list, index, depth },
    ...(step.steps ? flatSteps(step.steps, depth + 1) : []),
  ]);
}
const GAPS = new Set([
  'Chưa ghi địa chỉ trang',
  'Chưa ghi chữ trên nút',
  'Chưa ghi mã của nút',
  'Chưa ghi nội dung',
  'Chưa ghi từ khóa',
  'Chưa có bước nào bên trong',
]);
/** Bước đang bật mà còn thiếu thông tin thì trả về câu nhắc, đủ rồi thì rỗng */
export const stepGap = (s: PcWorkflowStep, vars: Vars): string => {
  if (!s.enabled) return '';
  const text = detail(s, vars);
  return GAPS.has(text) ? text : '';
};
export const findStep = (list: PcWorkflowStep[], id: string): StepSpot | null =>
  flatSteps(list).find((x) => x.step.id === id) || null;

/** Số tầng vòng lặp của một bước, bước thường là 0 */
export const loopHeight = (s: PcWorkflowStep): number =>
  s.type === 'loop' ? 1 + Math.max(0, ...(s.steps || []).map(loopHeight)) : 0;

/** Kịch bản mở những trang nào, để chọn hình cho dễ nhận */
export function scriptLook(wf: Pick<PcWorkflowDefinition, 'steps'>): {
  icon: Component;
  tone: 'main' | 'good' | 'wait' | 'mute';
} {
  const types = new Set(flatSteps(wf.steps).map((x) => x.step.type));
  if (types.has('scan_keywords')) return { icon: Bookmark, tone: 'good' };
  if (types.has('surf_feed')) return { icon: Newspaper, tone: 'main' };
  if (types.has('type_text')) return { icon: Keyboard, tone: 'wait' };
  if (types.size && [...types].every((t) => ['open_url', 'wait', 'scroll'].includes(t))) {
    return { icon: Globe, tone: 'mute' };
  }
  return { icon: Workflow, tone: 'main' };
}
