import { defineStore } from 'pinia';
import { reactive, ref } from 'vue';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import {
  OUTREACH_PLATFORMS,
  outreachApi,
  type OutreachAction,
  type OutreachGroup,
  type OutreachPlatform,
  type OutreachPlatformState,
} from '@/utils/outreachApi';

const POLL_MS = 3_000;
/** Nick đang chọn ở trang Chào khách, kèm tên nhóm nền tảng */
export const OUTREACH_NICK_KEY = 'telehub_outreach_nick_';
export const scopeKey = (platform: OutreachPlatform, account: string): string =>
  `${platform}:${account}`;

export const useOutreachStore = defineStore('outreach', () => {
  const states = reactive<Partial<Record<OutreachPlatform, OutreachPlatformState>>>({});
  const loadState = reactive<Record<OutreachGroup, 'idle' | 'ready' | 'outdated' | 'error'>>({
    facebook: 'idle',
    zalo: 'idle',
    instagram: 'idle',
    threads: 'idle',
    whatsapp: 'idle',
  });
  const loadError = ref('');
  /** Gói trên điện thoại: từ bản 2 mới có hẹn giờ, gửi thử, đếm khách trả lời */
  const version = ref(2);
  let viewing: OutreachGroup | null = null;
  let timer = 0;
  /** Tăng khi có lệnh mới, để câu trả lời cũ về muộn không ghi đè */
  let turn = 0;

  async function load(group: OutreachGroup): Promise<void> {
    const at = ++turn;
    try {
      const { platforms, version: v } = await outreachApi.state(OUTREACH_PLATFORMS[group]);
      if (at !== turn) return;
      version.value = v || 1;
      for (const p of platforms) states[p.platform] = p;
      loadState[group] = 'ready';
      loadError.value = '';
    } catch (err) {
      if (at !== turn) return;
      loadError.value = (err as Error).message;
      if (err instanceof WorkerOutdatedError) loadState[group] = 'outdated';
      else if (loadState[group] !== 'ready') loadState[group] = 'error';
    }
  }

  function plan(): void {
    window.clearTimeout(timer);
    if (!viewing) return;
    timer = window.setTimeout(async () => {
      if (viewing && !document.hidden && loadState[viewing] !== 'outdated') await load(viewing);
      plan();
    }, POLL_MS);
  }
  function setViewing(group: OutreachGroup | null): void {
    viewing = group;
    if (group) void load(group);
    plan();
  }

  async function control(group: OutreachGroup, id: string, action: OutreachAction): Promise<void> {
    await outreachApi.control(id, action);
    await load(group);
  }

  return { states, loadState, loadError, version, load, setViewing, control };
});
