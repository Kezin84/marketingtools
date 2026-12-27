import { ref } from 'vue';

/**
 * Đi thẳng từ trình duyệt tới điện thoại qua Tailscale, khỏi vòng qua Cloudflare.
 * Chỉ dùng cho gửi tin và tải tệp. Không tới được thì mọi thứ tự về đường cũ.
 */
interface Route {
  url: string;
  /** Khóa để điện thoại chứng minh đúng là nó trước khi mình gửi phiên đăng nhập */
  key: string;
}

const ON_KEY = 'telehub_direct';
const CHECK_MS = 20_000;
/** Kiểm tra lâu hơn chừng này rồi thì thử lại trước khi gửi, mất vài phần nghìn giây */
const FRESH_MS = 5_000;
const CHECK_TIMEOUT_MS = 1_500;
/** Lần đầu trình duyệt hỏi xin phép, chờ người dùng bấm */
const ASK_TIMEOUT_MS = 60_000;
/** Dải địa chỉ riêng của Tailscale */
const TAILSCALE = /^http:\/\/100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}:\d+$/;
const SENDS = /\/(send|send-attachment|commands|media\/upload)$/;

export const directOn = ref(localStorage.getItem(ON_KEY) === '1');
/** Mấy phần nghìn giây thì tới điện thoại, null = đang không đi thẳng được */
export const directMs = ref<number | null>(null);

let route: Route | null = null;
let load: (() => Promise<Route>) | null = null;
let timer = 0;
let checkedAt = 0;

const hex = (data: ArrayBuffer): string =>
  [...new Uint8Array(data)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function sign(key: string, text: string): Promise<string> {
  const bytes = new TextEncoder();
  const secret = await crypto.subtle.importKey(
    'raw',
    bytes.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return hex(await crypto.subtle.sign('HMAC', secret, bytes.encode(text)));
}

async function check(timeoutMs = CHECK_TIMEOUT_MS): Promise<void> {
  try {
    route ||= load ? await load() : null;
    if (!route || !TAILSCALE.test(route.url)) throw new Error('Điện thoại chưa bật Tailscale');
    const nonce = crypto.randomUUID();
    const began = performance.now();
    const res = await fetch(`${route.url}/api/direct/check?n=${nonce}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    const took = performance.now() - began;
    const { proof } = (await res.json()) as { proof?: string };
    if (proof !== (await sign(route.key, nonce))) {
      route = null; // worker vừa khởi động lại thì khóa đã đổi
      throw new Error('Không đúng điện thoại đang chạy SUPER SONAI');
    }
    checkedAt = Date.now();
    directMs.value = Math.max(1, Math.round(took));
  } catch (err) {
    directMs.value = null;
    throw err;
  }
}

function keepChecking(): void {
  window.clearInterval(timer);
  timer = window.setInterval(() => {
    if (!document.hidden) void check().catch(() => undefined);
  }, CHECK_MS);
}

/** Gọi một lần lúc đã đăng nhập. loadRoute hỏi địa chỉ qua đường cũ. */
export function startDirect(loadRoute: () => Promise<Route>): void {
  load = loadRoute;
  if (!directOn.value) return;
  void check().catch(() => undefined);
  keepChecking();
}

export async function turnDirectOn(): Promise<void> {
  await check(ASK_TIMEOUT_MS);
  directOn.value = true;
  localStorage.setItem(ON_KEY, '1');
  keepChecking();
}

export function turnDirectOff(): void {
  window.clearInterval(timer);
  directOn.value = false;
  directMs.value = null;
  route = null;
  localStorage.removeItem(ON_KEY);
}

/** Đổi sang đường thẳng nếu đang tới được */
export async function viaDirect(url: string): Promise<string> {
  if (!directOn.value || directMs.value === null) return url;
  const { origin, pathname } = new URL(url, window.location.href);
  if (!SENDS.test(pathname)) return url;
  // Vừa rời khỏi nhà thì biết ngay ở đây, khỏi gửi hụt
  if (Date.now() - checkedAt > FRESH_MS) await check().catch(() => undefined);
  return directMs.value === null || !route ? url : url.replace(origin, route.url);
}

/** Đường thẳng vừa hỏng thì các lần sau đi đường cũ cho tới khi kiểm tra lại được */
export function directBroken(): void {
  directMs.value = null;
}
