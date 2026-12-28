import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';
import { localVault } from '../db/localStore';
import type { CrmCustomerDoc, CrmReminderDoc, CrmTagDef } from '../types';
import { getMonitorBotConfig } from './keywordMonitorEngine';

/**
 * Bước của khách, mỗi khách chỉ ở một bước. Lưu chung với nhãn để phần lọc, gửi theo nhãn và chào
 * khách dùng được như cũ.
 */
const STAGES = ['new', 'asking', 'closed', 'shipping', 'delivered'];

/**
 * Mã hồ sơ: Telegram là "nick__chat" như trước nay, nền tảng khác có thêm tên ở đầu, "zalo:nick__chat".
 */
export function splitCrmId(convId: string): { platform: string; accountId: string; chatId: string } {
  const platform = /^([a-z]+):/.exec(convId)?.[1] || 'telegram';
  const rest = platform === 'telegram' ? convId : convId.slice(platform.length + 1);
  const at = rest.indexOf('__');
  return at < 0
    ? { platform, accountId: rest, chatId: '' }
    : { platform, accountId: rest.slice(0, at), chatId: rest.slice(at + 2) };
}

export const DEFAULT_CRM_TAGS: CrmTagDef[] = [
  { id: 'new', label: 'Khách mới', color: '#38bdf8' },
  { id: 'asking', label: 'Đang hỏi', color: '#f59e0b' },
  { id: 'closed', label: 'Đã chốt', color: '#10b981' },
  { id: 'vip', label: 'Khách VIP', color: '#a855f7' },
  { id: 'shipping', label: 'Chờ giao', color: '#f97316' },
  { id: 'delivered', label: 'Đã giao', color: '#94a3b8' },
  { id: 'blacklist', label: 'Bom hàng', color: '#ef4444' },
];

interface CrmDiskData {
  tags: CrmTagDef[];
  customers: Record<string, CrmCustomerDoc>;
  reminders: CrmReminderDoc[];
}

const crmFile = path.join(env.dataDir, 'crm-data.json');

let crmData: CrmDiskData = {
  tags: DEFAULT_CRM_TAGS.map((t) => ({ ...t })),
  customers: {},
  reminders: [],
};

let saveTimer: NodeJS.Timeout | null = null;
let reminderTimer: NodeJS.Timeout | null = null;

function sanitizeTags(raw: unknown): CrmTagDef[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_CRM_TAGS.map((t) => ({ ...t }));
  }
  const seen = new Set<string>();
  const out: CrmTagDef[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<CrmTagDef>;
    const id = String(obj.id || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_');
    const label = String(obj.label || '').trim().slice(0, 32);
    const color =
      typeof obj.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(obj.color.trim())
        ? obj.color.trim()
        : '#38bdf8';
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label, color });
  }
  if (out.length === 0) return DEFAULT_CRM_TAGS.map((t) => ({ ...t }));
  // Các bước thì luôn phải có đủ, file cũ chưa có bước Đã giao
  const missing = DEFAULT_CRM_TAGS.filter((t) => STAGES.includes(t.id) && !seen.has(t.id));
  return [...out, ...missing.map((t) => ({ ...t }))];
}

/** Lỡ có nhiều bước thì giữ bước xa nhất, ví dụ chào lại khách đã chốt không kéo họ về Khách mới */
function keepOneStage(tags: string[]): string[] {
  const at = Math.max(...tags.map((id) => STAGES.indexOf(id)));
  return at < 0 ? tags : [STAGES[at], ...tags.filter((id) => !STAGES.includes(id))];
}

export function loadCrmFromDisk(): void {
  try {
    if (!fs.existsSync(crmFile)) return;
    const parsed = JSON.parse(fs.readFileSync(crmFile, 'utf8')) as Partial<CrmDiskData>;
    crmData = {
      tags: sanitizeTags(parsed.tags),
      customers:
        parsed.customers && typeof parsed.customers === 'object' ? parsed.customers : {},
      reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
    };
    for (const c of Object.values(crmData.customers)) {
      c.tags = keepOneStage(Array.isArray(c.tags) ? c.tags : []);
    }
    console.log(
      `[CRM] Đã nạp ${Object.keys(crmData.customers).length} hồ sơ khách và ${crmData.reminders.length} nhắc hẹn từ ổ cứng (0 lượt đọc Firestore).`
    );
  } catch {
    crmData = {
      tags: DEFAULT_CRM_TAGS.map((t) => ({ ...t })),
      customers: {},
      reminders: [],
    };
  }
}

