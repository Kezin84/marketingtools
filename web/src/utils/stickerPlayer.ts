import type { AnimationItem } from 'lottie-web';
import { detectIsAppleWebKit } from '@/utils/pwa';
import {
  loadPackIcon,
  loadSticker,
  loadStickerUrl,
  type StickerFile,
  type StickerRef,
} from '@/utils/telegramStickers';

/**
 * Vẽ một nhãn dán, icon động hoặc GIF vào một khung: hiện ảnh nhỏ trước rồi mới tới hình động,
 * chỉ tải khi cuộn tới và chỉ chạy khi đang nhìn thấy.
 */

export interface StickerSource {
  account: string;
  ref?: StickerRef;
  /** Hình đại diện của một bộ, thay cho ref */
  packIcon?: string;
  /** Địa chỉ mở thẳng được, thay cho ref */
  url?: string;
  /** Có ảnh nhỏ để hiện trước */
  thumb?: boolean;
  /** Chỉ cần ảnh đứng yên */
  still?: boolean;
  /** GIF: ưu tiên bản nhẹ */
  gif?: boolean;
}

/** Cuộn lướt qua thì không tải */
const SETTLE_MS = 90;
const FRAME_MS = 33;
const MAX_FRAME_MS = 150;

const prefersStill = (): boolean =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/* ---------- Một nhịp chung cho mọi hình động, máy yếu thì tự chạy thưa lại ---------- */

interface Playing {
  item: AnimationItem;
  startedAt: number;
}
const playing = new Set<Playing>();
let raf = 0;
let nextFrameAt = 0;
let frameCost = 0;

function tick(now: number): void {
  raf = playing.size ? requestAnimationFrame(tick) : 0;
  if (now < nextFrameAt) return;
  const began = performance.now();
  for (const p of playing) {
    const frames = p.item.totalFrames;
    if (frames > 0) {
      const at = Math.floor(((now - p.startedAt) / 1000) * p.item.frameRate) % frames;
      p.item.goToAndStop(Math.max(0, at), true);
    }
  }
  frameCost = frameCost * 0.8 + (performance.now() - began) * 0.2;
  nextFrameAt = now + Math.min(MAX_FRAME_MS, Math.max(FRAME_MS, frameCost * 2.5)) - 4;
}

function play(p: Playing): void {
  playing.add(p);
  if (!raf) raf = requestAnimationFrame(tick);
}

let lottie: Promise<typeof import('lottie-web').default> | null = null;
const loadLottie = () =>
  (lottie ||= import('lottie-web/build/player/lottie_light_canvas').then((m) => m.default));

/** Nhãn dán động là tệp Lottie, của Telegram thì nén gzip */
async function readLottie({ kind, blob }: StickerFile): Promise<unknown> {
  const stream =
    kind === 'tgs' ? blob.stream().pipeThrough(new DecompressionStream('gzip')) : blob.stream();
  const data = (await new Response(stream).json()) as {
    assets?: Array<{ p?: unknown; u?: string }>;
  };
  // Chỉ nhận ảnh nằm sẵn trong tệp, để không gọi ra địa chỉ lạ
  if (Array.isArray(data.assets)) {
    data.assets = data.assets
      .filter((a) => a.p === undefined || String(a.p).startsWith('data:image/'))
      .map((a) => (a.p === undefined ? a : { ...a, u: '', e: 1 }));
  }
  return data;
}

/** Đã biết khung đang ở trong tầm nhìn hay không */
const watched = new Map<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | null = null;
function watchVisible(el: Element, onChange: (visible: boolean) => void): () => void {
  observer ||= new IntersectionObserver(
    (entries) => entries.forEach((e) => watched.get(e.target)?.(e.isIntersecting)),
    { rootMargin: '80px' }
  );
  watched.set(el, onChange);
  observer.observe(el);
  return () => {
    watched.delete(el);
    observer?.unobserve(el);
  };
}

