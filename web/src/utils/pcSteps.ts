import type { Component } from 'vue';
import { shallowRef } from 'vue';
import { Bookmark, Globe, Keyboard, Newspaper, Rows3, Workflow } from 'lucide-vue-next';
import type { FlowTableInfo } from '@/utils/pcFlowApi';
import { isBox, isFork, kindOf, type StepKind, type StepParams } from '@/utils/pcStepKinds';
import type {
  PcTarget,
  PcWorkflowDefinition,
  PcWorkflowStep,
  PcWorkflowStepType,
} from '@/utils/pcWorkflowApi';

export { isBox, isFork, kindOf };
type Vars = Record<string, string>;
/** Các bảng dữ liệu đang có, để ghi tên bảng vào mô tả bước */
export const knownTables = shallowRef<FlowTableInfo[]>([]);
const tableOf = (id: unknown): FlowTableInfo | undefined =>
  knownTables.value.find((t) => t.id === id);

const newId = (): string => `st_${Math.random().toString(36).slice(2, 9)}`;

export function createStep(type: PcWorkflowStepType): PcWorkflowStep {
  return {
    id: newId(),
    type,
    enabled: true,
    chance: 100,
    params: kindOf(type).params(),
    ...(isBox(type) ? { steps: [] } : {}),
    ...(isFork(type) ? { other: [] } : {}),
  };
}

export function copyStep(step: PcWorkflowStep): PcWorkflowStep {
  const copy = JSON.parse(JSON.stringify(step)) as PcWorkflowStep;
  const renew = (s: PcWorkflowStep): void => {
    s.id = newId();
    s.steps?.forEach(renew);
    s.other?.forEach(renew);
  };
  renew(copy);
  return copy;
}

// ---- Dữ liệu dùng chung của kịch bản, viết trong bước dạng {{ten}} ----

/** Ô chỉ ghi đúng một tên dữ liệu thì trả về tên đó, sửa ô nghĩa là sửa dữ liệu */
export const soleVar = (raw: unknown): string =>
  String(raw ?? '').match(/^\s*\{\{\s*([^{}\n]+?)\s*\}\}\s*$/)?.[1] || '';

export const fillVars = (raw: unknown, vars: Vars): string =>
  String(raw ?? '').replace(/\{\{\s*([^{}\n]+?)\s*\}\}/g, (m, k: string) => vars[k] ?? m);
/** Những thứ máy luôn biết, khỏi cần bước nào nhớ */
export const BUILT_IN: Record<string, string | undefined> = {
  profile: 'tên hồ sơ',
  url: 'trang đang mở',
  hits: 'số bài khớp',
};
/** Chữ để đọc: tên đang nhớ nằm trong ngoặc kép thay vì hai dấu ngoặc nhọn */
const say = (raw: unknown, vars: Vars): string =>
  fillVars(raw, vars)
    .replace(/\{\{\s*([^{}\n]+?)\s*\}\}/g, (_, k: string) => BUILT_IN[k] || `“${k}”`)
    .replace(/\s+/g, ' ')
    .trim();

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
    if (urls.length === 1) return `Mở ${urls[0]!.startsWith('{{') ? say(urls[0], vars) : hostOf(urls[0]!)}`;
  }
  return newTitle(s, vars) || kindOf(s.type).name;
}

export const stepTitle = (s: PcWorkflowStep, vars: Vars): string =>
  ownName(s) || autoTitle(s, vars);

// ---- Các bước làm được trên mọi trang ----

