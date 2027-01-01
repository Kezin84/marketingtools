import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { pcFlowApi, type FlowState, type PickView } from '@/utils/pcFlowApi';
import { knownTables } from '@/utils/pcSteps';
import { FIRST_PICKS } from '@/utils/pcStepKinds';
import {
  PcWorkflowOutdatedError,
  type PcTarget,
  type PcWorkflowStep,
  type PcWorkflowStepType,
} from '@/utils/pcWorkflowApi';

export interface ListCol {
  name: string;
  take: string;
  target: PcTarget;
}
/** Đang nhờ trang Chỉ trên trang chọn giúp một chỗ */
export type PickAsk = { title: string; stepId: string } & (
  | { mode: 'spot'; exact: boolean; done: (r: PcTarget | null) => void }
  | { mode: 'list'; cols: ListCol[]; done: (r: ListCol[] | null) => void }
  | { mode: 'new'; add: (step: PcWorkflowStep) => void; done: () => void }
);

const KEY = 'sonai_pc_flow';
interface Prefs {
  samples: boolean;
  /** Bảng thêm bước đang để kiểu cột hay bảng lớn */
  big: boolean;
  uses: Record<string, number>;
}
function readPrefs(): Prefs {
  const base: Prefs = { samples: true, big: false, uses: {} };
  try {
    return { ...base, ...(JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<Prefs>) };
  } catch {
    return base;
  }
}

/** Những thứ kịch bản dùng chung trên máy tính: bảng, mật khẩu, tệp, ảnh mẫu. */
export const usePcFlowStore = defineStore('pcFlow', () => {
  const browser = usePcBrowserStore();
  const state = ref<FlowState | null>(null);
  /** Phần trên máy tính còn bản cũ, chưa có các bước mới */
  const outdated = ref(false);
  const tables = computed(() => state.value?.tables || []);
  const secrets = computed(() => state.value?.secrets || []);
  const uploads = computed(() => state.value?.uploads || []);
  const samples = computed(() => state.value?.samples || []);
  watch(tables, (t) => (knownTables.value = t), { immediate: true });

  const prefs = ref(readPrefs());
  watch(
    prefs,
    (p) => {
      try {
        localStorage.setItem(KEY, JSON.stringify(p));
      } catch {
        // Trình duyệt không cho lưu thì lần sau dùng lại mặc định
      }
    },
    { deep: true }
  );
  const used = (type: PcWorkflowStepType): void => {
    prefs.value.uses[type] = (prefs.value.uses[type] || 0) + 1;
  };
  /** Sáu bước hay dùng: theo số lần đã thêm, chưa đủ thì bù bằng các bước cơ bản */
  const favorites = computed<PcWorkflowStepType[]>(() => {
    const own = Object.entries(prefs.value.uses)
      .sort((a, b) => b[1] - a[1])
      .map(([t]) => t as PcWorkflowStepType);
    return [...new Set([...own, ...FIRST_PICKS])].slice(0, 6);
  });

  async function load(): Promise<void> {
    try {
      state.value = await pcFlowApi.state(browser.conn);
      outdated.value = false;
    } catch (err) {
      outdated.value = err instanceof PcWorkflowOutdatedError;
    }
  }
  const patch = (next: Partial<FlowState>): void => {
    if (state.value) Object.assign(state.value, next);
  };

  // ---- Chỉ trên trang ----
  const asking = ref<PickAsk | null>(null);
  const askSpot = (ask: { title: string; stepId: string; exact: boolean }) =>
    new Promise<PcTarget | null>((resolve) => {
      asking.value = { mode: 'spot', ...ask, done: closeAsk(resolve) };
    });
  const askList = (ask: { title: string; stepId: string; cols: ListCol[] }) =>
    new Promise<ListCol[] | null>((resolve) => {
      asking.value = { mode: 'list', ...ask, done: closeAsk(resolve) };
    });
  const askNew = (stepId: string, add: (step: PcWorkflowStep) => void): void => {
    asking.value = {
      mode: 'new',
      title: 'Chỉ vào chỗ cần làm',
      stepId,
      add,
      done: () => (asking.value = null),
    };
  };
  /** Trang đang mở để chỉ, giữ lại cho lần chỉ sau khỏi mở lại từ đầu */
  let pick: { id: string; profileId: string; url: string } | null = null;
  async function openPick(ask: {
    profileId: string;
    url: string;
    runId: string;
    /** Người dùng tự gõ địa chỉ, phải sang đúng trang đó */
    fresh: boolean;
  }): Promise<PickView> {
    if (ask.runId) {
      await closePick();
      const { view } = await pcFlowApi.pickStart(browser.conn, { runId: ask.runId });
      pick = { id: view.id, profileId: '', url: '' };
      return view;
    }
    if (pick && pick.profileId !== ask.profileId) await closePick();
    // Vẫn đang ở trang đã mở lần trước thì giữ nguyên chỗ đang xem
    const stay = pick && !ask.fresh && pick.url === ask.url;
    const { view } = await pcFlowApi.pickStart(browser.conn, {
      profileId: ask.profileId,
      url: stay ? '' : ask.url,
    });
    pick = { id: view.id, profileId: ask.profileId, url: ask.url };
    return view;
  }
  async function closePick(): Promise<void> {
    const old = pick;
    pick = null;
    if (old) await pcFlowApi.pickEnd(browser.conn, old.id).catch(() => undefined);
  }
  function closeAsk<T>(resolve: (v: T) => void): (v: T) => void {
    return (v) => {
      asking.value = null;
      resolve(v);
    };
  }

  // ---- Ảnh mẫu riêng ----
  const sampleCache = new Map<string, string>();
  async function sampleOf(type: string): Promise<string> {
    if (!samples.value.includes(type)) return '';
    const had = sampleCache.get(type);
    if (had) return had;
    const image = await pcFlowApi.sample(browser.conn, type).then(
      (r) => r.image,
      () => ''
    );
    if (image) sampleCache.set(type, image);
    return image;
  }
  /** Truyền null là lấy lại ảnh của app */
  async function saveSample(type: string, file: File | null): Promise<string> {
    sampleCache.delete(type);
    if (!file) {
      patch(await pcFlowApi.removeSample(browser.conn, type));
      return '';
    }
    const image = await shrink(file);
    patch(await pcFlowApi.saveSample(browser.conn, type, image));
    sampleCache.set(type, image);
    return image;
  }

  // ---- Ảnh trên máy tính, giữ lại vài trăm tấm để khỏi tải lại ----
  const images = new Map<string, Promise<string>>();
  function imageUrl(path: string): Promise<string> {
    let job = images.get(path);
    if (!job) {
      job = pcFlowApi.image(browser.conn, path).catch(() => '');
      images.set(path, job);
      void job.then((url) => !url && images.delete(path));
      if (images.size > 300) {
        const [old, url] = images.entries().next().value!;
        images.delete(old);
        void url.then((u) => u && URL.revokeObjectURL(u));
      }
    }
    return job;
  }

  return {
    state,
    outdated,
    tables,
    secrets,
    uploads,
    samples,
    prefs,
    used,
    favorites,
    load,
    patch,
    asking,
    askSpot,
    askList,
    askNew,
    openPick,
    closePick,
    sampleOf,
    saveSample,
    imageUrl,
  };
});

/** Thu ảnh về bề ngang vừa xem, dưới nửa MB */
async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file).catch(() => {
    throw new Error('Tệp này không phải ảnh');
  });
  const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas.toDataURL('image/jpeg', 0.8);
}
