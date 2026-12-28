import fs from 'node:fs';
import path from 'node:path';
import { sendingAs } from '../autoReply/sentBy';
import { env } from '../config/env';
import { dispatchPushNotification } from '../db/firebase';
import { localVault } from '../db/localStore';
import { outreachChannel } from '../outreach/outreachChannels';
import { sendTelegramPost } from './messageSender';
import { findPhone, guessItem, nextStep, readAnswer, type OrderStep } from './orderText';

/**
 * Đơn hàng của CTV: khách hỏi trong tin nhắn, mình hỏi nhà cung cấp (NCC) rồi báo lại khách.
 * Bot chỉ chạy ở Telegram, nền tảng khác thì chủ nick tự tạo đơn. Bot chỉ hỏi khách số lượng, địa chỉ, SĐT. Còn hàng hay không và giá bao nhiêu luôn do chủ nick bấm.
 */

export type OrderStatus =
  | 'draft'
  | 'asking'
  | 'offered'
  | 'confirmed'
  | 'delivered'
  | 'out'
  | 'cancelled';

export interface OrderDoc {
  id: string;
  /** Đơn cũ không có, là Telegram */
  platform?: string;
  accountId: string;
  accountNick: string;
  chatId: string;
  customerName: string;
  item: string;
  quantity: string;
  address: string;
  phone: string;
  supplierId: string;
  price: string;
  note: string;
  status: OrderStatus;
  /** Bot đang chờ khách trả lời ô nào, bỏ trống là không hỏi nữa */
  step: OrderStep;
  source: 'bot' | 'manual';
  askedAt: number;
  /** Đã nhắc chủ nick cho lượt chờ này */
  remindedAt: number;
  /** Hẹn giao lúc nào, không có là chưa xếp lịch */
  deliverAt?: number;
  /** Đã báo sắp tới giờ giao cho giờ nào rồi, đổi giờ thì báo lại */
  deliverTold?: number;
  createdAt: number;
  updatedAt: number;
}

export interface OrderSupplier {
  id: string;
  name: string;
  link: string;
  template: string;
}

export interface OrderConfig {
  suppliers: OrderSupplier[];
  bot: {
    enabled: boolean;
    accountIds: string[];
    askQuantity: string;
    askAddress: string;
    askPhone: string;
    done: string;
  };
  remindMinutes: number;
  waitEnabled: boolean;
  waitText: string;
}

export const DEFAULT_ASK_SUPPLIER = 'Còn {item} không ạ? Mình cần {quantity}.';
const DEFAULT_CONFIG: OrderConfig = {
  suppliers: [],
  bot: {
    enabled: false,
    accountIds: [],
    askQuantity: 'Dạ {name} chờ chút mình kiểm tra hàng nhé. Bạn cần số lượng bao nhiêu ạ?',
    askAddress: 'Dạ bạn cho mình xin địa chỉ giao hàng ạ.',
    askPhone: 'Bạn cho mình xin số điện thoại nhận hàng nữa nhé.',
    done: 'Dạ mình nhận đủ thông tin rồi. Mình kiểm tra hàng rồi báo lại {name} ngay ạ.',
  },
  remindMinutes: 10,
  waitEnabled: false,
  waitText: 'Dạ {name} chờ mình thêm chút nhé, bên kho đang kiểm tra hàng ạ.',
};

const ordersFile = path.join(env.dataDir, 'orders.json');
const MAX_ORDERS = 500;
const CHECK_MS = 30_000;
/** Khách bỏ ngang quá lâu thì tin sau đó không còn là câu trả lời nữa */
const COLLECT_TTL_MS = 2 * 3600_000;
/** Báo trước giờ giao để còn kịp chuẩn bị */
const DELIVER_SOON_MS = 30 * 60_000;
const BOT_DELAY_MS = 2_000;
const OPEN: OrderStatus[] = ['draft', 'asking', 'offered'];

