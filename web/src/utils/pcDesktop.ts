import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { deviceName, pcDesktopApi } from '@/utils/pcDesktopApi';

/** Một phần hình vừa đổi trên màn hình máy tính */
export interface DeskTile {
  x: number;
  y: number;
  pic: Blob;
}
export interface DeskFrame {
  w: number;
  h: number;
  tiles: DeskTile[];
}
export interface DeskCursor {
  x: number;
  y: number;
  /** Hình con trỏ theo tên của CSS */
  look: string;
}
export type DeskEnd =
  'token' | 'off' | 'pin' | 'wait' | 'changed' | 'taken' | 'kicked' | 'locked' | 'failed' | 'left';

/** Số màn hình có nghĩa là xem mọi màn cùng lúc, khớp với desktop-helper.cs */
export const ALL_SCREENS = 15;
const SCREEN_KEY = 'supersonai_desktop_screen';
/** Màn đang chọn, nhớ cho lần sau và dùng chung giữa trang với màn hình điều khiển */
const chosen = ref(Number(localStorage.getItem(SCREEN_KEY)) || 0);
export const screenName = (n: number): string =>
  n === ALL_SCREENS ? 'Tất cả màn' : `Màn ${n + 1}`;
/** Máy có count màn hình thì chọn được những gì, và đang chọn cái nào */
export function useScreenChoice(count: () => number) {
  const store = usePcBrowserStore();
  const list = computed(() => {
    const each = Array.from({ length: Math.max(1, count()) }, (_, i) => i);
    return store.canAll && each.length > 1 ? [...each, ALL_SCREENS] : each;
  });
  /** Chưa biết có mấy màn thì cứ tin lựa chọn lần trước */
  const now = computed(() => {
    if (chosen.value === ALL_SCREENS && !store.canAll) return 0;
    return count() && !list.value.includes(chosen.value) ? 0 : chosen.value;
  });
  function pick(n: number): void {
    chosen.value = n;
    localStorage.setItem(SCREEN_KEY, String(n));
  }
  const next = (): number => list.value[(list.value.indexOf(now.value) + 1) % list.value.length]!;
  return { list, now, pick, next };
}

const LOOKS = [
  'default',
  'text',
  'pointer',
  'wait',
  'crosshair',
  'ns-resize',
  'ew-resize',
  'nwse-resize',
  'nesw-resize',
  'move',
  'not-allowed',
  'progress',
];

