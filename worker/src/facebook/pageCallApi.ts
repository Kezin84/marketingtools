import crypto from 'node:crypto';
import express, { Router } from 'express';
import { graph, FacebookError } from './graphClient';
import { guarded, requirePage } from './facebookService';
import { getFacebookState, updateFacebookState } from './facebookStore';

/**
 * Gọi điện cho khách của Trang bằng Messenger Calling API chính thức của Meta. Tiếng và hình đi thẳng giữa
 * trình duyệt và Meta. Meta báo cuộc gọi đến, bên kia nghe hay tắt máy bằng cách gọi vào địa chỉ web của app.
 */
export const PAGE_HOOK_PATH = '/api/facebook-hook';
const FIELDS = ['calls', 'call_permission_reply'];
const FEATURE = 'messenger_api_calling';
const NOT_ALLOWED = 2018389;
const CALL_GONE = [2018390, 2018395, 2018396];

export type PageCallEvent = { page: string } & (
  | { kind: 'connect'; call: string; customer: string; out: boolean; at: number }
  | { kind: 'status'; call: string; status: string }
  | { kind: 'update'; call: string; version: number; sdp: string }
  | { kind: 'end'; call: string }
  | { kind: 'permission'; customer: string; approved: boolean }
);

/** Lời mời hoặc trả lời nối tiếng, hình. Rỗng = Meta không gửi. */
export interface CallSession {
  answer: string;
  /** Meta muốn đổi tiếp ngay sau câu trả lời */
  next: string;
}
export interface CallTrack {
  msid: string;
  kind: 'audio' | 'video';
  on: boolean;
}

type Json = Record<string, unknown>;
const asJson = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const text = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
/** Meta ghi giờ bằng giây */
const timeOf = (v: unknown): number => {
  const n = Number(v) || 0;
  return n < 1e12 ? n * 1000 : n;
};

/** Tài liệu của Meta chỗ ghi là chữ, chỗ ghi là {sdp_type, sdp} */
function sdpOf(v: unknown): string {
  if (typeof v !== 'string') return text(asJson(v).sdp);
  if (!v.trimStart().startsWith('{')) return v;
  try {
    return text(asJson(JSON.parse(v)).sdp);
  } catch {
    return '';
  }
}
function sessionOf(res: Json): CallSession {
  const s = asJson(res.session);
  return {
    answer: sdpOf(s.sdp_response ?? res.sdp_response),
    next: sdpOf(s.sdp_renegotiation ?? res.sdp_renegotiation),
  };
}

function explain(err: unknown): Error {
  if (!(err instanceof FacebookError)) return err as Error;
  const is = (code: number): boolean => err.code === code || err.subcode === code;
  if (is(NOT_ALLOWED)) return new Error('Meta chưa mở tính năng gọi điện cho Trang này');
  if (CALL_GONE.some(is)) return new Error('Cuộc gọi đã kết thúc');
  if (/audio calling is not enabled/i.test(err.message)) {
    return new Error(
      'Trang chưa bật gọi thoại. Mở Meta Business Suite, vào phần cài đặt cuộc gọi của Trang để bật trước.'
    );
  }
  return err;
}

async function ask<T = Json>(
  pageId: string,
  path: string,
  opts: { method?: 'GET' | 'POST' | 'DELETE'; params?: Record<string, string>; body?: Json } = {}
): Promise<T> {
  const page = requirePage(pageId);
  try {
    return await guarded(() =>
      graph<T>(`${pageId}/${path}`, {
        token: page.token,
        appSecret: getFacebookState().appSecret,
        usageFor: pageId,
        ...opts,
      })
    );
  } catch (err) {
    throw explain(err);
  }
}
const callAction = (pageId: string, body: Json): Promise<Json> =>
  ask(pageId, 'calls', { method: 'POST', body: { platform: 'messenger', ...body } });
const offer = (sdp: string): Json => ({ sdp_type: 'offer', sdp });

export const canPageCall = (pageId: string): boolean =>
  getFacebookState().pages.some((p) => p.id === pageId && p.enabled && p.calls === true);

export async function connectPageCall(
  pageId: string,
  customer: string,
  sdp: string
): Promise<CallSession & { call: string }> {
  const res = await callAction(pageId, { to: customer, action: 'connect', session: offer(sdp) });
  const call = text(res.id) || text(res.call_id);
  if (!call) throw new Error('Meta chưa nhận cuộc gọi này, thử lại');
  return { ...sessionOf(res), call };
}

export const acceptPageCall = async (
  pageId: string,
  call: string,
  sdp: string
): Promise<CallSession> =>
  sessionOf(await callAction(pageId, { call_id: call, action: 'accept', session: offer(sdp) }));

export async function updatePageCall(
  pageId: string,
  call: string,
  change: { version: number; tracks: CallTrack[]; sdp?: string }
): Promise<CallSession> {
  const res = await callAction(pageId, {
    call_id: call,
    action: 'media_update',
    from_version: String(change.version),
    to_version: String(change.version + 1),
    tracks: change.tracks.map((t) => ({
      msid: t.msid,
      label: t.kind === 'audio' ? 'DEFAULT_AUDIO' : 'DEFAULT_VIDEO',
      status: t.on ? 'ENABLED' : 'DISABLED',
    })),
    ...(change.sdp ? { session: offer(change.sdp) } : {}),
  });
  return sessionOf(res);
}

