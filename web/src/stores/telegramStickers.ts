import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { useAccountsStore } from '@/stores/accounts';
import { useToastStore } from '@/stores/toast';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import {
  stickerApi,
  stickerPlatform,
  type PackKind,
  type StickerItem,
  type StickerLibrary,
  type StickerPack,
  type StickerRef,
} from '@/utils/telegramStickers';

/** Icon dùng gần đây: Telegram không cho đọc danh sách này nên nhớ trên trình duyệt, riêng từng nick */
export type RecentEmoji = string | StickerItem;
const RECENT_KEY = 'telehub_recent_emoji';
const MAX_RECENT_EMOJI = 40;
const recentId = (e: RecentEmoji): string => (typeof e === 'string' ? e : e.id);

function readRecent(): Record<string, RecentEmoji[]> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) || '{}');
    return saved && typeof saved === 'object' ? (saved as Record<string, RecentEmoji[]>) : {};
  } catch {
    return {};
  }
}

/** Kho nhãn dán, icon và GIF của từng nick. Mã nick không phải Telegram có dạng "zalo:mã". */
export const useTelegramStickersStore = defineStore('telegramStickers', () => {
  const accounts = useAccountsStore();
  const toast = useToastStore();

  const libraries = ref<Record<string, StickerLibrary>>({});
  const gifs = ref<Record<string, StickerItem[]>>({});
  const packs = ref<Record<string, StickerItem[]>>({});
  const errors = ref<Record<string, string>>({});
  const recentEmoji = ref(readRecent());
  /** Gói trên điện thoại chưa có phần này, theo từng nền tảng */
  const outdated = ref<Record<string, boolean>>({});
  const isOutdated = (account: string): boolean =>
    outdated.value[stickerPlatform(account)] === true;
  function setOutdated(account: string, on: boolean): void {
    outdated.value = { ...outdated.value, [stickerPlatform(account)]: on };
  }
  const packJobs = new Map<string, Promise<StickerItem[]>>();

  /** Các nick khác đang đăng nhập, cho nút "Thêm cho tất cả nick" */
  const otherNicks = (account: string): string[] =>
    accounts.accounts.filter((a) => a.id !== account && a.hasSession).map((a) => a.id);
  const nickCount = computed(() => accounts.accounts.filter((a) => a.hasSession).length);

  /** Lần nào mở bảng cũng hỏi lại, để bộ vừa thêm bên app Telegram hiện ra */
  async function open(account: string): Promise<void> {
    try {
      const lib = await stickerApi.library(account);
      libraries.value = { ...libraries.value, [account]: lib };
      errors.value = { ...errors.value, [account]: '' };
      setOutdated(account, false);
    } catch (err) {
      setOutdated(account, err instanceof WorkerOutdatedError);
      errors.value = { ...errors.value, [account]: (err as Error).message };
    }
  }

  const packKey = (account: string, set: string): string => `${account}|${set}`;
  function loadPack(account: string, set: string): Promise<StickerItem[]> {
    const key = packKey(account, set);
    let job = packJobs.get(key);
    if (!job) {
      job = stickerApi.pack(account, set).then(({ items }) => {
        packs.value = { ...packs.value, [key]: items };
        return items;
      });
      packJobs.set(key, job);
      job.catch(() => packJobs.delete(key));
    }
    return job;
  }

  async function loadGifs(account: string): Promise<void> {
    gifs.value = { ...gifs.value, [account]: await stickerApi.gifs(account) };
  }

  function patch(account: string, change: Partial<StickerLibrary>): void {
    const lib = libraries.value[account];
    if (lib) libraries.value = { ...libraries.value, [account]: { ...lib, ...change } };
  }

  const listOf = (kind: PackKind): 'packs' | 'emojiPacks' =>
    kind === 'emoji' ? 'emojiPacks' : 'packs';
  const hasPack = (account: string, pack: StickerPack): boolean =>
    libraries.value[account]?.[listOf(pack.kind)].some((p) => p.name === pack.name) ??
    pack.installed;

  async function addPack(account: string, pack: StickerPack, everyone: boolean): Promise<boolean> {
    const others = everyone ? otherNicks(account) : [];
    try {
      const results = await stickerApi.add(account, pack.name, others);
      const mine = results.find((r) => r.account === account);
      if (mine?.ok && !hasPack(account, pack)) {
        const list = listOf(pack.kind);
        patch(account, {
          [list]: [{ ...pack, installed: true }, ...(libraries.value[account]?.[list] || [])],
        });
      }
      const failed = results.filter((r) => !r.ok);
      const done = results.length - failed.length;
      if (failed.length) {
        const why = failed.map((r) => `${r.nick} (${r.error})`).join(', ');
        toast.error(
          everyone
            ? `Đã thêm cho ${done}/${results.length} nick. Chưa được: ${why}`
            : failed[0].error
        );
      } else {
        toast.success(
          everyone ? `Đã thêm "${pack.title}" cho ${done} nick` : `Đã thêm "${pack.title}"`
        );
      }
      return Boolean(mine?.ok);
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    }
  }

  async function removePack(account: string, pack: StickerPack): Promise<boolean> {
    try {
      await stickerApi.remove(account, pack.name);
      const list = listOf(pack.kind);
      patch(account, {
        [list]: (libraries.value[account]?.[list] || []).filter((p) => p.name !== pack.name),
      });
      toast.success(`Đã bỏ "${pack.title}"`);
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    }
  }

  /** Telegram chỉ cho nick có Premium gửi hình này */
  const isLocked = (account: string, item: StickerItem): boolean =>
    item.premium && libraries.value[account]?.premium === false;

  const isFaved = (account: string, id: string): boolean =>
    Boolean(libraries.value[account]?.faved.some((s) => s.id === id));

  async function fave(account: string, item: StickerItem, on: boolean): Promise<void> {
    const before = libraries.value[account]?.faved || [];
    const rest = before.filter((s) => s.id !== item.id);
    patch(account, { faved: on ? [item, ...rest] : rest });
    try {
      await stickerApi.fave(account, { id: item.id, set: item.set }, on);
    } catch (err) {
      patch(account, { faved: before });
      toast.error((err as Error).message);
    }
  }

  function fail(err: unknown, what: string): void {
    toast.error(
      err instanceof WorkerOutdatedError
        ? `Cần cài gói mới trên điện thoại mới ${what}`
        : (err as Error).message
    );
  }

  async function saveGif(account: string, item: StickerRef, on: boolean): Promise<void> {
    try {
      await stickerApi.saveGif(account, item, on);
      toast.success(on ? 'Đã lưu GIF' : 'Đã bỏ GIF khỏi mục đã lưu');
      await loadGifs(account);
    } catch (err) {
      fail(err, 'lưu được GIF');
    }
  }

  /** Lưu nhãn dán khách gửi vào mục Yêu thích */
  async function faveMessage(account: string, item: StickerRef): Promise<void> {
    try {
      const saved = await stickerApi.fave(account, item, true);
      const before = libraries.value[account]?.faved || [];
      if (saved) patch(account, { faved: [saved, ...before.filter((s) => s.id !== saved.id)] });
      toast.success('Đã thêm vào nhãn dán yêu thích');
    } catch (err) {
      fail(err, 'lưu được nhãn dán');
    }
  }

  /** Nhãn dán vừa gửi lên đầu mục gần đây, giống app */
  function noteSticker(account: string, item: StickerItem): void {
    const recent = libraries.value[account]?.recent || [];
    patch(account, { recent: [item, ...recent.filter((s) => s.id !== item.id)].slice(0, 40) });
  }

  function noteEmoji(account: string, emoji: RecentEmoji): void {
    const rest = (recentEmoji.value[account] || []).filter((e) => recentId(e) !== recentId(emoji));
    recentEmoji.value = {
      ...recentEmoji.value,
      [account]: [emoji, ...rest].slice(0, MAX_RECENT_EMOJI),
    };
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recentEmoji.value));
    } catch {
      // Trình duyệt hết chỗ thì chỉ nhớ tới khi đóng trang
    }
  }

  return {
    libraries,
    gifs,
    packs,
    errors,
    recentEmoji,
    isOutdated,
    setOutdated,
    nickCount,
    packKey,
    open,
    loadPack,
    loadGifs,
    hasPack,
    addPack,
    removePack,
    isLocked,
    isFaved,
    fave,
    faveMessage,
    saveGif,
    noteSticker,
    noteEmoji,
  };
});