function scheduleSaveToDisk(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const tmp = `${crmFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(crmData, null, 2), 'utf8');
      fs.renameSync(tmp, crmFile);
    } catch {
      // Ignore transient disk errors
    }
  }, 400);
}

export function flushCrmToDisk(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    const tmp = `${crmFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(crmData, null, 2), 'utf8');
    fs.renameSync(tmp, crmFile);
  } catch {
    // Ignore shutdown flush errors
  }
}

export function getCrmStateSnapshot(): {
  tags: CrmTagDef[];
  customers: Record<string, CrmCustomerDoc>;
  reminders: CrmReminderDoc[];
  dueCount: number;
} {
  let dueCount = 0;
  for (const r of crmData.reminders) {
    if (r.status === 'due') dueCount++;
  }
  return {
    tags: crmData.tags,
    customers: crmData.customers,
    reminders: crmData.reminders,
    dueCount,
  };
}

export function saveCrmTags(tags: CrmTagDef[]): { tags: CrmTagDef[] } {
  crmData.tags = sanitizeTags(tags);
  const validIds = new Set(crmData.tags.map((t) => t.id));
  for (const [convId, cust] of Object.entries(crmData.customers)) {
    const filtered = cust.tags.filter((id) => validIds.has(id));
    if (filtered.length !== cust.tags.length) {
      cust.tags = filtered;
      if (
        cust.tags.length === 0 &&
        !cust.phone &&
        !cust.address &&
        !cust.note &&
        !cust.name &&
        !cust.username &&
        !cust.birthday
      ) {
        delete crmData.customers[convId];
      }
    }
  }
  scheduleSaveToDisk();
  return { tags: crmData.tags };
}

export function upsertCrmCustomer(
  raw: Partial<CrmCustomerDoc> & { convId: string }
): { customer: CrmCustomerDoc | null; deleted: boolean } {
  const convId = String(raw.convId || '').trim();
  if (!convId) {
    throw new Error('Thiếu convId cho hồ sơ CRM.');
  }

  const existing = crmData.customers[convId];
  const validTagIds = new Set(crmData.tags.map((t) => t.id));
  const nextTags = Array.isArray(raw.tags)
    ? keepOneStage(
        Array.from(new Set(raw.tags.map((x) => String(x).trim()).filter((id) => validTagIds.has(id))))
      )
    : existing?.tags || [];
  const nextPhone =
    typeof raw.phone === 'string' ? raw.phone.trim().slice(0, 60) : existing?.phone || '';
  const nextAddress =
    typeof raw.address === 'string' ? raw.address.trim().slice(0, 300) : existing?.address || '';
  const nextName =
    typeof raw.name === 'string' ? raw.name.trim().slice(0, 120) : existing?.name || '';
  const nextUsername =
    typeof raw.username === 'string'
      ? raw.username.trim().replace(/^@+/, '').slice(0, 80)
      : existing?.username || '';
  // Chỉ có mã thôi thì chưa đáng giữ một hồ sơ
  const nextUid = typeof raw.uid === 'string' ? raw.uid.trim().slice(0, 80) : existing?.uid || '';
  const nextBirthday =
    typeof raw.birthday === 'string' ? raw.birthday.trim().slice(0, 30) : existing?.birthday || '';
  const nextNote =
    typeof raw.note === 'string' ? raw.note.trim().slice(0, 600) : existing?.note || '';

  // Prune empty customer record so CRM stays tidy
  if (
    nextTags.length === 0 &&
    ![nextPhone, nextAddress, nextNote, nextName, nextUsername, nextBirthday].some(Boolean)
  ) {
    delete crmData.customers[convId];
    scheduleSaveToDisk();
    return { customer: null, deleted: true };
  }

  const { accountId: fallbackAcc, chatId: fallbackChat } = splitCrmId(convId);

  const doc: CrmCustomerDoc = {
    convId,
    accountId: String(raw.accountId || existing?.accountId || fallbackAcc || ''),
    chatId: String(raw.chatId || existing?.chatId || fallbackChat || ''),
    chatTitle: String(raw.chatTitle || existing?.chatTitle || fallbackChat || convId),
    chatUsername:
      raw.chatUsername !== undefined ? raw.chatUsername : existing?.chatUsername ?? null,
    chatType: raw.chatType || existing?.chatType || 'private',
    tags: nextTags,
    ...(nextName ? { name: nextName } : {}),
    ...(nextUsername ? { username: nextUsername } : {}),
    ...(nextUid ? { uid: nextUid } : {}),
    ...(nextBirthday ? { birthday: nextBirthday } : {}),
    phone: nextPhone,
    address: nextAddress,
    note: nextNote,
    updatedAt: Date.now(),
  };

  crmData.customers[convId] = doc;
  scheduleSaveToDisk();
  return { customer: doc, deleted: false };
}

