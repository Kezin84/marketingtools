import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { crmConvId, type CrmPlatform } from '@/utils/crmTarget';
import type { FacebookConversation } from '@/utils/facebookApi';

/** Một cuộc trò chuyện đang mở trong ô */
export interface PaneChat {
  platform: CrmPlatform;
  account: string;
  chat: string;
  /** Hiện tạm lúc danh sách chưa tải xong */
  name: string;
  nick: string;
  /** Khách của Trang: gửi tin cần cả mã khách */
  page?: FacebookConversation;
}
/** Một màn: số ô và các cuộc đang mở */
export interface SplitBoard {
  id: string;
  name: string;
  size: number;
  panes: (PaneChat | null)[];
  /** Độ rộng từng cột theo số ô, tính theo phần */
  widths: Record<number, number[]>;
}

/** Số ô chọn được, kèm số cột và số hàng */
export const SPLIT_SIZES: Record<number, { cols: number; rows: number }> = {
  1: { cols: 1, rows: 1 },
  2: { cols: 2, rows: 1 },
  3: { cols: 3, rows: 1 },
  4: { cols: 2, rows: 2 },
  6: { cols: 3, rows: 2 },
  8: { cols: 4, rows: 2 },
  12: { cols: 4, rows: 3 },
  16: { cols: 4, rows: 4 },
};
export const MAX_PANES = 16;
export const MAX_BOARDS = 8;
const DEFAULT_SIZE = 2;
const STORAGE_KEY = 'telehub_split_v1';

/** Số ô nhỏ nhất thấy được ô này */
export const sizeFor = (at: number): number =>
  Object.keys(SPLIT_SIZES)
    .map(Number)
    .find((n) => n > at) || MAX_PANES;

export const paneKey = (p: Pick<PaneChat, 'platform' | 'account' | 'chat'>): string =>
  crmConvId(p.platform, p.account, p.chat);

