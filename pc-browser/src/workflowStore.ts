import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './store.js';
import type {
  KeywordHitRecord,
  TelegramAlertConfig,
  TelegramAlertConfigView,
  WorkflowDefinition,
  WorkflowStep,
  WorkflowStepType,
  WorkflowTarget,
} from './workflowTypes.js';

const WORKFLOWS_PATH = path.join(DATA_DIR, 'workflows.json');
const HITS_PATH = path.join(DATA_DIR, 'keyword-hits.json');
const MAX_HITS = 500;
const MAX_DEDUPE_KEYS = 5_000;

interface StoredWorkflows {
  version: number;
  alertConfig: TelegramAlertConfig;
  workflows: WorkflowDefinition[];
}

interface StoredHits {
  hits: KeywordHitRecord[];
  seenKeys: string[];
}

let wfCache: StoredWorkflows | null = null;
let hitsCache: StoredHits | null = null;

const VALID_STEP_TYPES = new Set<WorkflowStepType>([
  'wait',
  'loop',
  'notify',
  'open_url',
  'scroll',
  'click_text',
  'click_selector',
  'type_text',
  'view_photo',
  'scan_keywords',
  'android_launch_app',
  'android_swipe',
  'android_tap',
  'android_key',
  'android_text',
]);

function uid(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function writeAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

/** 4 kịch bản mẫu sẵn dùng ngay (có thể sửa, nhân bản hoặc khôi phục lại bất cứ lúc nào) */
export function buildPresetWorkflows(): WorkflowDefinition[] {
  const now = Date.now();
  return [
    {
      id: 'preset_fb_keyword_feed',
      name: 'Bắt từ khóa bài viết (Bảng tin Facebook)',
      target: 'browser',
      builtIn: true,
      description:
        'Lướt bảng tin Facebook tự nhiên, đọc các bài viết đi qua màn hình, tự lọc bỏ bài quảng cáo/loại trừ, lưu bài khớp và bắn báo ngay về Telegram.',
      variables: {
        keywords: 'cần tìm, cần mua, ai biết chỗ, xin review, tư vấn giúp, báo giá',
        exclude_keywords: 'tuyển dụng, tuyển sỉ, bán sỉ, tuyển ctv, cho vay',
      },
      steps: [
        {
          id: 'st_open_fb',
          type: 'open_url',
          label: 'Mở trang chủ Facebook',
          enabled: true,
          chance: 100,
          params: { urls: 'https://www.facebook.com/', pickMode: 'first' },
        },
        {
          id: 'st_init_wait',
          type: 'wait',
          label: 'Chờ trang tải ổn định',
          enabled: true,
          chance: 100,
          params: { minSec: 3, maxSec: 5 },
        },
        {
          id: 'st_main_loop',
          type: 'loop',
          label: 'Lướt & quét bài viết trong 4–6 phút',
          enabled: true,
          chance: 100,
          params: { mode: 'duration', minMinutes: 4, maxMinutes: 6 },
          steps: [
            {
              id: 'st_scroll_feed',
              type: 'scroll',
              label: 'Cuộn bảng tin tự nhiên',
              enabled: true,
              chance: 100,
              params: { minFlicks: 2, maxFlicks: 4, allowScrollBack: true },
            },
            {
              id: 'st_scan_kw',
              type: 'scan_keywords',
              label: 'Quét bài viết khớp từ khóa',
              enabled: true,
              chance: 100,
              params: {
                includeKeywords: '{{keywords}}',
                excludeKeywords: '{{exclude_keywords}}',
                ignoreSponsored: true,
                autoExpandSeeMore: true,
                notifyTelegram: true,
                minTextLength: 15,
              },
            },
            {
              id: 'st_dwell',
              type: 'wait',
              label: 'Dừng đọc bài tự nhiên',
              enabled: true,
              chance: 100,
              params: { minSec: 4, maxSec: 11 },
            },
            {
              id: 'st_see_more',
              type: 'click_text',
              label: 'Thỉnh thoảng bấm Xem thêm',
              enabled: true,
              chance: 25,
              params: { texts: 'Xem thêm, See more', scope: 'article' },
            },
          ],
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset_fb_keyword_groups',
      name: 'Săn bài theo từ khóa trong Nhóm Facebook',
      target: 'browser',
      builtIn: true,
      description:
        'Mỗi lượt chọn ngẫu nhiên một link Nhóm Facebook trong biến group_urls, lướt đọc bài mới và báo ngay bài khớp từ khóa về bảng Bài khớp + Telegram.',
      variables: {
        group_urls: 'https://www.facebook.com/groups/feed/',
        keywords: 'cần tìm, cần mua, ai biết, tư vấn, báo giá',
        exclude_keywords: 'tuyển dụng, thanh lý gấp, ctv',
      },
      steps: [
        {
          id: 'st_open_grp',
          type: 'open_url',
          label: 'Mở nhóm Facebook mục tiêu',
          enabled: true,
          chance: 100,
          params: { urls: '{{group_urls}}', pickMode: 'random' },
        },
        {
          id: 'st_grp_wait',
          type: 'wait',
          label: 'Chờ bảng tin nhóm tải xong',
          enabled: true,
          chance: 100,
          params: { minSec: 4, maxSec: 6 },
        },
        {
          id: 'st_grp_loop',
          type: 'loop',
          label: 'Lướt nhóm & bắt từ khóa 3–5 phút',
          enabled: true,
          chance: 100,
          params: { mode: 'duration', minMinutes: 3, maxMinutes: 5 },
          steps: [
            {
              id: 'st_grp_scroll',
              type: 'scroll',
              label: 'Cuộn bài trong nhóm',
              enabled: true,
              chance: 100,
              params: { minFlicks: 2, maxFlicks: 3, allowScrollBack: false },
            },
            {
              id: 'st_grp_scan',
              type: 'scan_keywords',
              label: 'Bắt bài khớp từ khóa',
              enabled: true,
              chance: 100,
              params: {
                includeKeywords: '{{keywords}}',
                excludeKeywords: '{{exclude_keywords}}',
                ignoreSponsored: true,
                autoExpandSeeMore: true,
                notifyTelegram: true,
                minTextLength: 12,
              },
            },
            {
              id: 'st_grp_dwell',
              type: 'wait',
              label: 'Nghỉ đọc bài',
              enabled: true,
              chance: 100,
              params: { minSec: 4, maxSec: 12 },
            },
          ],
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset_fb_warmup',
      name: 'Nuôi nick Facebook đọc bài & xem ảnh (Web)',
      target: 'browser',
      builtIn: true,
      description:
        'Lướt bảng tin nhẹ nhàng, thỉnh thoảng bấm Xem thêm và mở ảnh xem vài giây rồi đóng gọn — không thả Like hay bình luận.',
      variables: {},
      steps: [
        {
          id: 'st_wu_open',
          type: 'open_url',
          label: 'Mở Facebook',
          enabled: true,
          chance: 100,
          params: { urls: 'https://www.facebook.com/', pickMode: 'first' },
        },
        {
          id: 'st_wu_wait',
          type: 'wait',
          label: 'Nghỉ đầu phiên',
          enabled: true,
          chance: 100,
          params: { minSec: 3, maxSec: 5 },
        },
        {
          id: 'st_wu_loop',
          type: 'loop',
          label: 'Lướt nuôi nick 4–6 phút',
          enabled: true,
          chance: 100,
          params: { mode: 'duration', minMinutes: 4, maxMinutes: 6 },
          steps: [
            {
              id: 'st_wu_scroll',
              type: 'scroll',
              label: 'Cuộn bảng tin',
              enabled: true,
              chance: 100,
              params: { minFlicks: 2, maxFlicks: 4, allowScrollBack: true },
            },
            {
              id: 'st_wu_dwell',
              type: 'wait',
              label: 'Đọc bài',
              enabled: true,
              chance: 100,
              params: { minSec: 4, maxSec: 14 },
            },
            {
              id: 'st_wu_more',
              type: 'click_text',
              label: 'Bấm Xem thêm (25%)',
              enabled: true,
              chance: 25,
              params: { texts: 'Xem thêm, See more', scope: 'article' },
            },
            {
              id: 'st_wu_photo',
              type: 'view_photo',
              label: 'Xem ảnh rồi đóng (15%)',
              enabled: true,
              chance: 15,
              params: { minSec: 3, maxSec: 6 },
            },
          ],
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset_android_tiktok',
      name: 'Tự vuốt lướt TikTok (Giả lập Android)',
      target: 'android',
      builtIn: true,
      description:
        'Mở ứng dụng TikTok trên máy ảo LDPlayer, tự vuốt xem video theo nhịp ngẫu nhiên giống người dùng thật.',
      variables: { app: 'tiktok' },
      steps: [
        {
          id: 'st_and_app',
          type: 'android_launch_app',
          label: 'Mở ứng dụng TikTok',
          enabled: true,
          chance: 100,
          params: { app: '{{app}}' },
        },
        {
          id: 'st_and_wait0',
          type: 'wait',
          label: 'Chờ ứng dụng tải',
          enabled: true,
          chance: 100,
          params: { minSec: 5, maxSec: 8 },
        },
        {
          id: 'st_and_loop',
          type: 'loop',
          label: 'Vuốt xem video 5–8 phút',
          enabled: true,
          chance: 100,
          params: { mode: 'duration', minMinutes: 5, maxMinutes: 8 },
          steps: [
            {
              id: 'st_and_watch',
              type: 'wait',
              label: 'Xem video ngẫu nhiên',
              enabled: true,
              chance: 100,
              params: { minSec: 6, maxSec: 18 },
            },
            {
              id: 'st_and_swipe',
              type: 'android_swipe',
              label: 'Vuốt lên video kế tiếp',
              enabled: true,
              chance: 100,
              params: { direction: 'up' },
            },
          ],
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function sanitizeSteps(rawSteps: unknown, depth = 0): WorkflowStep[] {
  if (!Array.isArray(rawSteps) || depth > 3) return [];
  const out: WorkflowStep[] = [];
  for (const item of rawSteps) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const type = String(obj.type || '') as WorkflowStepType;
    if (!VALID_STEP_TYPES.has(type)) continue;
    const chanceRaw = Number(obj.chance ?? 100);
    const chance = Number.isFinite(chanceRaw) ? Math.max(1, Math.min(100, Math.round(chanceRaw))) : 100;
    const params =
      obj.params && typeof obj.params === 'object' && !Array.isArray(obj.params)
        ? { ...(obj.params as Record<string, unknown>) }
        : {};
    out.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : uid('st'),
      type,
      ...(typeof obj.label === 'string' && obj.label.trim() ? { label: obj.label.trim().slice(0, 120) } : {}),
      enabled: obj.enabled !== false,
      chance,
      params,
      ...(type === 'loop' ? { steps: sanitizeSteps(obj.steps, depth + 1) } : {}),
    });
  }
  return out;
}

function sanitizeVariables(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim().replace(/[^a-zA-Z0-9_]/g, '_');
    if (!key) continue;
    out[key] = String(v ?? '');
  }
  return out;
}

function loadWorkflowsStore(): StoredWorkflows {
  if (wfCache) return wfCache;
  try {
    if (fs.existsSync(WORKFLOWS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(WORKFLOWS_PATH, 'utf8')) as Partial<StoredWorkflows>;
      if (Array.isArray(parsed.workflows)) {
        wfCache = {
          version: 1,
          alertConfig: {
            enabled: Boolean(parsed.alertConfig?.enabled),
            botToken: typeof parsed.alertConfig?.botToken === 'string' ? parsed.alertConfig.botToken : '',
            chatId: typeof parsed.alertConfig?.chatId === 'string' ? parsed.alertConfig.chatId : '',
          },
          workflows: parsed.workflows,
        };
        return wfCache;
      }
    }
  } catch {
    // Khởi tạo mới nếu tệp cũ hỏng
  }
  wfCache = {
    version: 1,
    alertConfig: { enabled: false, botToken: '', chatId: '' },
    workflows: buildPresetWorkflows(),
  };
  saveWorkflowsStore();
  return wfCache;
}

function saveWorkflowsStore(): void {
  writeAtomic(WORKFLOWS_PATH, loadWorkflowsStore());
}

function loadHitsStore(): StoredHits {
  if (hitsCache) return hitsCache;
  try {
    if (fs.existsSync(HITS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(HITS_PATH, 'utf8')) as Partial<StoredHits>;
      hitsCache = {
        hits: Array.isArray(parsed.hits) ? parsed.hits : [],
        seenKeys: Array.isArray(parsed.seenKeys) ? parsed.seenKeys : [],
      };
      return hitsCache;
    }
  } catch {
    // ignore
  }
  hitsCache = { hits: [], seenKeys: [] };
  return hitsCache;
}

function saveHitsStore(): void {
  writeAtomic(HITS_PATH, loadHitsStore());
}

// ---- CRUD Kịch bản ----

export function listWorkflows(): WorkflowDefinition[] {
  return loadWorkflowsStore().workflows;
}

export function getWorkflow(id: string): WorkflowDefinition | undefined {
  return listWorkflows().find((w) => w.id === id);
}

export function createWorkflow(input: {
  name: string;
  target?: WorkflowTarget;
  description?: string;
  variables?: Record<string, string>;
  steps?: WorkflowStep[];
}): WorkflowDefinition {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Cần nhập tên cho kịch bản');
  const now = Date.now();
  const wf: WorkflowDefinition = {
    id: uid('wf'),
    name,
    target: input.target === 'android' ? 'android' : 'browser',
    description: String(input.description || '').trim(),
    variables: sanitizeVariables(input.variables),
    steps: sanitizeSteps(input.steps),
    createdAt: now,
    updatedAt: now,
  };
  const st = loadWorkflowsStore();
  st.workflows.unshift(wf);
  saveWorkflowsStore();
  return wf;
}

export function updateWorkflow(
  id: string,
  patch: Partial<{
    name: string;
    target: WorkflowTarget;
    description: string;
    variables: Record<string, string>;
    steps: WorkflowStep[];
  }>
): WorkflowDefinition {
  const st = loadWorkflowsStore();
  const wf = st.workflows.find((w) => w.id === id);
  if (!wf) throw new Error('Không tìm thấy kịch bản');
  if (patch.name !== undefined) {
    const n = String(patch.name).trim();
    if (!n) throw new Error('Tên kịch bản không được để trống');
    wf.name = n;
  }
  if (patch.target === 'browser' || patch.target === 'android') wf.target = patch.target;
  if (patch.description !== undefined) wf.description = String(patch.description).trim();
  if (patch.variables !== undefined) wf.variables = sanitizeVariables(patch.variables);
  if (patch.steps !== undefined) wf.steps = sanitizeSteps(patch.steps);
  wf.updatedAt = Date.now();
  saveWorkflowsStore();
  return wf;
}

export function cloneWorkflow(id: string, newName?: string): WorkflowDefinition {
  const src = getWorkflow(id);
  if (!src) throw new Error('Không tìm thấy kịch bản gốc');
  return createWorkflow({
    name: (newName || '').trim() || `${src.name} (Bản sao)`,
    target: src.target,
    description: src.description,
    variables: { ...src.variables },
    steps: JSON.parse(JSON.stringify(src.steps)) as WorkflowStep[],
  });
}

export function deleteWorkflow(id: string): void {
  const st = loadWorkflowsStore();
  const idx = st.workflows.findIndex((w) => w.id === id);
  if (idx < 0) throw new Error('Không tìm thấy kịch bản');
  st.workflows.splice(idx, 1);
  saveWorkflowsStore();
}

export function restorePresetWorkflows(): WorkflowDefinition[] {
  const st = loadWorkflowsStore();
  const presets = buildPresetWorkflows();
  for (const p of presets) {
    const idx = st.workflows.findIndex((w) => w.id === p.id);
    if (idx >= 0) st.workflows[idx] = p;
    else st.workflows.push(p);
  }
  saveWorkflowsStore();
  return st.workflows;
}

// ---- Cấu hình báo Telegram Bot ----

export function getTelegramAlertConfig(): TelegramAlertConfig {
  return { ...loadWorkflowsStore().alertConfig };
}

export function getTelegramAlertConfigView(): TelegramAlertConfigView {
  const cfg = loadWorkflowsStore().alertConfig;
  const tok = cfg.botToken.trim();
  const preview =
    tok.length > 14 ? `${tok.slice(0, 8)}••••${tok.slice(-4)}` : tok ? '••••••••' : '';
  return {
    enabled: cfg.enabled,
    hasToken: Boolean(tok),
    tokenPreview: preview,
    chatId: cfg.chatId,
  };
}

export function updateTelegramAlertConfig(
  patch: Partial<TelegramAlertConfig>
): TelegramAlertConfigView {
  const st = loadWorkflowsStore();
  if (patch.enabled !== undefined) st.alertConfig.enabled = Boolean(patch.enabled);
  if (patch.botToken !== undefined) {
    const tok = String(patch.botToken).trim();
    // Chỉ ghi đè nếu người dùng nhập giá trị mới (hoặc chủ động xóa bằng '__CLEAR__')
    if (tok === '__CLEAR__') st.alertConfig.botToken = '';
    else if (tok) st.alertConfig.botToken = tok;
  }
  if (patch.chatId !== undefined) st.alertConfig.chatId = String(patch.chatId).trim();
  saveWorkflowsStore();
  return getTelegramAlertConfigView();
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export async function sendTelegramHtmlMessage(
  htmlText: string,
  override?: { botToken?: string; chatId?: string }
): Promise<{ ok: boolean; error?: string }> {
  const cfg = loadWorkflowsStore().alertConfig;
  const botToken = (override?.botToken ?? cfg.botToken).trim();
  const chatId = (override?.chatId ?? cfg.chatId).trim();
  if (!botToken || !chatId) {
    return { ok: false, error: 'Chưa cấu hình Bot Token hoặc Chat ID Telegram' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: htmlText.slice(0, 4000),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.description || `Telegram trả lỗi ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error)?.message || 'Không gửi được tin tới Telegram' };
  }
}

export async function testTelegramAlert(override?: {
  botToken?: string;
  chatId?: string;
}): Promise<void> {
  const msg = [
    '<b>✅ SUPER SONAI — Kết nối báo từ khóa thành công!</b>',
    'Khi Trình duyệt ảo PC lướt trúng bài viết khớp từ khóa, thông báo sẽ bắn về đây kèm tên người đăng, nội dung và link mở ngay.',
  ].join('\n');
  const res = await sendTelegramHtmlMessage(msg, override);
  if (!res.ok) throw new Error(res.error || 'Gửi thử Telegram thất bại');
}

// ---- Kho Bài khớp từ khóa (chống trùng toàn hệ thống) ----

export function listKeywordHits(): KeywordHitRecord[] {
  return loadHitsStore().hits;
}

export function hasSeenKeywordHit(dedupeKey: string): boolean {
  return loadHitsStore().seenKeys.includes(dedupeKey);
}

export async function recordKeywordHit(
  input: Omit<KeywordHitRecord, 'id' | 'foundAt' | 'telegramSent' | 'telegramError'>,
  shouldNotifyTelegram: boolean,
  /** Các mã khác của cùng bài (lúc thấy link, lúc chưa thấy link) để không báo hai lần */
  otherKeys: string[] = []
): Promise<KeywordHitRecord | null> {
  const st = loadHitsStore();
  const keys = [...new Set([input.dedupeKey, ...otherKeys])];
  if (keys.some((k) => st.seenKeys.includes(k))) return null;

  st.seenKeys.push(...keys);
  if (st.seenKeys.length > MAX_DEDUPE_KEYS) {
    st.seenKeys = st.seenKeys.slice(-MAX_DEDUPE_KEYS);
  }

  let telegramSent = false;
  let telegramError = '';
  const alertCfg = loadWorkflowsStore().alertConfig;

  if (shouldNotifyTelegram && alertCfg.enabled && alertCfg.botToken && alertCfg.chatId) {
    const snippet = input.text.length > 500 ? `${input.text.slice(0, 500)}…` : input.text;
    const lines = [
      `<b>🎯 Bắt được bài khớp từ khóa</b>`,
      `<b>Từ khóa:</b> ${escapeHtml(input.matchedKeywords.join(', '))}`,
      input.author ? `<b>Người đăng:</b> ${escapeHtml(input.author)}` : '',
      input.groupName ? `<b>Nhóm / Nguồn:</b> ${escapeHtml(input.groupName)}` : '',
      `<b>Hồ sơ thấy:</b> ${escapeHtml(input.profileName)}`,
      '',
      escapeHtml(snippet),
      '',
      input.postUrl
        ? `👉 <a href="${escapeHtml(input.postUrl)}">Mở bài viết ngay</a>`
        : input.sourceUrl
          ? `👉 <a href="${escapeHtml(input.sourceUrl)}">Mở trang đang lướt</a>`
          : '',
    ].filter((l) => l !== '');

    const res = await sendTelegramHtmlMessage(lines.join('\n'));
    telegramSent = res.ok;
    if (!res.ok) telegramError = res.error || '';
  }

  const record: KeywordHitRecord = {
    id: uid('hit'),
    foundAt: Date.now(),
    ...input,
    telegramSent,
    ...(telegramError ? { telegramError } : {}),
  };

  st.hits.unshift(record);
  if (st.hits.length > MAX_HITS) st.hits = st.hits.slice(0, MAX_HITS);
  saveHitsStore();
  return record;
}

export function deleteKeywordHit(id: string): void {
  const st = loadHitsStore();
  const idx = st.hits.findIndex((h) => h.id === id);
  if (idx >= 0) {
    st.hits.splice(idx, 1);
    saveHitsStore();
  }
}

export function clearKeywordHits(clearDedupeHistory = false): void {
  const st = loadHitsStore();
  st.hits = [];
  if (clearDedupeHistory) st.seenKeys = [];
  saveHitsStore();
}