/** Nối tới máy tính, nhận hình và gửi chuột, phím. */
export function useDesktop(paint: (f: DeskFrame) => Promise<void>) {
  const store = usePcBrowserStore();
  const state = ref<'pin' | 'joining' | 'on' | 'end'>('joining');
  /** Lời báo dưới ô nhập mã PIN */
  const pinNote = ref('');
  /** Nhập sai nhiều quá, tới lúc này mới được nhập tiếp */
  const pinWait = ref(0);
  /** Chỉ nhớ tới khi rời màn hình điều khiển, để rớt mạng nối lại khỏi hỏi lần nữa */
  let pin = '';
  let tried = false;
  const end = ref<{ why: DeskEnd; text: string } | null>(null);
  const lost = ref(false);
  const name = ref('');
  const screens = shallowRef<number[][]>([]);
  /** Màn đã xin lúc nối, để biết trong lúc chờ có đổi sang màn khác không */
  let asked = 0;
  const choice = useScreenChoice(() => screens.value.length);
  const screen = choice.now;
  /** Kích thước thật của màn hình đang xem */
  const size = ref({ w: 0, h: 0 });
  const cursor = ref<DeskCursor>({ x: 0, y: 0, look: 'default' });
  /** Cửa sổ đang mở chạy quyền quản trị, Windows không cho bấm vào từ xa */
  const admin = ref(false);
  /** Windows đang hỏi quyền hoặc đang khoá màn hình */
  const blocked = ref(false);
  const low = ref(false);

  let link: WebSocket | null = null;
  let gone = false;
  let retry = 0;
  let openedAt = 0;
  let heardAt = 0;
  let painting: Promise<void> = Promise.resolve();
  let onCopied: ((text: string | null) => void) | null = null;
  let onShot: ((ok: boolean) => void) | null = null;

  const look = (): { quality: number; scale: number } =>
    low.value ? { quality: 45, scale: 60 } : { quality: 72, scale: 100 };
  function say(...line: unknown[]): boolean {
    if (link?.readyState !== WebSocket.OPEN || state.value !== 'on') return false;
    link.send(JSON.stringify(line));
    return true;
  }

  function onFrame(data: ArrayBuffer): void {
    const v = new DataView(data);
    const flags = v.getUint8(0);
    // Hình của màn hình trước khi đổi thì bỏ
    const same = v.getUint8(14) === screen.value;
    const tiles: DeskTile[] = [];
    let at = 17;
    for (let n = v.getUint16(15, true); n > 0; n--) {
      const bytes = v.getUint32(at + 8, true);
      const pic = new Blob([new Uint8Array(data, at + 12, bytes)], { type: 'image/jpeg' });
      tiles.push({ x: v.getUint16(at, true), y: v.getUint16(at + 2, true), pic });
      at += 12 + bytes;
    }
    const mine = link;
    painting = painting.then(async () => {
      if (mine !== link || gone) return;
      if (same) {
        const [w, h] = [v.getUint16(5, true), v.getUint16(7, true)];
        if (w !== size.value.w || h !== size.value.h) size.value = { w, h };
        admin.value = Boolean(flags & 2);
        cursor.value = {
          x: v.getInt16(9, true),
          y: v.getInt16(11, true),
          look: LOOKS[v.getUint8(13)] || 'default',
        };
        if (tiles.length)
          await paint({ w: v.getUint16(1, true), h: v.getUint16(3, true), tiles }).catch(
            () => undefined
          );
      }
      say('ack');
    });
  }
  function onText(msg: Record<string, unknown>): void {
    if (msg.t === 'ready') {
      tried = false;
      pinNote.value = '';
      pcDesktopApi.usePass(String(msg.pass || ''));
      name.value = String(msg.name || '');
      state.value = 'on';
      lost.value = false;
      if (screen.value !== asked) view();
    } else if (msg.t === 'screens') {
      screens.value = msg.list as number[][];
    } else if (msg.t === 'blocked') blocked.value = Boolean(msg.on);
    else if (msg.t === 'copied') {
      onCopied?.(msg.text as string | null);
      onCopied = null;
    } else if (msg.t === 'shot') onShot?.(Boolean(msg.ok));
    else if (msg.t === 'end' && ['pin', 'wait', 'changed'].includes(String(msg.why))) {
      pin = '';
      pcDesktopApi.usePass('');
      state.value = 'pin';
      if (msg.why === 'wait') {
        pinWait.value = Date.now() + Number(msg.seconds) * 1000;
        pinNote.value = '';
      } else if (msg.why === 'changed') pinNote.value = 'Mã PIN vừa được đổi, nhập mã mới';
      else if (!tried) pinNote.value = '';
      else pinNote.value = `Mã PIN chưa đúng, còn ${Number(msg.left)} lần`;
    } else if (msg.t === 'end') {
      end.value = { why: msg.why as DeskEnd, text: String(msg.text || '') };
      state.value = 'end';
    }
  }

  function open(): void {
    window.clearTimeout(retry);
    drop();
    end.value = null;
    blocked.value = false;
    if (store.canPin && !pin && !pcDesktopApi.pass()) {
      state.value = 'pin';
      return;
    }
    state.value = 'joining';
    let mine: WebSocket;
    try {
      mine = new WebSocket(pcDesktopApi.liveUrl(store.conn));
    } catch {
      lost.value = true;
      return;
    }
    link = mine;
    openedAt = heardAt = Date.now();
    mine.binaryType = 'arraybuffer';
    mine.onopen = () => {
      asked = screen.value;
      mine.send(
        JSON.stringify({
          token: store.conn.token.trim(),
          pin,
          pass: pcDesktopApi.pass(),
          who: deviceName(),
          screen: screen.value,
          ...look(),
        })
      );
    };
    mine.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
      if (mine !== link) return;
      heardAt = Date.now();
      if (typeof e.data === 'string') onText(JSON.parse(e.data) as Record<string, unknown>);
      else onFrame(e.data);
    };
    mine.onclose = () => mine === link && rejoin();
  }
  function enter(code: string): void {
    pin = code;
    tried = true;
    pinNote.value = '';
    open();
  }
  function rejoin(): void {
    drop();
    if (gone || state.value === 'end' || state.value === 'pin' || document.hidden) return;
    lost.value = true;
    state.value = 'joining';
    // Nối được một lúc rồi mới rớt thì thử lại ngay, rớt liên tục thì thưa ra
    retry = window.setTimeout(open, Date.now() - openedAt > 5_000 ? 300 : 2_000);
  }
  function drop(): void {
    const old = link;
    link = null;
    old?.close();
  }
  function show(n: number): void {
    if (n !== screen.value) choice.pick(n);
    else view();
  }
  function view(): void {
    say('view', screen.value, look().quality, look().scale);
  }
  // Đổi vì bấm chọn, vì màn đang xem bị rút ra, hay vì giờ mới biết máy xem được tất cả màn
  watch(screen, view, { flush: 'sync' });
  function setLow(on: boolean): void {
    low.value = on;
    show(screen.value);
  }
  /** Chép phần đang chọn trên máy tính. null: không có gì được chép, '' : chép thứ không phải chữ */
  function copy(key: number): Promise<string | null> {
    onCopied?.(null);
    return new Promise((resolve) => {
      onCopied = resolve;
      if (!say('copy', key)) resolve(null);
      window.setTimeout(() => resolve(null), 4_000);
    });
  }

  /** Chụp màn đang xem vào bộ nhớ tạm của máy tính */
  function shot(): Promise<boolean> {
    return new Promise((resolve) => {
      onShot = resolve;
      if (!say('shot')) resolve(false);
      window.setTimeout(() => resolve(false), 5_000);
    });
  }

  // Cất web đi thì nhả phím ngay, nửa phút không quay lại thì thôi điều khiển
  let away = 0;
  function onHide(): void {
    window.clearTimeout(away);
    if (document.hidden) {
      say('up');
      away = window.setTimeout(drop, 30_000);
    } else if (!link && state.value !== 'end' && state.value !== 'pin') open();
  }
  const letGo = (): void => void say('up');
  // Mạng chết lặng thì trình duyệt không báo, máy tính vốn nhắn 4 giây một lần
  const watchdog = window.setInterval(() => {
    if (link && !document.hidden && Date.now() - heardAt > 13_000) rejoin();
  }, 2_000);
  onMounted(() => {
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('blur', letGo);
  });
  onBeforeUnmount(() => {
    gone = true;
    window.clearInterval(watchdog);
    window.clearTimeout(retry);
    window.clearTimeout(away);
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('blur', letGo);
    drop();
  });
  return {
    state,
    end,
    lost,
    name,
    screens,
    screen,
    choices: choice.list,
    nextScreen: () => show(choice.next()),
    size,
    cursor,
    admin,
    blocked,
    low,
    pinNote,
    pinWait,
    enter,
    open,
    say,
    show,
    setLow,
    copy,
    shot,
  };
}
