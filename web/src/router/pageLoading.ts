import type { Router } from 'vue-router';
import { useToastStore } from '@/stores/toast';

/**
 * Mỗi lần web lên bản mới thì tệp của các trang cũ mất. Tab đang mở từ trước mà bấm sang trang
 * chưa từng mở sẽ không tải được và đứng im, nên tải sẵn các trang, lỡ thiếu thì tự tải lại web.
 */
const LOAD_FAILED =
  /dynamically imported module|importing a module script failed|unable to preload|module script/i;
const START_AFTER_MS = 3_000;
const RELOADED_KEY = 'telehub_page_reloaded';
/** Vừa tải lại mà vẫn hỏng thì báo, đừng tải lại mãi */
const RELOAD_GAP_MS = 20_000;

async function loadAll(router: Router): Promise<void> {
  for (const { components } of router.getRoutes()) {
    const page = components?.default;
    if (typeof page !== 'function') continue;
    try {
      await (page as () => Promise<unknown>)();
    } catch {
      return;
    }
  }
}

async function siteReachable(): Promise<boolean> {
  try {
    return (await fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(8_000) })).ok;
  } catch {
    return false;
  }
}

export function setupPageLoading(router: Router): void {
  const stop = router.afterEach((to, _from, failure) => {
    if (to.meta.public || failure) return;
    stop();
    window.setTimeout(() => void loadAll(router), START_AFTER_MS);
  });

  router.onError(async (err, to) => {
    if (!LOAD_FAILED.test(String(err?.message || err))) return;
    const last = Number(sessionStorage.getItem(RELOADED_KEY) || 0);
    if (Date.now() - last > RELOAD_GAP_MS && (await siteReachable())) {
      sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
      window.location.assign(to.fullPath);
      return;
    }
    useToastStore().error('Chưa mở được trang này. Kiểm tra mạng rồi bấm lại.');
  });
}