export const endPageCall = (
  pageId: string,
  call: string,
  action: 'reject' | 'terminate'
): Promise<Json> => callAction(pageId, { call_id: call, action });

/** Meta chỉ cho Trang gọi khách đã đồng ý */
export async function callPermission(
  pageId: string,
  customer: string
): Promise<{ granted: boolean; canCall: boolean; canAsk: boolean }> {
  const res = await ask<{
    permission?: { status?: string };
    actions?: Array<{ action_name?: string; can_perform?: boolean; can_perform_action?: boolean }>;
  }>(pageId, 'messenger_call_permissions', { params: { psid: customer } });
  const can = (name: string): boolean => {
    const a = (res.actions || []).find((x) => x.action_name === name);
    return a?.can_perform === true || a?.can_perform_action === true;
  };
  return {
    granted: res.permission?.status === 'has_permission',
    canCall: can('start_call'),
    canAsk: can('send_call_permission_request'),
  };
}

/** Khách nhận một tin có hai nút Đồng ý, Từ chối */
export const askCallPermission = (pageId: string, customer: string): Promise<Json> =>
  ask(pageId, 'messages', {
    method: 'POST',
    body: {
      recipient: { id: customer },
      message: { attachment: { type: 'template', payload: { template_type: 'calling_optin' } } },
    },
  });

// ---- Bật, tắt cho từng Trang ----

const mark = (pageId: string, calls: boolean): void =>
  void updateFacebookState({
    pages: getFacebookState().pages.map((p) => (p.id === pageId ? { ...p, calls } : p)),
  });

const hookToken = (): string => {
  const { appSecret } = getFacebookState();
  return appSecret
    ? crypto.createHmac('sha256', appSecret).update('supersonai-page-calls').digest('hex')
    : '';
};

/** Chỉ Meta biết App Secret nên chỉ Meta ký được tin báo */
function hookUrl(base: string): string {
  let url: URL;
  try {
    url = new URL(PAGE_HOOK_PATH, base);
  } catch {
    throw new Error('Địa chỉ web không hợp lệ');
  }
  if (url.protocol !== 'https:') {
    throw new Error('Phải mở SUPER SONAI bằng địa chỉ web chính (https) thì mới bật được gọi điện');
  }
  return url.toString();
}

async function subscribeApp(base: string): Promise<void> {
  const { appId, appSecret } = getFacebookState();
  if (!appId || !appSecret) throw new Error('Chưa nhập App ID và App Secret');
  const app = { token: `${appId}|${appSecret}`, appSecret };
  const url = hookUrl(base);
  const res = await graph<{
    data?: Array<{
      object?: string;
      callback_url?: string;
      fields?: Array<{ name?: string } | string>;
    }>;
  }>(`${appId}/subscriptions`, app);
  const now = (res.data || []).find((s) => s.object === 'page');
  const fields = (now?.fields || []).map((f) => (typeof f === 'string' ? f : f.name || ''));
  if (now?.callback_url === url && FIELDS.every((f) => fields.includes(f))) return;
  if (now?.callback_url && !now.callback_url.endsWith(PAGE_HOOK_PATH)) {
    throw new Error(
      `App Meta này đang gửi tin báo của Trang về ${new URL(now.callback_url).hostname}. Bật ở đây sẽ làm chỗ đó mất tin báo, nên SUPER SONAI không tự đổi.`
    );
  }
  try {
    // Meta gọi thử vào địa chỉ này ngay lúc lưu
    await graph(`${appId}/subscriptions`, {
      ...app,
      method: 'POST',
      body: {
        object: 'page',
        callback_url: url,
        verify_token: hookToken(),
        include_values: true,
        fields: [...new Set([...fields, ...FIELDS])].filter(Boolean).join(','),
      },
    });
  } catch (err) {
    throw new Error(`Meta chưa gọi được vào ${url}. ${(err as Error).message}`);
  }
}

async function pageFields(pageId: string): Promise<string[]> {
  const res = await ask<{ data?: Array<{ id?: string; subscribed_fields?: string[] }> }>(
    pageId,
    'subscribed_apps'
  );
  const { appId } = getFacebookState();
  return (res.data || []).find((a) => a.id === appId)?.subscribed_fields || [];
}
async function setPageFields(pageId: string, fields: string[]): Promise<void> {
  await ask(
    pageId,
    'subscribed_apps',
    fields.length
      ? { method: 'POST', body: { subscribed_fields: fields.join(',') } }
      : { method: 'DELETE' }
  );
}
/** META = đổ chuông ở Meta Business Suite, PARTNERS = đổ chuông ở app này */
const ringAt = (pageId: string, target: 'META' | 'PARTNERS'): Promise<Json> =>
  ask(pageId, 'messenger_call_settings', {
    method: 'POST',
    body: { call_routing: { ring_target: target } },
  });