const newBoard = (name: string): SplitBoard => ({
  id: `man-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
  name,
  size: DEFAULT_SIZE,
  panes: Array.from({ length: MAX_PANES }, () => null),
  widths: {},
});

interface Saved {
  boards: SplitBoard[];
  boardId: string;
  listThin: boolean;
  listWidth: number;
}

function load(): Saved {
  const first = newBoard('Màn 1');
  const fallback = { boards: [first], boardId: first.id, listThin: false, listWidth: 300 };
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as Partial<Saved> | null;
    if (!Array.isArray(raw?.boards) || raw.boards.length === 0) return fallback;
    const boards = raw.boards.slice(0, MAX_BOARDS).map((b, i): SplitBoard => ({
      ...newBoard(String(b.name || `Màn ${i + 1}`)),
      id: String(b.id || `man-${i}`),
      size: SPLIT_SIZES[b.size] ? b.size : DEFAULT_SIZE,
      panes: Array.from({ length: MAX_PANES }, (_, k) => {
        const p = b.panes?.[k];
        return p?.platform && p.account && p.chat ? p : null;
      }),
      widths: b.widths && typeof b.widths === 'object' ? b.widths : {},
    }));
    return {
      boards,
      boardId: boards.find((b) => b.id === raw.boardId)?.id || boards[0].id,
      listThin: Boolean(raw.listThin),
      listWidth: Math.min(480, Math.max(240, Number(raw.listWidth) || 300)),
    };
  } catch {
    return fallback;
  }
}

/** Cách xếp ô của trang Chia màn hình, lưu trên máy này để mở lại web vẫn còn. */
export const useSplitStore = defineStore('split', () => {
  const saved = load();
  const boards = ref<SplitBoard[]>(saved.boards);
  const boardId = ref(saved.boardId);
  const listThin = ref(saved.listThin);
  const listWidth = ref(saved.listWidth);
  /** Ô đang chọn của từng màn */
  const picked = ref<Record<string, number>>({});
  const zoomed = ref(false);
  /** Điện thoại: đang xem danh sách khách thay vì khung chat */
  const listOpen = ref(true);
  /** Đang đứng ở trang này */
  const viewing = ref(false);
  /** Khách đang được kéo vào ô */
  const dragged = ref<PaneChat | null>(null);

  watch(
    [boards, boardId, listThin, listWidth],
    () => {
      const data: Saved = {
        boards: boards.value,
        boardId: boardId.value,
        listThin: listThin.value,
        listWidth: listWidth.value,
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch {
        // Máy hết chỗ lưu thì lần sau mở lại không nhớ cách xếp, vẫn dùng bình thường
      }
    },
    { deep: true }
  );

  const board = computed(() => boards.value.find((b) => b.id === boardId.value) || boards.value[0]);
  const index = computed(() => Math.min(picked.value[board.value.id] || 0, board.value.size - 1));
  /** Các ô đang thấy của màn đang xem */
  const shown = computed(() => board.value.panes.slice(0, board.value.size));
  const current = computed(() => shown.value[index.value] || null);

  function pick(at: number): void {
    if (index.value !== at) picked.value = { ...picked.value, [board.value.id]: at };
  }

  function setSize(size: number): void {
    const b = board.value;
    const was = current.value;
    zoomed.value = false;
    // Bớt ô thì dồn các cuộc đang mở lên trước, ô nào dư thì cất đó, tăng ô lại là thấy
    if (size < b.size) {
      const open = b.panes.filter(Boolean);
      b.panes = Array.from({ length: MAX_PANES }, (_, i) => open[i] || null);
    }
    b.size = size;
    const at = was ? b.panes.findIndex((p) => p && paneKey(p) === paneKey(was)) : 0;
    pick(at >= 0 && at < size ? at : 0);
  }

  /** Mở một cuộc vào ô, không nói ô nào thì vào ô đang chọn. Đang mở sẵn ở ô khác thì nhảy tới đó. */
  function open(chat: PaneChat, at?: number): void {
    const { panes, size } = board.value;
    const was = panes.findIndex((p) => p && paneKey(p) === paneKey(chat));
    listOpen.value = false;
    if (was >= 0 && was < size && (at === undefined || at === was)) {
      if (zoomed.value && was !== index.value) zoomed.value = false;
      return pick(was);
    }
    const to = at ?? index.value;
    // Kéo khách đang mở sang ô khác là đổi chỗ hai ô
    if (was >= 0) panes[was] = was < size ? panes[to] : null;
    panes[to] = chat;
    pick(to);
  }

  /** Điện thoại: mở thêm vào chỗ trống, hết chỗ mới thay khách đang xem */
  function openMore(chat: PaneChat): void {
    const { panes, size } = board.value;
    const was = panes.findIndex((p) => p && paneKey(p) === paneKey(chat));
    const free = was >= 0 ? was : panes.findIndex((p) => !p);
    const at = free >= 0 ? free : index.value;
    if (at >= size) setSize(sizeFor(at));
    open(chat, at);
  }

  function close(at: number): void {
    board.value.panes[at] = null;
    zoomed.value = false;
  }
  /** Cuộc bị xoá, ẩn hoặc đánh dấu chưa đọc: đóng ở mọi màn */
  function closeChat(key: string): void {
    for (const b of boards.value) {
      const at = b.panes.findIndex((p) => p && paneKey(p) === key);
      if (at < 0) continue;
      b.panes[at] = null;
      if (b === board.value) zoomed.value = false;
    }
  }

  function toggleZoom(at: number): void {
    pick(at);
    zoomed.value = !zoomed.value;
  }

  function show(id: string): void {
    boardId.value = id;
    zoomed.value = false;
  }
  function addBoard(): void {
    if (boards.value.length >= MAX_BOARDS) return;
    const names = new Set(boards.value.map((b) => b.name));
    let n = 1;
    while (names.has(`Màn ${n}`)) n++;
    const b = newBoard(`Màn ${n}`);
    boards.value.push(b);
    show(b.id);
  }
  function rename(id: string, name: string): void {
    const b = boards.value.find((x) => x.id === id);
    if (b && name.trim()) b.name = name.trim().slice(0, 40);
  }
  function removeBoard(id: string): void {
    if (boards.value.length < 2) return;
    const at = boards.value.findIndex((b) => b.id === id);
    boards.value = boards.value.filter((b) => b.id !== id);
    if (boardId.value === id) show(boards.value[Math.max(0, at - 1)].id);
  }

  const widths = computed(() => {
    const { cols } = SPLIT_SIZES[board.value.size];
    const kept = board.value.widths[board.value.size];
    return kept?.length === cols ? kept : Array.from({ length: cols }, () => 1);
  });
  function setWidths(list: number[] | null): void {
    const { [board.value.size]: _old, ...rest } = board.value.widths;
    board.value.widths = list ? { ...rest, [board.value.size]: list } : rest;
  }

  return {
    boards,
    boardId,
    board,
    index,
    shown,
    current,
    zoomed,
    listThin,
    listWidth,
    listOpen,
    viewing,
    dragged,
    widths,
    pick,
    setSize,
    open,
    openMore,
    close,
    closeChat,
    toggleZoom,
    show,
    addBoard,
    rename,
    removeBoard,
    setWidths,
  };
});