/** Đơn vừa chốt hay vừa giao thì khách sang đúng bước đó. Khách cũ mua tiếp cũng quay lại Đã chốt */
export function setCrmStage(
  who: Pick<CrmCustomerDoc, 'convId' | 'accountId' | 'chatId' | 'chatTitle'>,
  stage: 'closed' | 'delivered'
): void {
  const existing = crmData.customers[who.convId];
  upsertCrmCustomer({
    ...(existing || { ...who, chatType: 'private' as const }),
    tags: [stage, ...(existing?.tags || []).filter((id) => !STAGES.includes(id))],
  });
}

export const crmCustomer = (convId: string): CrmCustomerDoc | undefined => crmData.customers[convId];
/** Khách mang nhãn Bom hàng thì không nhắn hàng loạt */
export const isBlacklisted = (convId: string): boolean =>
  Boolean(crmCustomer(convId)?.tags.includes('blacklist'));
/** Gắn thêm nhãn, giữ nguyên các nhãn và thông tin đang có */
export function addCrmTags(
  who: Pick<CrmCustomerDoc, 'convId' | 'accountId' | 'chatId' | 'chatTitle' | 'chatUsername'>,
  tags: string[]
): void {
  const before = crmCustomer(who.convId);
  upsertCrmCustomer({
    ...(before ? { convId: who.convId } : { ...who, chatType: 'private' as const }),
    tags: [...new Set([...(before?.tags || []), ...tags])],
  });
}

