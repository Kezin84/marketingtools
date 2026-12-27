import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { useAccountsStore } from '@/stores/accounts';
import { useToastStore } from '@/stores/toast';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { readSavedList, saveList } from '@/utils/stickerCache';
import {
  stickerApi,
  stickerPlatform,
  type PackContent,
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
/** Vừa hỏi điện thoại xong thì mở lại bảng không hỏi nữa */
const ASK_AGAIN_MS = 60_000;
/** Hình trong một bộ và từ khóa của icon hiếm khi đổi */
const PACK_FRESH_MS = 24 * 60 * 60_000;
const KEYWORDS_FRESH_MS = 7 * 24 * 60 * 60_000;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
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

  const libraryKey = (account: string): string => `library|${account}`;
  /** Lúc hỏi được kho của từng nick, và số lần đã sửa kho ngay trên web */
  const askedAt = new Map<string, number>();
  const edits = new Map<string, number>();
  const editsOf = (account: string): number => edits.get(account) || 0;
  const openJobs = new Map<string, Promise<void>>();

  /** Hiện ngay kho đã lưu trên máy, rồi hỏi lại điện thoại để bộ vừa thêm bên app hiện ra */
  function open(account: string): Promise<void> {
    let job = openJobs.get(account);
    if (!job) {
      job = refreshLibrary(account).finally(() => openJobs.delete(account));
      openJobs.set(account, job);
    }
    return job;
  }

  async function refreshLibrary(account: string): Promise<void> {
    if (!libraries.value[account]) {
      const saved = await readSavedList<StickerLibrary>(libraryKey(account));
      if (saved && !libraries.value[account]) {
        libraries.value = { ...libraries.value, [account]: saved.value };
        askedAt.set(account, saved.at);
      }
    }
    if (libraries.value[account] && Date.now() - (askedAt.get(account) || 0) < ASK_AGAIN_MS) return;
    try {
      let before = editsOf(account);
      let lib = await stickerApi.library(account);
      if (before !== editsOf(account)) {
        // Vừa thêm hay bỏ gì đó trong lúc chờ, bản này đã cũ
        before = editsOf(account);
        lib = await stickerApi.library(account);
      }
      const known = libraries.value[account];
      // Nền tảng chưa trả về bộ nào thì giữ các bộ đã biết
      const keep = Boolean(lib.notice && known?.packs.length);
      if (keep) lib = { ...lib, packs: known.packs, notice: '' };
      if (before === editsOf(account) && !same(known, lib)) {
        libraries.value = { ...libraries.value, [account]: lib };
      }
      if (!lib.notice && !keep) {
        askedAt.set(account, Date.now());
        void saveList(libraryKey(account), libraries.value[account]);
      }
      errors.value = { ...errors.value, [account]: '' };
      setOutdated(account, false);
    } catch (err) {
      setOutdated(account, err instanceof WorkerOutdatedError);
      errors.value = { ...errors.value, [account]: (err as Error).message };
    }
  }

  const packKey = (account: string, set: string): string => `${account}|${set}`;
  /**
   * Đưa ra bản đã lưu trước, cũ quá hoặc số hình đã khác thì hỏi lại rồi đưa ra lần nữa.
   * listed là số hình ghi trong kho, 0 khi chưa rõ.
   */
  async function viewPack(
    account: string,
    set: string,
    show: (content: PackContent) => void,
    listed = 0
  ): Promise<void> {
    const key = `pack|${packKey(account, set)}`;
    const saved = await readSavedList<PackContent & { listed: number }>(key);
    if (saved) {
      show(saved.value);
      const changed = listed > 0 && saved.value.listed > 0 && listed !== saved.value.listed;
      if (!changed && Date.now() - saved.at < PACK_FRESH_MS) return;
    }
    try {
      const content = await stickerApi.pack(account, set);
      if (!same(content.items, saved?.value.items)) show(content);
      void saveList(key, { ...content, listed: listed || saved?.value.listed || 0 });
    } catch (err) {
      if (!saved) throw err;
    }
  }

  function loadPack(account: string, set: string, listed = 0): Promise<StickerItem[]> {
    const key = packKey(account, set);
    let job = packJobs.get(key);
    if (!job) {
      const show = ({ items }: PackContent): void => {
        packs.value = { ...packs.value, [key]: items };
      };
      job = viewPack(account, set, show, listed).then(() => packs.value[key]);
      packJobs.set(key, job);
      job.catch(() => packJobs.delete(key));
    }
    return job;
  }

  async function askGifs(account: string): Promise<void> {
    const list = await stickerApi.gifs(account);
    if (!same(list, gifs.value[account])) gifs.value = { ...gifs.value, [account]: list };
    void saveList(`gifs|${account}`, list);
  }
  async function loadGifs(account: string): Promise<void> {
    if (!gifs.value[account]) {
      const saved = await readSavedList<StickerItem[]>(`gifs|${account}`);
      if (!saved) return askGifs(account);
      gifs.value = { ...gifs.value, [account]: saved.value };
    }
    void askGifs(account).catch(() => undefined);
  }

  /** Từ khóa tìm icon giống nhau ở mọi nick */
  async function loadKeywords(account: string): Promise<Record<string, string[]>> {
    const saved = await readSavedList<Record<string, string[]>>('keywords');
    if (saved && Date.now() - saved.at < KEYWORDS_FRESH_MS) return saved.value;
    try {
      const map = await stickerApi.keywords(account);
      if (Object.keys(map).length) void saveList('keywords', map);
      return map;
    } catch (err) {
      if (saved) return saved.value;
      throw err;
    }
  }

  function patch(account: string, change: Partial<StickerLibrary>): void {
    const lib = libraries.value[account];
    if (!lib) return;
    edits.set(account, editsOf(account) + 1);
    libraries.value = { ...libraries.value, [account]: { ...lib, ...change } };
    if (!lib.notice) {
      void saveList(libraryKey(account), libraries.value[account], askedAt.get(account) || 0);
    }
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
      await askGifs(account);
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
    viewPack,
    loadPack,
    loadGifs,
    loadKeywords,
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
