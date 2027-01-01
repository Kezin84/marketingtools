import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { pcBrowserApi, type PcPowerCheck } from '@/utils/pcBrowserApi';

export type PowerMark = 'ok' | 'todo' | '';
const markOf = (good: boolean | null | undefined): PowerMark =>
  good === true ? 'ok' : good === false ? 'todo' : '';
const all = (marks: PowerMark[]): PowerMark =>
  marks.includes('todo') ? 'todo' : marks.every((m) => m === 'ok') ? 'ok' : '';

/** Máy tính tự xem nó đã chỉnh tới đâu để bật, tắt từ xa được. */
export const usePowerCheckStore = defineStore('powerCheck', () => {
  const pc = usePcBrowserStore();
  const check = ref<PcPowerCheck | null>(null);
  const checking = ref(false);
  /** Chương trình trên máy tính còn bản cũ nên chưa tự xem được */
  const old = ref(false);
  async function look(): Promise<void> {
    if (pc.status !== 'online' || checking.value) return;
    checking.value = true;
    try {
      check.value = await pcBrowserApi.powerCheck(pc.conn);
      old.value = false;
    } catch {
      check.value = null;
      old.value = true;
    } finally {
      checking.value = false;
    }
  }

  const windows = computed(() => {
    const c = check.value;
    return [
      {
        text: 'Cho phép dây mạng đánh thức máy.',
        mark: markOf(c?.wake),
      },
      {
        text: 'Tắt kiểu tắt nhanh của Windows (Fast startup). Tắt máy kiểu này thì không bật lại từ xa được.',
        mark: markOf(c && c.fastStartup !== null ? !c.fastStartup : null),
      },
      {
        text: 'Bật từ xa xong thì máy thức luôn. Windows vốn tự ngủ lại sau 2 phút nếu không ai đụng vào máy.',
        mark: markOf(c && c.sleepsAgain !== null ? c.sleepsAgain === 0 : null),
      },
      {
        text: 'Thức dậy thì vào thẳng Windows, không dừng ở màn hình khoá. Ở màn hình khoá thì không điều khiển từ xa được.',
        mark: markOf(typeof c?.locksOnWake === 'boolean' ? !c.locksOnWake : null),
      },
    ];
  });
  const marks = computed(() => ({
    wire: markOf(check.value?.wired),
    windows: all(windows.value.map((w) => w.mark)),
    start: markOf(check.value?.autoStart),
  }));
  const left = computed(() => Object.values(marks.value).filter((m) => m === 'todo').length);
  return { check, checking, old, look, windows, marks, left };
});
