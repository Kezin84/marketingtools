import { computed, nextTick, ref, type Ref } from 'vue';
import { WorkerOutdatedError } from '@/utils/facebookApi';

/** Tag người trong nhóm: gõ @ thì hiện danh sách, lúc gửi thì chỉ ra chỗ nào là tag. */

export interface ChatMember {
  id: string;
  name: string;
  avatar: string;
  /** Có khi nền tảng hỗ trợ (Instagram, Threads, Messenger) */
  username?: string;
  /** Có ở WhatsApp */
  phone?: string;
  /** Mã thật trên nền tảng khi khác mã nội bộ */
  uid?: string;
}
/** Chỗ tag trong tin, vị trí tính theo chuỗi của JavaScript */
export interface MentionMark {
  id: string;
  offset: number;
  length: number;
}

const MAX_SHOWN = 40;
const QUERY = /(?:^|\s)@([^@\n]{0,40})$/;

const plain = (s: string): string =>
  s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase().trim();

/** Gõ chữ nào trong tên cũng tìm ra, tên bắt đầu bằng chữ đó thì đứng trước */
export function matchMembers(list: ChatMember[], query: string, most = MAX_SHOWN): ChatMember[] {
  const q = plain(query);
  if (!q) return list.slice(0, most);
  const rank = (m: ChatMember): number => {
    const name = plain(m.name);
    if (name.startsWith(q)) return 0;
    return ` ${name}`.includes(` ${q}`) ? 1 : 2;
  };
  return list
    .map((m) => ({ m, r: rank(m) }))
    .filter((x) => x.r < 2)
    .sort((a, b) => a.r - b.r)
    .slice(0, most)
    .map((x) => x.m);
}

/** Tìm lại những "@Tên" đã chọn trong tin. Người đã bị xóa tên khỏi ô nhập thì bỏ qua. */
export function findMarks(text: string, chosen: ChatMember[]): MentionMark[] {
  const waiting = [...chosen].sort((a, b) => b.name.length - a.name.length);
  const marks: MentionMark[] = [];
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    const fits = waiting.filter((m) => {
      if (!text.startsWith(m.name, at + 1)) return false;
      const next = text.slice(at + 1 + m.name.length);
      return !/^[\p{L}\p{N}]/u.test(next);
    });
    // Hai người trùng tên: người chọn trước ứng với chỗ đứng trước
    const hit = fits.find((m) => !marks.some((x) => x.id === m.id)) || fits[0];
    if (!hit) continue;
    marks.push({ id: hit.id, offset: at, length: hit.name.length + 1 });
    at += hit.name.length;
  }
  return marks;
}

interface MentionInput {
  input: Ref<HTMLTextAreaElement | null>;
  draft: Ref<string>;
  /** Đổi cuộc trò chuyện thì đóng danh sách */
  chat: () => string;
  /** Chỉ nhóm mới tag được */
  enabled: () => boolean;
  load: () => Promise<ChatMember[]>;
  chosen: () => ChatMember[];
  choose: (m: ChatMember) => void;
}

/** Danh sách gợi ý khi gõ @ trong ô nhập */
export function useMentions(opt: MentionInput) {
  const typed = ref<{ chat: string; at: number; end: number; query: string } | null>(null);
  const people = ref<{ chat: string; list: ChatMember[] }>({ chat: '', list: [] });
  const loading = ref(false);
  const error = ref('');
  const index = ref(0);
  /** Vừa bấm Esc ở chữ @ này */
  let dismissed = '';
  let run = 0;

  const now = computed(() => (typed.value?.chat === opt.chat() ? typed.value : null));
  const list = computed(() =>
    now.value && people.value.chat === opt.chat()
      ? matchMembers(people.value.list, now.value.query)
      : []
  );
  const open = computed(() =>
    Boolean(
      now.value && (list.value.length > 0 || (!now.value.query && (loading.value || error.value)))
    )
  );

  async function fill(): Promise<void> {
    const chat = opt.chat();
    const mine = ++run;
    loading.value = true;
    error.value = '';
    try {
      const found = await opt.load();
      if (mine !== run) return;
      people.value = { chat, list: found };
      if (found.length === 0) error.value = 'Chưa đọc được danh sách thành viên nhóm này';
    } catch (err) {
      if (mine !== run) return;
      error.value =
        err instanceof WorkerOutdatedError
          ? 'Cần cài gói mới trên điện thoại mới tag được thành viên'
          : (err as Error).message;
    } finally {
      if (mine === run) loading.value = false;
    }
  }

  /** Gọi mỗi khi chữ hoặc con trỏ trong ô nhập thay đổi */
  function update(): void {
    const el = opt.input.value;
    const caret = el?.selectionStart ?? 0;
    const hit =
      el && opt.enabled() && caret === el.selectionEnd
        ? QUERY.exec(el.value.slice(0, caret))
        : null;
    if (!hit) {
      typed.value = null;
      dismissed = '';
      return;
    }
    const query = hit[1];
    const at = caret - query.length - 1;
    const chat = opt.chat();
    const done = opt.chosen().some((m) => query.startsWith(`${m.name} `));
    if (done || dismissed === `${chat}|${at}`) {
      typed.value = null;
      return;
    }
    if (typed.value?.query !== query) index.value = 0;
    const fresh = typed.value?.at !== at || typed.value.chat !== chat;
    typed.value = { chat, at, end: caret, query };
    if (fresh) void fill();
  }

  const hide = (): void => {
    typed.value = null;
  };

  /** Bấm Esc: chữ @ này không hiện danh sách nữa */
  function close(): void {
    if (typed.value) dismissed = `${typed.value.chat}|${typed.value.at}`;
    typed.value = null;
  }

  function pick(m: ChatMember): void {
    const el = opt.input.value;
    const t = now.value;
    if (!el || !t) return;
    const before = `${el.value.slice(0, t.at)}@${m.name} `;
    opt.choose(m);
    opt.draft.value = before + el.value.slice(t.end).replace(/^ /, '');
    typed.value = null;
    void nextTick(() => {
      el.focus();
      el.setSelectionRange(before.length, before.length);
    });
  }

  /** true = phím này dành cho danh sách, ô nhập bỏ qua */
  function onKey(e: KeyboardEvent): boolean {
    if (!open.value || e.isComposing) return false;
    const n = list.value.length;
    if (e.key === 'Escape') close();
    else if (n === 0) return false;
    else if (e.key === 'ArrowDown') index.value = (index.value + 1) % n;
    else if (e.key === 'ArrowUp') index.value = (index.value - 1 + n) % n;
    else if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
      pick(list.value[Math.min(index.value, n - 1)]);
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  return { open, list, index, loading, error, update, hide, pick, onKey };
}