let orders: OrderDoc[] = [];
let config: OrderConfig = structuredClone(DEFAULT_CONFIG);
let timer: NodeJS.Timeout | null = null;
let checking = false;

const text = (v: unknown, max: number, fallback = ''): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : fallback;
const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fill = (tpl: string, o: OrderDoc): string => tpl.replace(/\{name\}/g, o.customerName || 'bạn');

/** Đơn là dữ liệu tiền nong nên ghi ngay, không hẹn giờ như các phần khác */
function save(): void {
  try {
    const tmp = `${ordersFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ orders, config }, null, 2), 'utf8');
    fs.renameSync(tmp, ordersFile);
  } catch (err) {
    console.error('[Orders] Không ghi được đơn hàng xuống ổ cứng:', (err as Error).message);
    throw new Error('Worker không lưu được đơn hàng, kiểm tra bộ nhớ còn trống.');
  }
}

function safeLink(raw: unknown): string {
  const link = text(raw, 300);
  if (!link) return '';
  const full = /^https?:\/\//i.test(link) ? link : `https://${link}`;
  try {
    return new URL(full).href;
  } catch {
    return '';
  }
}

export function normalizeOrderConfig(raw: unknown): OrderConfig {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Partial<OrderConfig>;
  const bot = (c.bot && typeof c.bot === 'object' ? c.bot : {}) as Partial<OrderConfig['bot']>;
  const d = DEFAULT_CONFIG;
  const minutes = Number(c.remindMinutes);
  return {
    suppliers: (Array.isArray(c.suppliers) ? c.suppliers : [])
      .filter((s): s is OrderSupplier => Boolean(s) && typeof s === 'object')
      .map((s, i) => ({
        id: text(s.id, 60) || `ncc_${i}`,
        name: text(s.name, 80),
        link: safeLink(s.link),
        template: text(s.template, 500) || DEFAULT_ASK_SUPPLIER,
      }))
      .filter((s) => s.name)
      .slice(0, 100),
    bot: {
      enabled: bot.enabled === true,
      accountIds: Array.isArray(bot.accountIds) ? bot.accountIds.map(String).slice(0, 50) : [],
      askQuantity: text(bot.askQuantity, 500) || d.bot.askQuantity,
      askAddress: text(bot.askAddress, 500) || d.bot.askAddress,
      askPhone: text(bot.askPhone, 500) || d.bot.askPhone,
      done: text(bot.done, 500) || d.bot.done,
    },
    remindMinutes: Number.isFinite(minutes) ? Math.min(240, Math.max(1, Math.round(minutes))) : 10,
    waitEnabled: c.waitEnabled === true,
    waitText: text(c.waitText, 500) || d.waitText,
  };
}

export function loadOrdersFromDisk(): void {
  if (!fs.existsSync(ordersFile)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(ordersFile, 'utf8')) as {
      orders?: OrderDoc[];
      config?: unknown;
    };
    orders = Array.isArray(raw.orders) ? raw.orders : [];
    config = normalizeOrderConfig(raw.config);
    console.log(`[Orders] Đã nạp ${orders.length} đơn hàng từ ổ cứng.`);
  } catch (err) {
    // Giữ lại bản hỏng để còn cứu, không để lần ghi sau đè mất
    fs.renameSync(ordersFile, `${ordersFile}.hong-${Date.now()}`);
    console.error('[Orders] File đơn hàng bị hỏng, đã cất riêng:', (err as Error).message);
  }
}

export const getOrdersSnapshot = (): { orders: OrderDoc[]; config: OrderConfig } => ({
  orders,
  config,
});

export function saveOrderConfig(raw: unknown): { config: OrderConfig } {
  config = normalizeOrderConfig(raw);
  save();
  return { config };
}

function requireOrder(id: string): OrderDoc {
  const order = orders.find((o) => o.id === id);
  if (!order) throw new Error('Đơn này không còn trong danh sách.');
  return order;
}