const optionName = (type: PcWorkflowStepType, key: string, value: unknown): string => {
  const f = (kindOf(type).fields || []).find((x) => x.k === 'choice' && x.key === key);
  if (f?.k !== 'choice') return '';
  return (f.of.find(([v]) => v === value) || f.of[0]!)[1];
};
const low = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
/** Chỗ đã chỉ hoặc chữ đã ghi, trống là chưa chọn */
export const spotName = (
  p: StepParams,
  vars: Vars = {},
  key = 'target',
  words = 'texts'
): string => (p[key] as PcTarget | undefined)?.label || say(p[words], vars);
const cut = (t: string, n = 46): string => (t.length > n ? `${t.slice(0, n)}…` : t);
export const keyLabel = (raw: unknown): string =>
  String(raw ?? '')
    .split('+')
    .map((k) => KEY_TEXT[k] || (k.length === 1 ? k.toUpperCase() : k))
    .join(' ');
const KEY_TEXT: Record<string, string> = {
  Control: 'Ctrl',
  Escape: 'Esc',
  ArrowUp: 'Mũi tên lên',
  ArrowDown: 'Mũi tên xuống',
  ArrowLeft: 'Mũi tên trái',
  ArrowRight: 'Mũi tên phải',
  PageDown: 'Page Down',
  PageUp: 'Page Up',
  Space: 'Dấu cách',
};
/** Tên mà bước này nhớ lại cho các bước sau */
export const nameOut = (s: PcWorkflowStep): string => {
  const f = (kindOf(s.type).fields || []).find((x) => x.k === 'name' && x.key === 'name');
  if (f?.k !== 'name' || (f.when && !f.when(s.params))) return '';
  return String(s.params.name || '').trim() || f.ph;
};

function newTitle(s: PcWorkflowStep, vars: Vars): string {
  const p = s.params;
  const spot = cut(spotName(p, vars), 34);
  const at = spot ? ` “${spot}”` : '';
  switch (s.type) {
    case 'click':
      return `${optionName('click', 'mouse', p.mouse)}${at}`;
    case 'type_text':
      return p.secret ? `Gõ mật khẩu “${String(p.secret)}”` : `Gõ chữ${spot ? ` vào “${spot}”` : ''}`;
    case 'wait_for':
      return spot ? `Chờ “${spot}” ${p.state === 'hide' ? 'mất đi' : 'hiện ra'}` : '';
    case 'select_option':
      return p.value ? `Chọn “${cut(say(p.value, vars), 30)}”` : '';
    case 'check_box':
      return `${p.on === false ? 'Bỏ tích' : 'Tích'}${at || ' ô'}`;
    case 'tab':
    case 'go_back':
      return optionName(s.type, 'action', p.action);
    case 'press_key':
    case 'hotkey':
      return p.keys ? `Nhấn ${keyLabel(p.keys)}` : '';
    case 'hold_click':
      return `Giữ ${((p.mods as string[]) || []).map(keyLabel).join(' ')} rồi bấm${at}`;
    case 'copy':
      return `Chép ${low(optionName('copy', 'what', p.what))}`;
    case 'paste':
      return `Dán ${p.value ? cut(say(p.value, vars), 30) : 'thứ vừa chép'}`;
    case 'screenshot':
      return p.area === 'full'
        ? 'Chụp cả trang'
        : p.area === 'spot'
          ? `Chụp${at || ' một khung'}`
          : 'Chụp màn hình';
    case 'read_value':
      return spot ? `Đọc “${spot}”` : '';
    case 'each_row': {
      const from =
        p.from === 'list'
          ? String(p.list || 'danh sách')
          : p.from === 'lines'
            ? 'danh sách tự ghi'
            : tableOf(p.tableId)?.name;
      return from ? `Lấy từng dòng trong ${from}` : '';
    }
    case 'write_row': {
      const name = tableOf(p.tableId)?.name;
      return name ? `Ghi vào bảng ${name}` : '';
    }
    case 'export_table': {
      const name = tableOf(p.tableId)?.name;
      return name ? `Xuất Excel bảng ${name}` : '';
    }
    case 'calc':
      return optionName('calc', 'op', p.op);
    case 'if':
      if (p.test === 'see' || p.test === 'notsee') {
        return spot ? `Nếu trang ${p.test === 'see' ? 'có' : 'không có'} “${spot}”` : '';
      }
      return p.left
        ? `Nếu ${cut(say(p.left, vars), 24)} ${low(optionName('if', 'op', p.op))} ${['empty', 'filled'].includes(String(p.op)) ? '' : cut(say(p.right, vars) || 'trống', 24)}`.trim()
        : '';
    case 'changed':
      return p.value
        ? `Nếu ${cut(say(p.value, vars), 30)} ${low(optionName('changed', 'dir', p.dir))}`
        : '';
    case 'stop':
      return p.what === 'loop' ? 'Thoát vòng lặp' : p.what === 'row' ? 'Qua dòng sau' : '';
    default:
      return '';
  }
}