export function mountSticker(
  host: HTMLElement,
  source: StickerSource,
  on: { shown?: () => void; failed?: () => void } = {}
): () => void {
  const layer = document.createElement('span');
  layer.className = 'tg-sticker-layer';
  host.append(layer);

  let gone = false;
  let visible = false;
  let started = false;
  let settle = 0;
  let has = false;
  let lottiePlay: Playing | null = null;
  let video: HTMLVideoElement | null = null;

  const shown = (): void => {
    has = true;
    host.classList.add('is-shown');
    on.shown?.();
  };
  const place = (el: HTMLElement): void => {
    if (gone) return;
    layer.replaceChildren(el);
    shown();
  };

  async function showImage(file: StickerFile): Promise<void> {
    const img = new Image();
    img.alt = '';
    img.draggable = false;
    img.src = file.url;
    await img.decode();
    place(img);
  }

  async function showVideo(file: StickerFile): Promise<void> {
    const el = document.createElement('video');
    el.muted = true;
    el.loop = true;
    el.playsInline = true;
    el.disablePictureInPicture = true;
    el.src = file.url;
    await new Promise<void>((resolve, reject) => {
      el.onloadeddata = () => resolve();
      el.onerror = () => reject(new Error('Không phát được'));
      el.load();
    });
    if (gone) return;
    video = el;
    place(el);
    if (visible) void el.play().catch(() => undefined);
  }

  async function showLottie(file: StickerFile): Promise<void> {
    const [player, data] = await Promise.all([loadLottie(), readLottie(file)]);
    if (gone) return;
    const box = document.createElement('span');
    box.className = 'tg-sticker-canvas';
    // Đặt sẵn vào khung để thư viện đo được cỡ, vẽ xong khung đầu mới bỏ ảnh nhỏ
    layer.append(box);
    const item = player.loadAnimation({
      container: box,
      renderer: 'canvas',
      loop: false,
      autoplay: false,
      animationData: data,
      rendererSettings: { clearCanvas: true },
    });
    item.goToAndStop(0, true);
    lottiePlay = { item, startedAt: performance.now() };
    place(box);
    if (visible) play(lottiePlay);
  }

  const show = (file: StickerFile): Promise<void> => {
    if (file.kind === 'image') return showImage(file);
    return file.kind === 'video' ? showVideo(file) : showLottie(file);
  };

  async function start(): Promise<void> {
    const { account, ref, packIcon, url } = source;
    const still = source.still || prefersStill();
    try {
      if (url || packIcon || !ref) {
        const file = await (url ? loadStickerUrl(url) : loadPackIcon(account, packIcon || ''));
        if (!gone) await show(file);
        return;
      }
      if (source.thumb) {
        await loadSticker(account, ref, 'thumb')
          .then((f) => (gone ? undefined : showImage(f)))
          .catch(() => undefined);
        if (gone || (still && has)) return;
      }
      const file = await loadSticker(account, ref, source.gif ? 'small' : 'full');
      if (gone) return;
      // Safari không hiện được nền trong suốt của video nhãn dán, giữ ảnh đứng yên cho sạch
      if (file.kind === 'video' && !source.gif && has && detectIsAppleWebKit()) return;
      await show(file);
    } catch {
      if (!gone && !has) on.failed?.();
    }
  }

  const unwatch = watchVisible(host, (now) => {
    visible = now;
    window.clearTimeout(settle);
    if (now && !started) {
      settle = window.setTimeout(() => {
        started = true;
        void start();
      }, SETTLE_MS);
    }
    if (lottiePlay) {
      if (now) play(lottiePlay);
      else playing.delete(lottiePlay);
    }
    if (video) {
      if (now) void video.play().catch(() => undefined);
      else video.pause();
    }
  });

  return () => {
    gone = true;
    window.clearTimeout(settle);
    unwatch();
    if (lottiePlay) {
      playing.delete(lottiePlay);
      lottiePlay.item.destroy();
    }
    video?.pause();
    layer.remove();
    host.classList.remove('is-shown');
  };
}

/* ---------- Icon động nằm giữa câu chữ ---------- */

/**
 * Thẻ <tg-cemoji emoji-id="..."> trong nội dung tin nhắn. Bên trong có sẵn icon thường,
 * lấy được icon động từ Telegram thì mới thay. Nick lấy hình ghi ở data-tg-account của khung ngoài.
 */
class CustomEmojiElement extends HTMLElement {
  private stop: (() => void) | null = null;

  connectedCallback(): void {
    const account = this.closest<HTMLElement>('[data-tg-account]')?.dataset.tgAccount;
    const id = this.getAttribute('emoji-id') || '';
    if (!account || !/^\d+$/.test(id) || this.stop) return;
    this.stop = mountSticker(this, {
      account,
      ref: { id },
      thumb: true,
      still: this.hasAttribute('still'),
    });
  }

  disconnectedCallback(): void {
    this.stop?.();
    this.stop = null;
  }
}
if (!customElements.get('tg-cemoji')) customElements.define('tg-cemoji', CustomEmojiElement);