export async function setPageCalls(pageId: string, on: boolean, base: string): Promise<void> {
  requirePage(pageId);
  if (!on) {
    // Trả chuông về Meta trước, để khách gọi vẫn có người nghe
    await ringAt(pageId, 'META');
    mark(pageId, false);
    const rest = (await pageFields(pageId)).filter((f) => !FIELDS.includes(f));
    await setPageFields(pageId, rest);
    return;
  }
  const res = await ask<{ data?: Array<{ feature?: string; status?: string }> }>(
    pageId,
    'business_messaging_feature_status',
    { method: 'POST', body: { features: [{ feature: FEATURE }] } }
  );
  const status = (res.data || []).find((f) => f.feature === FEATURE)?.status || '';
  if (status.toLowerCase() !== 'enabled') {
    throw new Error('Meta chưa mở tính năng gọi điện cho Trang này');
  }
  await subscribeApp(base);
  await setPageFields(pageId, [...new Set([...(await pageFields(pageId)), ...FIELDS])]);
  await ringAt(pageId, 'PARTNERS');
  mark(pageId, true);
}

/** Sắp thôi dùng các Trang này: trả chuông về Meta để khách gọi vẫn có người nghe */
export async function releasePageCalls(keep: string[] = []): Promise<void> {
  const leaving = getFacebookState().pages.filter((p) => canPageCall(p.id) && !keep.includes(p.id));
  for (const p of leaving) {
    await setPageCalls(p.id, false, '').catch((err: Error) => {
      mark(p.id, false);
      console.warn(`[Call][page] ${p.name}: chưa trả chuông về Meta được: ${err.message}`);
    });
  }
}

// ---- Tin báo của Meta ----

let listener: ((ev: PageCallEvent) => void) | null = null;
export const setPageCallListener = (fn: (ev: PageCallEvent) => void): void => {
  listener = fn;
};

export function readPageCallEvents(raw: unknown): PageCallEvent[] {
  const body = asJson(raw);
  if (body.object !== 'page' || !Array.isArray(body.entry)) return [];
  const out: PageCallEvent[] = [];
  for (const entry of body.entry.map(asJson)) {
    const page = text(entry.id) || text(asJson(entry.recipient).id);
    for (const c of (Array.isArray(entry.calls) ? entry.calls : []).map(asJson)) {
      const call = text(c.id);
      if (!call) continue;
      const base = { page, call };
      if (c.event === 'connect') {
        const byPage = c.call_direction === 'business_initiated';
        const customer = [text(c.from), text(c.to)].find((id) => id && id !== page) || '';
        out.push({ ...base, kind: 'connect', customer, out: byPage, at: timeOf(c.timestamp) });
      } else if (c.event === 'call_status') {
        out.push({ ...base, kind: 'status', status: text(c.call_status).toLowerCase() });
      } else if (c.event === 'media_update') {
        const s = asJson(c.session);
        const sdp = sdpOf(s.sdp_renegotiation);
        out.push({ ...base, kind: 'update', version: Number(s.version) || 0, sdp });
      } else if (c.event === 'terminate') out.push({ ...base, kind: 'end' });
    }
    const inner = Array.isArray(entry.messaging) ? entry.messaging.map(asJson) : [];
    for (const m of [entry, ...inner]) {
      if (!m.call_permission_reply) continue;
      const customer = text(asJson(m.sender).id);
      const approved = asJson(m.call_permission_reply).response === 'approve';
      out.push({
        page: page || text(asJson(m.recipient).id),
        kind: 'permission',
        customer,
        approved,
      });
    }
  }
  return out;
}

const same = (a: string, b: string): boolean => {
  const [x, y] = [a, b].map((v) => crypto.createHash('sha256').update(v).digest());
  return crypto.timingSafeEqual(x, y);
};

/** Meta gọi vào đây nên không có phiên đăng nhập, thay bằng chữ ký của Meta */
export function createPageHookRouter(): Router {
  const router = Router();
  router.get('/', (req, res) => {
    const token = hookToken();
    const challenge = text(req.query['hub.challenge']);
    if (
      req.query['hub.mode'] === 'subscribe' &&
      token &&
      same(text(req.query['hub.verify_token']), token) &&
      /^[\w.-]{1,200}$/.test(challenge)
    ) {
      res.type('text/plain').send(challenge);
    } else res.sendStatus(403);
  });
  router.post('/', express.raw({ type: () => true, limit: '1mb' }), (req, res) => {
    const { appSecret } = getFacebookState();
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const sign = appSecret && crypto.createHmac('sha256', appSecret).update(body).digest('hex');
    if (!sign || !same(text(req.headers['x-hub-signature-256']), `sha256=${sign}`)) {
      res.sendStatus(403);
      return;
    }
    // Trả lời ngay, chậm quá là Meta gửi lại
    res.sendStatus(200);
    try {
      for (const ev of readPageCallEvents(JSON.parse(body.toString('utf8')))) {
        if (canPageCall(ev.page)) listener?.(ev);
      }
    } catch (err) {
      console.warn('[Call][page] Không đọc được tin báo của Meta:', (err as Error).message);
    }
  });
  return router;
}