function newDetail(s: PcWorkflowStep, vars: Vars): string {
  const gap = newGap(s);
  if (gap) return gap;
  const p = s.params;
  const keep = nameOut(s);
  const mem = keep ? `Nhớ là “${keep}”` : '';
  switch (s.type) {
    case 'click':
      return p.mouse === 'drag'
        ? `Thả ở ${spotName(p, vars, 'drop', 'dropTexts') || `bên phải ${num(p.dx, 0)} điểm ảnh`}`
        : (p.target as PcTarget | undefined)
          ? 'Chỗ đã chỉ trên trang'
          : 'Tìm theo chữ trên nút';
    case 'type_text':
      return p.secret ? 'Lấy từ ô mật khẩu, không hiện ra' : cut(say(p.text, vars), 80);
    case 'wait_for':
      return `Lâu nhất ${num(p.maxSec, 20)} giây`;
    case 'select_option':
      return `Trong “${cut(spotName(p, vars))}”`;
    case 'tab':
      return p.action === 'new' ? say(p.url, vars) || 'Thẻ trắng' : '';
    case 'close_overlay':
      return say(p.texts, vars) || 'Máy tự tìm nút đóng';
    case 'press_key':
    case 'hotkey':
      return [span(p.times ?? 1, p.times ?? 1, 'lần'), mem].filter(Boolean).join(', ');
    case 'paste':
      return spotName(p, vars) ? `Vào “${cut(spotName(p, vars))}”` : 'Vào chỗ con trỏ đang đứng';
    case 'read_value':
      return `${optionName('read_value', 'take', p.take)}, ${low(mem)}`;
    case 'read_list': {
      const cols = ((p.cols as Array<{ name: string }>) || []).map((c) => c.name).join(', ');
      const into = tableOf(p.tableId)?.name;
      return `${cols}${into ? `, ghi vào bảng ${into}` : ''}`;
    }
    case 'each_row': {
      const t = tableOf(p.tableId);
      return (p.from || 'table') === 'table' && t
        ? `${t.count} dòng, ${p.which === 'new' ? 'chỉ dòng chưa xong' : 'làm lần lượt'}`
        : 'Làm lần lượt';
    }
    case 'write_row':
      return `${optionName('write_row', 'mode', p.mode)}: ${((p.cells as Array<{ col: string }>) || []).map((c) => c.col).join(', ')}`;
    case 'calc':
      return p.op === 'now' ? mem : `${cut(say(p.input, vars), 50)}, ${low(mem)}`;
    case 'random_pick':
      return `${String(p.lines).split(/\r?\n/).filter((x) => x.trim()).length} câu, ${low(mem)}`;
    case 'export_table':
      return 'Lưu vào Downloads, mục SUPER SONAI';
    case 'changed':
      return p.first === 'run' ? 'Lần đầu làm luôn' : 'Lần đầu chỉ ghi nhớ';
    case 'if':
      return ['see', 'notsee'].includes(String(p.test)) ? `Nhìn trong ${num(p.maxSec, 3)} giây` : 'Đúng thì làm các bước bên dưới';
    case 'stop':
      return p.what === 'run' || !p.what ? 'Kết thúc lượt này' : '';
    case 'upload_file':
      return cut(String(p.files).split(/\r?\n/).map((x) => say(x, vars)).filter(Boolean).join(', '), 70);
    case 'notify':
      return `${cut(say(p.message, vars), 70)}${p.image ? `, kèm ảnh ${say(p.image, vars)}` : ''}`;
    default:
      return mem;
  }
}