function touch(order: OrderDoc, patch: Partial<OrderDoc>): OrderDoc {
  Object.assign(order, patch, { updatedAt: Date.now() });
  save();
  return order;
}

const platformOf = (o: Pick<OrderDoc, 'platform'>): string => o.platform || 'telegram';

/** Tên nick đang có trong SUPER SONAI, rỗng = không còn nick này */
function nickName(platform: string, accountId: string): string {
  if (platform === 'telegram') return localVault.getById(accountId)?.nick || '';
  return outreachChannel(platform).nicks().find((n) => n.id === accountId)?.name || '';
}

/** Mã hồ sơ CRM của khách đặt đơn này */
export const orderCrmId = (o: OrderDoc): string =>
  `${platformOf(o) === 'telegram' ? '' : `${o.platform}:`}${o.accountId}__${o.chatId}`;

async function sayToCustomer(order: OrderDoc, message: string): Promise<void> {
  const platform = platformOf(order);
  if (platform === 'telegram') {
    await sendTelegramPost(order.accountId, order.chatId, {
      html: escapeHtml(message),
      attachments: [],
      linkPreview: false,
    });
    return;
  }
  // Trang nhắn theo mã khách, nằm sau dấu hai chấm cuối
  const chat = platform === 'page' ? order.chatId.slice(order.chatId.lastIndexOf(':') + 1) : order.chatId;
  await outreachChannel(platform).send(order.accountId, chat, message);
}

function addOrder(raw: Partial<OrderDoc> & Pick<OrderDoc, 'accountId' | 'chatId' | 'source'>): OrderDoc {
  const now = Date.now();
  const order: OrderDoc = {
    id: `don_${now}_${Math.random().toString(36).slice(2, 7)}`,
    platform: platformOf(raw),
    accountId: raw.accountId,
    accountNick: nickName(platformOf(raw), raw.accountId) || raw.accountId,
    chatId: raw.chatId,
    customerName: raw.customerName || 'bạn',
    item: raw.item || '',
    quantity: raw.quantity || '',
    address: raw.address || '',
    phone: raw.phone || '',
    supplierId: raw.supplierId || '',
    price: raw.price || '',
    note: raw.note || '',
    status: 'draft',
    step: raw.step || '',
    source: raw.source,
    askedAt: 0,
    remindedAt: 0,
    ...(raw.deliverAt ? { deliverAt: raw.deliverAt } : {}),
    createdAt: now,
    updatedAt: now,
  };
  orders.unshift(order);
  // Chỉ bỏ bớt đơn đã xong, đơn đang xử lý thì giữ dù danh sách dài
  for (let i = orders.length - 1; i >= 0 && orders.length > MAX_ORDERS; i--) {
    if (!OPEN.includes(orders[i].status) && !((orders[i].deliverAt || 0) > now)) orders.splice(i, 1);
  }
  save();
  return order;
}

/** Tạo mới hoặc sửa các ô thông tin. Trạng thái đổi qua actOnOrder */
export function upsertOrder(raw: Record<string, unknown>): { order: OrderDoc } {
  const patch: Partial<OrderDoc> = {};
  const limits = { customerName: 120, item: 200, quantity: 60, address: 300, phone: 60, supplierId: 60, price: 60, note: 600 };
  for (const [k, max] of Object.entries(limits) as [keyof typeof limits, number][]) {
    if (typeof raw[k] === 'string') patch[k] = text(raw[k], max);
  }
  const deliverAt = Number(raw.deliverAt);
  if (raw.deliverAt !== undefined) {
    if (!Number.isFinite(deliverAt) || deliverAt < 0) throw new Error('Giờ giao không hợp lệ.');
    // Chỉ xếp lịch thì bot vẫn hỏi khách tiếp
    if (raw.id && Object.keys(patch).length === 0) {
      return { order: touch(requireOrder(String(raw.id)), { deliverAt }) };
    }
    patch.deliverAt = deliverAt;
  }
  if (raw.id) {
    // Chủ nick đã nhảy vào sửa thì bot thôi hỏi khách
    return { order: touch(requireOrder(String(raw.id)), { ...patch, step: '' }) };
  }
  const platform = text(raw.platform, 20) || 'telegram';
  const accountId = text(raw.accountId, 80);
  const chatId = text(raw.chatId, 250);
  if (!accountId || !chatId) throw new Error('Thiếu nick hoặc khách của đơn này.');
  if (!nickName(platform, accountId)) throw new Error('Nick này không còn trong SUPER SONAI.');
  return { order: addOrder({ ...patch, platform, accountId, chatId, source: 'manual' }) };
}