export function createCrmReminder(raw: {
  convId: string;
  accountId: string;
  /** Nick Telegram thì tự tra được, nền tảng khác phải gửi kèm */
  accountNick?: string;
  chatId: string;
  chatTitle: string;
  chatUsername?: string | null;
  chatType?: 'private' | 'group' | 'supergroup' | 'channel';
  note: string;
  dueAt: number;
}): { reminder: CrmReminderDoc } {
  const convId = String(raw.convId || '').trim();
  const accountId = String(raw.accountId || '').trim();
  const chatId = String(raw.chatId || '').trim();
  const dueAt = Number(raw.dueAt || 0);
  if (!convId || !accountId || !chatId || !Number.isFinite(dueAt) || dueAt <= 0) {
    throw new Error('Thông tin nhắc hẹn không hợp lệ.');
  }

  const vaultAcc = localVault.getById(accountId);
  const now = Date.now();
  const reminder: CrmReminderDoc = {
    id: `rem_${now}_${Math.random().toString(36).slice(2, 7)}`,
    convId,
    accountId,
    accountNick: vaultAcc?.nick || String(raw.accountNick || '').trim().slice(0, 80) || accountId,
    accountColor: vaultAcc?.color || '#0ea5e9',
    chatId,
    chatTitle: String(raw.chatTitle || chatId),
    chatUsername: raw.chatUsername ?? null,
    chatType: raw.chatType || 'private',
    note: String(raw.note || '').trim().slice(0, 400) || 'Chăm sóc lại khách hàng',
    dueAt,
    status: dueAt <= now ? 'due' : 'pending',
    botNotifiedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  crmData.reminders.unshift(reminder);
  // Quá 400 thì bỏ bớt nhắc đã xong, nhắc còn chờ thì giữ
  for (let i = crmData.reminders.length - 1; i >= 0 && crmData.reminders.length > 400; i--) {
    if (crmData.reminders[i].status === 'done') crmData.reminders.splice(i, 1);
  }
  scheduleSaveToDisk();
  return { reminder };
}

export function updateCrmReminder(
  id: string,
  patch: Partial<Pick<CrmReminderDoc, 'status' | 'dueAt' | 'note'>>
): { reminder: CrmReminderDoc | null } {
  const target = crmData.reminders.find((r) => r.id === id);
  if (!target) return { reminder: null };

  if (typeof patch.note === 'string') {
    target.note = patch.note.trim().slice(0, 400) || target.note;
  }
  if (typeof patch.dueAt === 'number' && Number.isFinite(patch.dueAt) && patch.dueAt > 0) {
    target.dueAt = patch.dueAt;
    if (patch.dueAt > Date.now() && !patch.status) {
      target.status = 'pending';
      target.botNotifiedAt = null;
    }
  }
  if (patch.status === 'pending' || patch.status === 'due' || patch.status === 'done') {
    target.status = patch.status;
    if (patch.status === 'pending') {
      target.botNotifiedAt = null;
    }
  }
  target.updatedAt = Date.now();
  scheduleSaveToDisk();
  return { reminder: target };
}

export function deleteCrmReminder(id: string): { deleted: boolean } {
  const before = crmData.reminders.length;
  crmData.reminders = crmData.reminders.filter((r) => r.id !== id);
  const deleted = crmData.reminders.length < before;
  if (deleted) scheduleSaveToDisk();
  return { deleted };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatDueVN(ms: number): string {
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

const PLATFORM_NAMES: Record<string, string> = {
  telegram: 'Telegram',
  messenger: 'Facebook',
  page: 'Trang Facebook',
  zalo: 'Zalo',
  instagram: 'Instagram',
  threads: 'Threads',
  whatsapp: 'WhatsApp',
};

/** Đường dẫn mở đúng khung chat của khách trên web */
export function crmChatUrl(convId: string): string {
  const { platform, accountId, chatId } = splitCrmId(convId);
  if (platform === 'telegram') return `/inbox?conv=${encodeURIComponent(convId)}`;
  if (platform === 'page') {
    // Chat của Trang là "cuộc trò chuyện:khách"
    return `/facebook?conv=${encodeURIComponent(chatId.slice(0, chatId.lastIndexOf(':')))}`;
  }
  const base = platform === 'messenger' ? '/facebook' : `/${platform}/chat`;
  return `${base}?acc=${encodeURIComponent(accountId)}&chat=${encodeURIComponent(chatId)}`;
}

function pushReminder(rem: CrmReminderDoc): void {
  void dispatchPushNotification({
    title: `Tới giờ nhắn lại ${rem.chatTitle}`,
    body: rem.note,
    fcmTag: `crm-${rem.id}`,
    conversationId: rem.convId,
    accountId: rem.accountId,
    accountNick: rem.accountNick,
    url: crmChatUrl(rem.convId),
    look: { platform: 'app' },
  });
}

async function sendReminderBotAlert(rem: CrmReminderDoc): Promise<void> {
  const botCfg = getMonitorBotConfig();
  if (!botCfg.botToken || !botCfg.botChatId) return;

  const customer = crmData.customers[rem.convId];
  const tagLabels = (customer?.tags || [])
    .map((tid) => crmData.tags.find((t) => t.id === tid)?.label)
    .filter(Boolean) as string[];

  const peerLabel = rem.chatUsername
    ? `${escapeHtml(rem.chatTitle)} (@${escapeHtml(rem.chatUsername)})`
    : escapeHtml(rem.chatTitle);

  const platform = splitCrmId(rem.convId).platform;
  const lines = [
    `⏰ <b>NHẮC HẸN CHĂM KHÁCH</b> (${escapeHtml(formatDueVN(rem.dueAt))})`,
    `👤 <b>Nick:</b> ${escapeHtml(rem.accountNick)} (${PLATFORM_NAMES[platform] || platform})`,
    `💬 <b>Khách hàng:</b> ${peerLabel}`,
  ];
  if (tagLabels.length > 0) {
    lines.push(`🏷 <b>Nhãn:</b> ${tagLabels.map((l) => `<code>${escapeHtml(l)}</code>`).join(' · ')}`);
  }
  if (customer?.phone) {
    lines.push(`📞 <b>SĐT:</b> ${escapeHtml(customer.phone)}`);
  }
  if (customer?.address) {
    lines.push(`📍 <b>Địa chỉ:</b> ${escapeHtml(customer.address)}`);
  }
  lines.push('', `📝 <b>Việc cần làm:</b> ${escapeHtml(rem.note)}`);
  if (rem.chatUsername && platform === 'telegram') {
    lines.push('', `🔗 <a href="https://t.me/${encodeURIComponent(rem.chatUsername.replace(/^@/, ''))}">Mở chat Telegram</a>`);
  }

  try {
    const res = await fetch(
      `https://api.telegram.org/bot${botCfg.botToken.trim()}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: botCfg.botChatId.trim(),
          text: lines.join('\n'),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
      }
    );
    const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    if (res.ok && data?.ok) {
      rem.botNotifiedAt = Date.now();
      scheduleSaveToDisk();
      console.log(
        `[CRM][${rem.accountNick}] ⏰ Đã gửi nhắc hẹn chăm "${rem.chatTitle}" sang Bot Telegram!`
      );
    }
  } catch {
    // Ignore transient network errors; reminder remains marked 'due' in Web UI
  }
}

function tickDueReminders(): void {
  const now = Date.now();
  let changed = false;
  for (const rem of crmData.reminders) {
    if (rem.status === 'pending' && rem.dueAt <= now) {
      rem.status = 'due';
      rem.updatedAt = now;
      changed = true;
      void sendReminderBotAlert(rem);
      pushReminder(rem);
    }
  }
  if (changed) scheduleSaveToDisk();
}

export function startCrmReminderScheduler(): void {
  if (reminderTimer) return;
  tickDueReminders();
  reminderTimer = setInterval(tickDueReminders, 15_000);
}

export function stopCrmReminderScheduler(): void {
  if (reminderTimer) {
    clearInterval(reminderTimer);
    reminderTimer = null;
  }
  flushCrmToDisk();
}