/** Còn thiếu gì thì nhắc một câu */
function newGap(s: PcWorkflowStep): string {
  const kind = kindOf(s.type);
  const p = s.params;
  if (!kind.fields || (s.type === 'type_text' && p.selector)) return '';
  const on = kind.fields.filter((f) => !f.when || f.when(p));
  for (const f of on) {
    if (f.k === 'spot' && !f.optional && !spotName(p, {}, f.key, f.words)) {
      return 'Chưa chọn chỗ trên trang';
    }
    if (f.k === 'table' && s.type !== 'read_list') {
      if (!p[f.key]) return 'Chưa chọn bảng';
      if (knownTables.value.length && !tableOf(p[f.key])) return 'Bảng này đã bị xoá, chọn bảng khác';
    }
  }
  const empty = (key: string): boolean => !String(p[key] ?? '').trim();
  switch (s.type) {
    case 'click':
      return p.mouse === 'drag' && !spotName(p, {}, 'drop', 'dropTexts') && !num(p.dx, 0)
        ? 'Chưa chọn chỗ thả'
        : '';
    case 'type_text':
      return !p.secret && empty('text') ? 'Chưa ghi nội dung' : '';
    case 'select_option':
      return empty('value') ? 'Chưa ghi mục cần chọn' : '';
    case 'press_key':
    case 'hotkey':
      return empty('keys') ? 'Chưa chọn phím' : '';
    case 'copy':
      return p.what === 'value' && empty('value') ? 'Chưa ghi nội dung' : '';
    case 'read_list':
      return (p.cols as unknown[])?.length ? '' : 'Chưa chỉ món nào trên trang';
    case 'each_row':
      if (p.from === 'lines' && empty('lines')) return 'Chưa ghi dòng nào';
      if (p.from === 'list' && empty('list')) return 'Chưa chọn danh sách';
      return s.steps?.length ? '' : 'Chưa có bước nào bên trong';
    case 'write_row':
      return (p.cells as Array<{ col: string }>)?.some((c) => c.col) ? '' : 'Chưa chọn cột để ghi';
    case 'calc':
      return p.op !== 'now' && empty('input') ? 'Chưa ghi nội dung' : '';
    case 'random_pick':
      return empty('lines') ? 'Chưa ghi câu nào' : '';
    case 'if':
      if (p.test === 'value' && empty('left')) return 'Chưa chọn thứ cần so';
      return s.steps?.length || s.other?.length ? '' : 'Chưa có bước nào bên trong';
    case 'changed':
      if (empty('value')) return 'Chưa chọn thứ cần so';
      return s.steps?.length || s.other?.length ? '' : 'Chưa có bước nào bên trong';
    case 'upload_file':
      return empty('files') ? 'Chưa chọn tệp' : '';
    case 'notify':
      return empty('message') && !p.image ? 'Chưa ghi nội dung' : '';
    default:
      return '';
  }
}

// ---- Những tên dùng được ở một bước ----