const NEXT_STATUS = {
  asked: 'asking',
  in_stock: 'offered',
  out: 'out',
  confirm: 'confirmed',
  deliver: 'delivered',
  cancel: 'cancelled',
  reopen: 'draft',
} as const satisfies Record<string, OrderStatus>;
export type OrderAction = keyof typeof NEXT_STATUS;

const ALLOWED_FROM: Record<OrderAction, OrderStatus[]> = {
  asked: ['draft', 'asking', 'offered', 'out'],
  in_stock: ['draft', 'asking', 'offered', 'out'],
  out: ['draft', 'asking', 'offered'],
  confirm: ['offered'],
  deliver: ['confirmed'],
  cancel: OPEN,
  reopen: ['out', 'cancelled', 'confirmed', 'delivered'],
};
const sendingIds = new Set<string>();

/**
 * Đổi trạng thái đơn, kèm nhắn khách nếu có `message`. Nhắn lỗi thì trạng thái giữ nguyên, để không
 * có đơn ghi là đã báo khách mà khách chưa nhận được gì.
 */
export async function actOnOrder(
  id: string,
  action: OrderAction,
  opts: { message?: string; price?: string; supplierId?: string } = {},
  onManualSend: (accountId: string, chatId: string) => void = () => undefined
): Promise<{ order: OrderDoc }> {
  const order = requireOrder(id);
  if (!(action in NEXT_STATUS)) throw new Error('Thao tác với đơn không hợp lệ.');
  if (!ALLOWED_FROM[action].includes(order.status)) {
    throw new Error('Đơn đã đổi trạng thái ở nơi khác, hãy tải lại.');
  }
  if (sendingIds.has(id)) throw new Error('Đang nhắn khách của đơn này, chờ một chút.');
  const message = text(opts.message, 3500);
  if (message) {
    sendingIds.add(id);
    try {
      if (platformOf(order) === 'telegram') onManualSend(order.accountId, order.chatId);
      await sendingAs('order', () => sayToCustomer(order, message));
    } finally {
      sendingIds.delete(id);
    }
  }
  return {
    order: touch(order, {
      status: NEXT_STATUS[action],
      step: '',
      ...(typeof opts.price === 'string' ? { price: text(opts.price, 60) } : {}),
      ...(typeof opts.supplierId === 'string' ? { supplierId: text(opts.supplierId, 60) } : {}),
      ...(action === 'asked' ? { askedAt: Date.now(), remindedAt: 0 } : {}),
    }),
  };
}

export function deleteOrder(id: string): { deleted: boolean } {
  const before = orders.length;
  orders = orders.filter((o) => o.id !== id);
  if (orders.length !== before) save();
  return { deleted: orders.length !== before };
}

// ───────────── Bot hỏi khách ─────────────

const botOn = (accountId: string): boolean =>
  config.bot.enabled && config.bot.accountIds.includes(accountId);

function collecting(accountId: string, chatId: string): OrderDoc | undefined {
  return orders.find(
    (o) =>
      o.step &&
      o.status === 'draft' &&
      o.accountId === accountId &&
      o.chatId === chatId &&
      Date.now() - o.updatedAt < COLLECT_TTL_MS
  );
}

