import { defineStore } from 'pinia';
import { reactive, ref } from 'vue';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import {
  OUTREACH_PLATFORMS,
  outreachApi,
  type OutreachAction,
  type OutreachFile,
  type OutreachGroup,
  type OutreachPerson,
  type OutreachPlatform,
  type OutreachPlatformState,
} from '@/utils/outreachApi';

const POLL_MS = 3_000;
/** Phạm vi "nhiều nick" của một nền tảng */
export const MANY = '*';
/** Nick đang chọn ở trang Chào khách, kèm tên nhóm nền tảng */
export const OUTREACH_NICK_KEY = 'telehub_outreach_nick_';
export const scopeKey = (platform: OutreachPlatform, account: string): string =>
  `${platform}:${account}`;

export interface OutreachDraft {
  name: string;
  /** Chỉ dùng khi gửi bằng nhiều nick */
  nicks: string[];
  list: string;
  /** Người chọn từ danh bạ hoặc hộp thư */
  picked: OutreachPerson[];
  source: 'paste' | 'pick' | 'group';
  /** Thành viên đưa sang từ trang Quét nhóm */
  group: { name: string; people: OutreachPerson[] } | null;
  variants: Array<{ key: number; text: string; files: OutreachFile[] }>;
  order: 'round' | 'random';
  minSec: number | '';
  maxSec: number | '';
  perNick: number | '';
  skipSent: boolean;
  skipKnown: boolean;
}
let lastKey = 0;
export const newVariant = (text = '', files: OutreachFile[] = []) => ({ key: ++lastKey, text, files });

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
  /** Đang soạn dở của từng nick, đổi nick hay sang trang khác không mất */
  const drafts = reactive<Record<string, OutreachDraft>>({});
  let viewing: OutreachGroup | null = null;
  let timer = 0;
  /** Tăng khi có lệnh mới, để câu trả lời cũ về muộn không ghi đè */
  let version = 0;

  function draftOf(platform: OutreachPlatform, account: string): OutreachDraft {
    const page = platform === 'page';
    const key = scopeKey(platform, account);
    drafts[key] ??= {
      name: '',
      nicks: [],
      list: '',
      picked: [],
      source: 'paste',
      group: null,
      variants: [newVariant()],
      order: 'round',
      minSec: page ? 15 : 120,
      maxSec: page ? 40 : 240,
      perNick: page ? 200 : 20,
      skipSent: true,
      skipKnown: true,
    };
    // Lấy lại từ drafts: kết quả của ??= là bản gốc, sửa vào đó màn hình không đổi theo
    return drafts[key];
  }

  async function load(group: OutreachGroup): Promise<void> {
    const at = ++version;
    try {
      const { platforms } = await outreachApi.state(OUTREACH_PLATFORMS[group]);
      if (at !== version) return;
      for (const p of platforms) states[p.platform] = p;
      loadState[group] = 'ready';
      loadError.value = '';
    } catch (err) {
      if (at !== version) return;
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

  return { states, loadState, loadError, draftOf, load, setViewing, control };
});