export interface KnownName {
  name: string;
  kind: 'text' | 'image' | 'list' | 'file';
  from: string;
}
const KIND_OF_NAME: Partial<Record<PcWorkflowStepType, KnownName['kind']>> = {
  screenshot: 'image',
  read_list: 'list',
  download_file: 'file',
  export_table: 'file',
};
/** Mọi thứ kịch bản đã nhớ khi chạy tới bước này, mới nhất đứng trước */
export function namesBefore(steps: PcWorkflowStep[], id: string, vars: Vars): KnownName[] {
  const out = new Map<string, KnownName>();
  const put = (n: KnownName): void => {
    if (!n.name) return;
    out.delete(n.name);
    out.set(n.name, n);
  };
  for (const k of Object.keys(vars)) put({ name: k, kind: 'text', from: 'Dữ liệu chung' });
  let hit = false;
  const walk = (list: PcWorkflowStep[]): void => {
    for (const s of list) {
      if (hit || s.id === id) {
        hit = true;
        return;
      }
      const p = s.params;
      const name = nameOut(s);
      if (name) {
        const image = ['copy', 'read_value'].includes(s.type) && (p.what === 'image' || p.take === 'image');
        put({ name, kind: image ? 'image' : KIND_OF_NAME[s.type] || 'text', from: kindOf(s.type).name });
      }
      if (s.type === 'changed') {
        put({ name: String(p.oldName || '').trim() || 'Lần trước', kind: 'text', from: 'So với lần trước' });
      }
      if (s.type === 'each_row') {
        const cols =
          p.from === 'table'
            ? tableOf(p.tableId)?.cols || []
            : p.from === 'lines'
              ? [String(p.as || '').trim() || 'Dòng']
              : listCols(steps, String(p.list || ''));
        for (const c of cols) put({ name: c, kind: 'text', from: stepTitle(s, vars) });
      }
      walk(s.steps || []);
      if (!hit) walk(s.other || []);
    }
  };
  walk(steps);
  return [...out.values()].reverse();
}
const listCols = (steps: PcWorkflowStep[], name: string): string[] => {
  const s = flatSteps(steps).find((x) => x.step.type === 'read_list' && nameOut(x.step) === name);
  return ((s?.step.params.cols as Array<{ name: string }>) || []).map((c) => c.name);
};

function detail(s: PcWorkflowStep, vars: Vars): string {
  const p = s.params;
  switch (s.type) {
    case 'open_url': {
      const urls = splitWords(fillVars(p.urls, vars));
      if (!urls.length) return 'Chưa ghi địa chỉ trang';
      if (urls.length === 1) return say(urls[0], vars);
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
      if (p.until === 'end') return 'Tới hết trang';
      return span(p.minFlicks, p.maxFlicks, 'nhịp');
    case 'click_text':
      return splitWords(fillVars(p.texts, vars)).join(' hoặc ') || 'Chưa ghi chữ trên nút';
    case 'click_selector':
      return String(p.selector || '') || 'Chưa ghi mã của nút';
    case 'view_photo':
      return `${span(p.minSec, p.maxSec, 'giây')} rồi đóng`;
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
      return newDetail(s, vars);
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

export const MAX_LOOP_DEPTH = 5;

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
    ...(step.other ? flatSteps(step.other, depth + 1) : []),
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
  return GAPS.has(text) ? text : newGap(s);
};
export const findStep = (list: PcWorkflowStep[], id: string): StepSpot | null =>
  flatSteps(list).find((x) => x.step.id === id) || null;

/** Số tầng vòng lặp của một bước, bước thường là 0 */
export const loopHeight = (s: PcWorkflowStep): number =>
  isBox(s.type) ? 1 + Math.max(0, ...[...(s.steps || []), ...(s.other || [])].map(loopHeight)) : 0;

/** Kịch bản mở những trang nào, để chọn hình cho dễ nhận */
export function scriptLook(wf: Pick<PcWorkflowDefinition, 'steps'>): {
  icon: Component;
  tone: 'main' | 'good' | 'wait' | 'mute';
} {
  const types = new Set(flatSteps(wf.steps).map((x) => x.step.type));
  if (types.has('scan_keywords')) return { icon: Bookmark, tone: 'good' };
  if (types.has('surf_feed')) return { icon: Newspaper, tone: 'main' };
  if (types.has('each_row') || types.has('read_list')) return { icon: Rows3, tone: 'wait' };
  if (types.has('type_text')) return { icon: Keyboard, tone: 'wait' };
  if (types.size && [...types].every((t) => ['open_url', 'wait', 'scroll'].includes(t))) {
    return { icon: Globe, tone: 'mute' };
  }
  return { icon: Workflow, tone: 'main' };
}
