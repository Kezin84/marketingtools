import { onBeforeUnmount, ref, shallowRef, type Ref } from 'vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { pcRemoteApi, type RemoteInfo, type RemoteOption } from '@/utils/pcRemoteApi';

/** Nhận hình liên tục của một hồ sơ và gửi thao tác tới máy tính. */
export function useRemote(
  id: Ref<string>,
  on: { image: (pic: Blob) => Promise<void>; info: (now: RemoteInfo) => void }
) {
  const store = usePcBrowserStore();
  const toast = useToastStore();
  const info = shallowRef<RemoteInfo>({ state: 'opening' });
  /** Kích thước trang lúc gần nhất, giữ lại khi trang đang chuyển */
  const size = ref({ w: 0, h: 0 });
  const lost = ref(false);
  const seen = ref(false);
  let gone = false;
  let round = 0;
  let touchedAt = Date.now();
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

  async function watchScreen(): Promise<void> {
    const mine = ++round;
    const here = (): boolean => !gone && mine === round;
    let have = '';
    while (here()) {
      if (document.hidden) {
        await sleep(300);
        continue;
      }
      const from = Date.now();
      try {
        const got = await pcRemoteApi.frame(store.conn, id.value, have);
        if (!here()) return;
        lost.value = false;
        const now = got.info;
        if (now.w && now.h) {
          if (now.w !== size.value.w || now.h !== size.value.h) size.value = { w: now.w, h: now.h };
          have = now.hash || '';
        } else if (now.state === 'on') {
          // Trang đang chuyển nên lần này chưa chụp được, giữ các ô của lần trước
          now.fields = info.value.fields;
          now.title = info.value.title;
        }
        info.value = now;
        on.info(now);
        if (got.image) {
          await on.image(got.image).catch(() => undefined);
          seen.value = true;
        }
        if (now.note) toast.error(now.note);
        if (now.state !== 'on') await sleep(now.state === 'opening' ? 250 : 1_000);
        // Trang tự chạy mãi mà không ai đụng vào thì lấy hình thưa lại cho đỡ tốn mạng
        else if (got.image && Date.now() - touchedAt > 8_000) await sleep(500);
        else await sleep(Math.max(0, 70 - (Date.now() - from)));
      } catch {
        if (!here()) return;
        lost.value = true;
        await sleep(1_500);
      }
    }
  }

  async function open(): Promise<void> {
    info.value = { state: 'opening' };
    seen.value = false;
    size.value = { w: 0, h: 0 };
    try {
      await pcRemoteApi.open(store.conn, id.value);
    } catch (err) {
      toast.error((err as Error).message);
    }
    void store.refresh(true);
    void watchScreen();
  }

  /** Trả về null là không làm được */
  async function act(body: Record<string, unknown>): Promise<{ options?: RemoteOption[] } | null> {
    touchedAt = Date.now();
    try {
      return await pcRemoteApi.act(store.conn, id.value, body);
    } catch (err) {
      toast.error((err as Error).message);
      return null;
    }
  }
  async function hold(want: boolean): Promise<void> {
    touchedAt = Date.now();
    try {
      await pcRemoteApi.hold(store.conn, id.value, want);
      void store.refresh(true);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  // Cuộn: gom các nấc kéo lại, gửi xong nấc trước mới gửi nấc sau
  let move: { x: number; y: number; dx: number; dy: number } | null = null;
  let scrolling = false;
  let spot = '';
  async function scroll(m: { x: number; y: number; dx: number; dy: number }): Promise<void> {
    move = move ? { ...m, dx: move.dx + m.dx, dy: move.dy + m.dy } : { ...m };
    if (scrolling) return;
    scrolling = true;
    while (move && !gone) {
      const now: typeof m = move;
      if (Math.abs(now.dy) < 1 && Math.abs(now.dx) < 1) break;
      move = null;
      const key = `${now.x},${now.y}`;
      const ok = await act({
        do: 'scroll',
        dx: Math.round(now.dx),
        dy: Math.round(now.dy),
        ...(key === spot ? {} : { x: now.x, y: now.y }),
      });
      spot = ok ? key : '';
      if (!ok) move = null;
    }
    scrolling = false;
  }

  onBeforeUnmount(() => (gone = true));
  return { info, size, lost, seen, open, act, hold, scroll };
}