/** Tin bot vừa gửi, để không nhầm với tin chủ nick rep tay */
const botMsgIds: number[] = [];
const botSending = new Set<string>();
const keyOf = (accountId: string, chatId: string) => `${accountId}__${chatId}`;

export const isOrderBotMessage = (accountId: string, chatId: string, msgId?: number): boolean =>
  msgId !== undefined && (botMsgIds.includes(msgId) || botSending.has(keyOf(accountId, chatId)));

async function botSay(order: OrderDoc, tpl: string, stillWanted = () => true): Promise<void> {
  const key = keyOf(order.accountId, order.chatId);
  await new Promise((r) => setTimeout(r, BOT_DELAY_MS));
  if (!stillWanted()) return;
  botSending.add(key);
  try {
    const res = await sendingAs('order', () =>
      sendTelegramPost(order.accountId, order.chatId, {
        html: escapeHtml(fill(tpl, order)),
        attachments: [],
        linkPreview: false,
      })
    );
    botMsgIds.push(...(res.messageIds || []));
    botMsgIds.splice(0, Math.max(0, botMsgIds.length - 500));
  } finally {
    botSending.delete(key);
  }
}

function alertOwner(order: OrderDoc, title: string): void {
  void dispatchPushNotification({
    title,
    body: [`${order.customerName}: ${order.item}`, order.quantity].filter(Boolean).join(', '),
    fcmTag: `order-${order.id}`,
    conversationId: keyOf(order.accountId, order.chatId),
    accountId: order.accountId,
    accountNick: order.accountNick,
    url: `/orders?id=${encodeURIComponent(order.id)}`,
  });
}

/** Chủ nick tự nhắn cho khách này: bot thôi hỏi */
export function stopCollecting(accountId: string, chatId: string): void {
  const order = collecting(accountId, chatId);
  if (order) touch(order, { step: '' });
}

export interface OrderIncoming {
  accountId: string;
  chatId: string;
  text: string;
  isQuestion: boolean;
  isClosing: boolean;
  /**
   * Xin quyền trả lời thay phần Tự động trả lời. null = không được (nick đang tắt tự động, khách nằm
   * trong danh sách ngoại lệ, chủ nick vừa rep tay...).
   */
  claim(starting: boolean): Promise<{ peerName: string } | null>;
}

const queues = new Map<string, Promise<unknown>>();

/** true = bot đơn hàng đã lo tin này, phần Tự động trả lời không cần làm gì nữa */
export function handleOrderIncoming(msg: OrderIncoming): Promise<boolean> {
  if (!botOn(msg.accountId)) return Promise.resolve(false);
  // Khách nhắn dồn nhiều tin thì xử lý lần lượt, không là hỏi trùng câu
  const key = keyOf(msg.accountId, msg.chatId);
  const run = (queues.get(key) || Promise.resolve()).then(() => processIncoming(msg));
  const tail = run.catch(() => undefined).then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  queues.set(key, tail);
  return run;
}

async function processIncoming(msg: OrderIncoming): Promise<boolean> {
  const order = collecting(msg.accountId, msg.chatId);
  return order ? continueOrder(order, msg) : startOrder(msg);
}

async function startOrder(msg: OrderIncoming): Promise<boolean> {
  if (!msg.isQuestion) return false;
  // Đang có đơn dở với khách này thì để chủ nick trả lời, không mở thêm đơn chồng lên
  const busy = orders.some(
    (o) => OPEN.includes(o.status) && o.accountId === msg.accountId && o.chatId === msg.chatId
  );
  if (busy) return false;
  const who = await msg.claim(true);
  if (!who) return false;
  const order = addOrder({
    accountId: msg.accountId,
    chatId: msg.chatId,
    customerName: who.peerName,
    item: guessItem(msg.text),
    phone: findPhone(msg.text),
    step: 'quantity',
    source: 'bot',
  });
  alertOwner(order, 'Khách mới hỏi hàng');
  await ask(order, config.bot.askQuantity);
  return true;
}

