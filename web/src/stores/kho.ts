import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { useConfirmStore } from '@/stores/confirm';
import { useCrmStore } from '@/stores/crm';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment } from '@/types';
import { SHARED, type KhoItem } from '@/utils/kho';

const OPEN_KEY = 'telehub_kho_open';
const EXTRAS_KEY = 'telehub_kho_nicks';
/** Firebase hết lượt thì không trả lời, mục vẫn nằm trên máy này và tự lưu lên sau */
const SAVE_WAIT_MS = 6000;

export interface KhoDraft {
  id: string;
  accountId: string;
  title: string;
  shortcut: string;
  content: string;
  attachments: MediaAttachment[];
  /** Tệp của tin nhắn đang được lấy về */
  load: Array<() => Promise<MediaAttachment>>;
}
type KhoData = Pick<KhoItem, 'accountId' | 'title' | 'shortcut' | 'content' | 'attachments'>;

function readExtras(): Record<string, string[]> {
  try {
    return JSON.parse(localStorage.getItem(EXTRAS_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

export const useKhoStore = defineStore('kho', () => {
  const crm = useCrmStore();
  const inbox = useInboxStore();
  const confirm = useConfirmStore();
  const toast = useToastStore();

  /** Cột kho cạnh khung chat, dùng chung chỗ với hồ sơ khách nên mỗi lúc chỉ mở một */
  const open = ref(localStorage.getItem(OPEN_KEY) === '1' && !crm.panelOpen);
  watch(open, (on) => {
    localStorage.setItem(OPEN_KEY, on ? '1' : '0');
    if (on) crm.panelOpen = false;
  });
  watch(
    () => crm.panelOpen,
    (on) => on && (open.value = false)
  );

  const byNick = computed(() => {
    const groups = new Map<string, KhoItem[]>();
    for (const item of inbox.library) {
      const list = groups.get(item.accountId);
      if (list) list.push(item);
      else groups.set(item.accountId, [item]);
    }
    // Có chữ gõ tắt đứng trước theo vần, còn lại mới thêm đứng trước
    for (const list of groups.values()) {
      list.sort(
        (a, b) =>
          Number(!a.shortcut) - Number(!b.shortcut) ||
          a.shortcut.localeCompare(b.shortcut) ||
          b.updatedAt - a.updatedAt
      );
    }
    return groups;
  });
  const itemsOf = (key: string): KhoItem[] => byNick.value.get(key) || [];

  /** Đang chat bằng nick này thì xem thêm kho của những nick nào */
  const extras = ref(readExtras());
  const extrasOf = (key: string): string[] => extras.value[key] || [];
  function setExtras(key: string, keys: string[]): void {
    extras.value = { ...extras.value, [key]: keys.filter((k) => k !== key) };
    localStorage.setItem(EXTRAS_KEY, JSON.stringify(extras.value));
  }

  /** Mục đang thêm hoặc sửa, hộp soạn nằm ở App.vue */
  const draft = ref<KhoDraft | null>(null);
  function add(preset: Partial<KhoDraft> = {}): void {
    draft.value = {
      id: '',
      accountId: SHARED,
      title: '',
      shortcut: '',
      content: '',
      attachments: [],
      load: [],
      ...preset,
    };
  }
  const edit = (item: KhoItem): void =>
    add({
      id: item.id,
      accountId: item.accountId,
      title: item.title,
      shortcut: item.shortcut,
      content: item.content || '',
      attachments: (item.attachments || []).map((a) => ({ ...a })),
    });

  /** false = mới lưu trên máy này, chờ Firebase */
  function save(data: KhoData, id?: string): Promise<boolean> {
    return Promise.race([
      inbox.saveQuickReply(data, id).then(() => true),
      new Promise<boolean>((done) => window.setTimeout(done, SAVE_WAIT_MS, false)),
    ]);
  }
  function saved(done: boolean, text: string): void {
    if (done) toast.success(text);
    else toast.info(`${text} trên máy này, chưa lên được Firebase nên sẽ tự lưu lại sau`);
  }
  async function attempt(work: () => Promise<boolean>, text: string): Promise<void> {
    try {
      saved(await work(), text);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }
  const dataOf = (item: KhoItem, accountId: string): KhoData => ({
    accountId,
    title: item.title,
    shortcut: item.shortcut,
    content: item.content || '',
    attachments: item.attachments || [],
  });
  const copyTo = (item: KhoItem, key: string, name: string): Promise<void> =>
    attempt(() => save(dataOf(item, key)), `Đã chép sang ${name}`);
  const share = (item: KhoItem): Promise<void> =>
    attempt(() => save(dataOf(item, SHARED), item.id), 'Đã đưa vào phần chung');
  async function remove(item: KhoItem): Promise<void> {
    const ok = await confirm.ask({
      title: `Xoá "${item.title || item.shortcut}" khỏi kho?`,
      message: 'Tin đã gửi cho khách vẫn còn.',
      confirmText: 'Xoá',
      variant: 'danger',
    });
    if (!ok) return;
    await attempt(
      () =>
        Promise.race([
          inbox.deleteQuickReply(item.id).then(() => true),
          new Promise<boolean>((done) => window.setTimeout(done, SAVE_WAIT_MS, false)),
        ]),
      'Đã xoá'
    );
  }

  return {
    open,
    itemsOf,
    extrasOf,
    setExtras,
    draft,
    add,
    edit,
    save,
    saved,
    copyTo,
    share,
    remove,
  };
});