async function continueOrder(order: OrderDoc, msg: OrderIncoming): Promise<boolean> {
  const step = order.step;
  const answer =
    msg.isQuestion || (msg.isClosing && !/\d/.test(msg.text))
      ? null
      : readAnswer(step, msg.text, order);
  if (!answer) {
    // Khách hỏi chuyện khác hoặc đổi ý: trả lại cho người thật
    touch(order, { step: '' });
    alertOwner(order, 'Khách cần bạn trả lời');
    return false;
  }
  if (!(await msg.claim(false))) {
    touch(order, { step: '' });
    return false;
  }
  const next = nextStep(answer);
  touch(order, {
    quantity: answer.quantity,
    address: answer.address,
    phone: answer.phone,
    step: next,
    remindedAt: 0,
  });
  if (next) await ask(order, next === 'address' ? config.bot.askAddress : config.bot.askPhone);
  else {
    alertOwner(order, 'Đơn đủ thông tin, hỏi NCC đi');
    await ask(order, config.bot.done);
  }
  return true;
}

async function ask(order: OrderDoc, tpl: string): Promise<void> {
  try {
    await botSay(order, tpl);
  } catch (err) {
    console.warn(`[Orders][${order.accountNick}] Bot không nhắn được khách:`, (err as Error).message);
    touch(order, { step: '' });
    alertOwner(order, 'Bot không nhắn được khách, bạn vào trả lời nhé');
  }
}

// ───────────── Nhắc khi chờ lâu ─────────────

function tellDelivery(o: OrderDoc, now: number): void {
  const at = o.deliverAt || 0;
  if (!at || o.deliverTold === at || now < at - DELIVER_SOON_MS) return;
  if (!OPEN.includes(o.status) && o.status !== 'confirmed') return;
  o.deliverTold = at;
  save();
  // Giờ đã qua lâu, ví dụ điện thoại vừa bật lại, thì báo nữa cũng vô ích
  if (now - at > 3600_000) return;
  const d = new Date(at);
  const clock = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  alertOwner(o, at > now ? `Giao đơn lúc ${clock}` : 'Tới giờ giao đơn');
}

export async function checkOrders(now = Date.now()): Promise<void> {
  if (checking) return;
  checking = true;
  try {
    const limit = config.remindMinutes * 60_000;
    for (const o of orders) {
      tellDelivery(o, now);
      if (o.remindedAt) continue;
      const waitingNcc = o.status === 'asking' && now - o.askedAt >= limit;
      const notAskedYet =
        o.status === 'draft' && o.source === 'bot' && !o.step && now - o.updatedAt >= limit;
      if (!waitingNcc && !notAskedYet) continue;
      // Máy vừa tắt lâu bật lại thì đơn quá cũ, nhắc nữa cũng vô ích
      const stale = now - (waitingNcc ? o.askedAt : o.updatedAt) > 24 * 3600_000;
      o.remindedAt = now;
      save();
      if (stale) continue;
      alertOwner(o, waitingNcc ? `NCC chưa trả lời sau ${config.remindMinutes} phút` : 'Đơn chưa hỏi NCC');
      if (waitingNcc && config.waitEnabled && botOn(o.accountId)) {
        await botSay(o, config.waitText, () => o.status === 'asking').catch((err) =>
          console.warn('[Orders] Không gửi được tin xin chờ:', (err as Error).message)
        );
      }
    }
  } finally {
    checking = false;
  }
}

export function startOrderReminders(): void {
  if (timer) return;
  timer = setInterval(() => {
    checkOrders().catch((err) => console.warn('[Orders] Lỗi nhắc đơn:', (err as Error).message));
  }, CHECK_MS);
}

export function stopOrderReminders(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
