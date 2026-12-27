import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { buildUploadedMediaUrl, uploadMediaFiles } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment } from '@/types';
import {
  FACEBOOK_EXTRAS_VERSION,
  FACEBOOK_POSTS_VERSION,
  FACEBOOK_SEEN_VERSION,
  FACEBOOK_WORKER_VERSION,
  facebookApi,
  WorkerOutdatedError,
  type FacebookConversation,
  type FacebookFlagPatch,
  type FacebookFlags,
  type FacebookMessage,
  type FacebookModeration,
  type FacebookStatus,
} from '@/utils/facebookApi';
import { announceFacebook } from '@/utils/facebookAlert';
import { createReadQueue, pageVisible } from '@/utils/readQueue';
import { createChatCache, createOutbox, createPendingBook, newTempId } from '@/utils/outgoing';
import {
  loadSticker,
  stickerApi,
  type StickerItem,
  type StickerRef,
} from '@/utils/telegramStickers';

/** Chỉ dùng khi worker trên điện thoại còn bản cũ, chưa biết tự báo tin */
const OLD_WORKER_POLL_MS = 12_000;
const RETRY_MS = 5_000;
const RETRY_FAILED_MS = 60_000;
const PAGE_ORDER_KEY = 'telehub_facebook_page_order';
export const MAX_FACEBOOK_FILE_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 10;
const AVATAR_BATCH = 25;
const AVATAR_RETRY_MS = 10 * 60_000;

/** Một phần của lần bấm gửi: một tệp, hoặc phần chữ */
interface OutgoingPart {
  lane: string;
  chat: string;
  conv: FacebookConversation;
  tempId: string;
  text: string;
  file?: MediaAttachment;
  /** Nhãn dán hoặc GIF, worker chép thành tệp rồi mới gửi */
  sticker?: StickerRef;
  reply: FacebookMessage | null;
}

/** Tên worker đặt cho nhãn dán khách gửi */
export const STICKER_NAME = 'Nhãn dán';
/** Tên nick khi gọi kho nhãn dán của Trang */
export const stickerAccountOf = (pageId: string): string => `page:${pageId}`;

const fileKind = (mime: string): 'image' | 'video' | 'file' =>
  (['image', 'video'] as const).find((k) => mime.startsWith(`${k}/`)) || 'file';

export const useFacebookStore = defineStore('facebook', () => {
  const toast = useToastStore();
  const authStore = useAuthStore();
  const router = useRouter();
  const openUrl = (url: string): void => void router.push(url);

  const status = ref<FacebookStatus | null>(null);
  const loadState = ref<'idle' | 'loading' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');

  const byPage = ref<Record<string, FacebookConversation[]>>({});
  const nextCursor = ref<Record<string, string>>({});
  const pageErrors = ref<Record<string, string>>({});
  const flags = ref<Record<string, FacebookFlags>>({});
  /** Tăng mỗi lần đổi đánh dấu, để kết quả tải dở từ trước không ghi đè lại */
  let flagsVersion = 0;
  const loadingPages = ref(0);
  const listLoading = computed(() => loadingPages.value > 0);
  const loadingMore = ref(false);

  const selectedPageId = ref('all');
  const activeId = ref<string | null>(null);
  const messages = ref<FacebookMessage[]>([]);
  const messagesLoading = ref(false);
  const messagesError = ref('');
  const pending = createPendingBook<FacebookMessage>(
    (real, temp) =>
      !real.fromCustomer &&
      (temp.attachments.length > 0
        ? real.attachments.length > 0
        : real.attachments.length === 0 && real.text.trim() === temp.text)
  );
  const cache = createChatCache<FacebookMessage[]>();
  const drafts = ref<Record<string, string>>({});
  /** Tệp chờ gửi và tin đang trả lời, tách theo từng cuộc trò chuyện */
  const staged = ref<Record<string, MediaAttachment[]>>({});
  const uploading = ref(false);
  const replyingTo = ref<FacebookMessage | null>(null);
  const pageOrder = ref<string[]>(loadPageOrder());

  const avatars = ref<Record<string, string>>({});
  /** Lý do chưa có ảnh khách, rỗng = bình thường */
  const avatarIssue = ref('');
  const avatarTriedAt = new Map<string, number>();
  let avatarBusy = false;

  /** Đang đứng ở tab Facebook thì hỏi tin mới dày hơn */
  const viewing = ref(false);

  const enabledPages = computed(() => {
    const rank = new Map(pageOrder.value.map((id, i) => [id, i]));
    return (status.value?.pages.filter((p) => p.enabled) || [])
      .map((p, i) => ({ p, at: rank.get(p.id) ?? pageOrder.value.length + i }))
      .sort((a, b) => a.at - b.at)
      .map((x) => x.p);
  });
  const allConversations = computed(() =>
    enabledPages.value
      .flatMap((p) => byPage.value[p.id] || [])
      .sort(
        (a, b) =>
          Number(Boolean(flags.value[b.id]?.pinned)) - Number(Boolean(flags.value[a.id]?.pinned)) ||
          b.updatedAt - a.updatedAt
      )
  );
  const flagsFor = (c: FacebookConversation): FacebookFlags => flags.value[c.id] || {};

  function needsReply(c: FacebookConversation): boolean {
    const f = flagsFor(c);
    if (f.blocked || f.spam) return false;
    return Boolean(f.marked) || (c.lastFromCustomer && c.updatedAt > (f.doneAt || 0));
  }
  /** Vừa mở xem ở máy này. Worker bản cũ chưa nhớ được nên giữ thêm ở đây. */
  const seenHere = ref<Record<string, number>>({});
  const seenAtOf = (c: FacebookConversation): number =>
    Math.max(flagsFor(c).seenAt || 0, seenHere.value[c.id] || 0);
  /** Có tin mới mà chưa mở xem. Xem rồi mà chưa trả lời thì vẫn nằm ở mục Chưa rep. */
  const isUnseen = (c: FacebookConversation): boolean =>
    needsReply(c) && c.updatedAt > seenAtOf(c);
  /** Số tin khách chờ trả lời, rỗng = không rõ số (tự đánh dấu, hoặc worker bản cũ) */
  function waitingLabel(c: FacebookConversation): string {
    const doneAt = Math.max(flagsFor(c).doneAt || 0, seenAtOf(c));
    const n = (c.unanswered || []).filter((at) => at > doneAt).length;
    return n && c.unansweredMore && n === c.unanswered?.length ? `${n}+` : n ? String(n) : '';
  }
  const isWaiting = (c: FacebookConversation): boolean => !flagsFor(c).archived && needsReply(c);
  function isMuted(c: FacebookConversation): boolean {
    const until = flagsFor(c).mutedUntil || 0;
    return until === -1 || until > Date.now();
  }

  const workerOutdated = computed(
    () => Boolean(status.value) && (status.value?.version || 0) < FACEBOOK_WORKER_VERSION
  );
  /** Worker chưa có phần đăng bài và bình luận */
  /** Bản worker cũ bỏ qua vị trí, cảm xúc, ảnh bình luận của nick nên phải chặn từ web */
  const extrasOutdated = computed(() => (status.value?.version || 0) < FACEBOOK_EXTRAS_VERSION);
  const workerForgetsSeen = computed(() => (status.value?.version || 0) < FACEBOOK_SEEN_VERSION);
  const postsOutdated = computed(() => (status.value?.version || 0) < FACEBOOK_POSTS_VERSION);
  /** Trang đang gần hết hạn mức gọi Facebook nên tin mới hiện chậm: id → số giây */
  const slowPages = ref<Record<string, number>>({});

  /** Khách đang tắt thông báo thì không tính vào số đỏ, giống các nền tảng khác */
  const isLoud = (c: FacebookConversation): boolean =>
    isWaiting(c) && isUnseen(c) && !isMuted(c);
  const waitingCount = computed(() => allConversations.value.filter(isLoud).length);
  const waitingByPage = computed<Record<string, number>>(() =>
    Object.fromEntries(
      enabledPages.value.map((p) => [
        p.id,
        (byPage.value[p.id] || []).filter(isLoud).length,
      ])
    )
  );
  const activeStaged = computed(() => (activeId.value && staged.value[activeId.value]) || []);
  const activeConversation = computed(
    () => allConversations.value.find((c) => c.id === activeId.value) || null
  );
  const canLoadMore = computed(() =>
    enabledPages.value.some(
      (p) =>
        (selectedPageId.value === 'all' || selectedPageId.value === p.id) && nextCursor.value[p.id]
    )
  );

  function loadPageOrder(): string[] {
    try {
      const raw = JSON.parse(localStorage.getItem(PAGE_ORDER_KEY) || '[]');
      return Array.isArray(raw) ? raw.map(String) : [];
    } catch {
      return [];
    }
  }

  function movePage(sourceId: string, targetId: string): void {
    const ids = enabledPages.value.map((p) => p.id);
    const from = ids.indexOf(sourceId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    pageOrder.value = ids;
    localStorage.setItem(PAGE_ORDER_KEY, JSON.stringify(ids));
  }

  /** Sang trang đăng nhập Facebook, xong thì quay về Trang & kết nối. */
  async function openLogin(full = false): Promise<void> {
    const { url } = await facebookApi.loginUrl(`${window.location.origin}/facebook/pages`, full);
    window.location.assign(url);
  }

  function applyStatus(next: FacebookStatus): void {
    const enabledBefore = enabledPages.value.map((p) => p.id).join();
    status.value = next;
    loadState.value = 'ready';
    loadError.value = '';
    const on = new Set(next.pages.filter((p) => p.enabled).map((p) => p.id));
    byPage.value = Object.fromEntries(Object.entries(byPage.value).filter(([id]) => on.has(id)));
    nextCursor.value = Object.fromEntries(
      Object.entries(nextCursor.value).filter(([id]) => on.has(id))
    );
    pageErrors.value = {};
    if (selectedPageId.value !== 'all' && !on.has(selectedPageId.value)) {
      selectedPageId.value = 'all';
    }
    if (activeId.value && !activeConversation.value) select(null);
    void useFacebookCommentsStore().ensure();
    // Vừa đổi Trang thì khỏi chờ hết lượt nghe đang dở
    if (enabledPages.value.map((p) => p.id).join() !== enabledBefore) {
      listening?.abort();
      wakeUp?.();
    }
  }

  async function loadStatus(): Promise<void> {
    if (loadState.value === 'idle') loadState.value = 'loading';
    try {
      applyStatus(await facebookApi.status());
    } catch (err) {
      // Đang dùng dở mà worker chập chờn thì giữ nguyên màn hình
      if (status.value) return;
      if (err instanceof WorkerOutdatedError) {
        loadState.value = 'outdated';
      } else {
        loadState.value = 'error';
        loadError.value = (err as Error).message;
      }
    }
  }

  function mergePage(pageId: string, fresh: FacebookConversation[]): void {
    const known = byPage.value[pageId];
    if (known) {
      const before = new Map(known.map((c) => [c.id, c]));
      const incoming = fresh.filter((c) => {
        const old = before.get(c.id);
        return c.lastFromCustomer && c.updatedAt > (old?.updatedAt ?? newestAt(known));
      });
      const audible = incoming.filter((c) => {
        const f = flagsFor(c);
        return !isMuted(c) && !f.archived && !f.blocked && !f.spam;
      });
      if (audible.length > 0) alertFor(audible, pageId);
    }
    const freshIds = new Set(fresh.map((c) => c.id));
    byPage.value = {
      ...byPage.value,
      [pageId]: [...fresh, ...(known || []).filter((c) => !freshIds.has(c.id))],
    };
  }

  function alertFor(list: FacebookConversation[], pageId: string): void {
    announceFacebook(
      { id: pageId, name: list[0].pageName },
      list.map((c) => ({
        id: `fb_${c.id}`,
        name: c.customerName,
        avatarUrl: avatars.value[c.customerId] || '',
        text: c.lastText,
        count: c.unanswered?.length || 1,
        at: c.updatedAt,
        url: `/facebook?conv=${encodeURIComponent(c.id)}`,
        onScreen: viewing.value && activeId.value === c.id,
      })),
      openUrl
    );
  }

  function applyFlags(pageId: string, next: Record<string, FacebookFlags>): void {
    const kept = Object.entries(flags.value).filter(
      ([id]) => !(byPage.value[pageId] || []).some((c) => c.id === id)
    );
    flags.value = { ...Object.fromEntries(kept), ...next };
  }

  function putFlags(id: string, next: FacebookFlags): void {
    flagsVersion++;
    flags.value = { ...flags.value, [id]: next };
  }

  async function setFlags(
    conv: FacebookConversation,
    patch: FacebookFlagPatch,
    quiet = false
  ): Promise<boolean> {
    const before = flagsFor(conv);
    putFlags(conv.id, {
      ...before,
      ...patch,
      ...(patch.archived === false ? { spam: false } : {}),
    });
    try {
      putFlags(conv.id, await facebookApi.setFlags(conv.pageId, conv.id, patch));
      return true;
    } catch (err) {
      putFlags(conv.id, before);
      if (!quiet) toast.error((err as Error).message);
      return false;
    }
  }

  /** Xóa số chờ trên SUPER SONAI, khách không thấy "đã xem". Khách nhắn thêm thì số hiện lại. */
  const markRead = (conv: FacebookConversation, quiet = false): Promise<boolean> =>
    setFlags(conv, { doneAt: conv.updatedAt, marked: false }, quiet);

  const reads = createReadQueue();
  // Khách đang mở trên màn hình thì xóa số đỏ, khách không thấy "đã xem"
  watch(
    () => {
      const c = activeConversation.value;
      return c && viewing.value && pageVisible.value && isUnseen(c) ? c : null;
    },
    (c) => {
      if (!c) return;
      const seenAt = c.updatedAt;
      seenHere.value = { ...seenHere.value, [c.id]: seenAt };
      if (workerForgetsSeen.value) return;
      reads.add(c.id, String(seenAt), async () =>
        putFlags(c.id, await facebookApi.setFlags(c.pageId, c.id, { seenAt }))
      );
    }
  );

  /** Tự đánh dấu chưa rep. Đang mở thì số bị xóa ngay, nên phải đóng trước. */
  function markWaiting(conv: FacebookConversation): Promise<boolean> {
    if (activeId.value === conv.id) select(null);
    const { [conv.id]: _seen, ...rest } = seenHere.value;
    seenHere.value = rest;
    return setFlags(conv, { doneAt: 0, seenAt: 0, marked: !conv.lastFromCustomer });
  }

  async function moderate(conv: FacebookConversation, kind: FacebookModeration): Promise<boolean> {
    try {
      putFlags(conv.id, await facebookApi.moderate(conv.pageId, conv.id, conv.customerId, kind));
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    }
  }

  function newestAt(list: FacebookConversation[]): number {
    return list.reduce((max, c) => Math.max(max, c.updatedAt), 0);
  }

  const requestNo = new Map<string, number>();
  const appliedNo = new Map<string, number>();

  async function refreshPage(pageId: string): Promise<void> {
    const no = (requestNo.get(pageId) || 0) + 1;
    requestNo.set(pageId, no);
    const version = flagsVersion;
    let error = '';
    try {
      const res = await facebookApi.conversations(pageId);
      // Kết quả của lần hỏi cũ về trễ thì bỏ
      if (no < (appliedNo.get(pageId) || 0)) return;
      if (!enabledPages.value.some((x) => x.id === pageId)) return;
      appliedNo.set(pageId, no);
      if (res.flags && version === flagsVersion) applyFlags(pageId, res.flags);
      const first = !byPage.value[pageId];
      mergePage(pageId, res.items);
      if (first) nextCursor.value = { ...nextCursor.value, [pageId]: res.after };
    } catch (err) {
      error = (err as Error).message;
    }
    const { [pageId]: _old, ...others } = pageErrors.value;
    pageErrors.value = error ? { ...others, [pageId]: error } : others;
  }

  async function refreshList(ids = enabledPages.value.map((p) => p.id)): Promise<void> {
    loadingPages.value++;
    const before = activeConversation.value?.updatedAt;
    try {
      const queue = [...ids];
      const next = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) await refreshPage(id);
      };
      await Promise.all([next(), next(), next()]);
    } finally {
      loadingPages.value--;
    }
    if (activeId.value && activeConversation.value?.updatedAt !== before) void loadMessages(true);
    void loadAvatars();
  }

  async function loadAvatars(): Promise<void> {
    if (avatarBusy) return;
    avatarBusy = true;
    try {
      const now = Date.now();
      for (const p of enabledPages.value) {
        const ids = (byPage.value[p.id] || [])
          .map((c) => c.customerId)
          .filter((id) => !avatars.value[id] && now - (avatarTriedAt.get(id) || 0) > AVATAR_RETRY_MS);
        for (let i = 0; i < ids.length; i += AVATAR_BATCH) {
          const batch = ids.slice(i, i + AVATAR_BATCH);
          for (const id of batch) avatarTriedAt.set(id, now);
          const { urls, reason } = await facebookApi.avatars(p.id, batch);
          const found = Object.fromEntries(Object.entries(urls).filter(([, url]) => url));
          avatars.value = { ...avatars.value, ...found };
          avatarIssue.value = Object.keys(avatars.value).length > 0 ? '' : reason;
        }
      }
    } catch (err) {
      // Thiếu ảnh không được làm hỏng việc nhắn tin
      if (Object.keys(avatars.value).length === 0) avatarIssue.value = (err as Error).message;
    } finally {
      avatarBusy = false;
    }
  }

  async function loadMore(): Promise<void> {
    if (loadingMore.value) return;
    loadingMore.value = true;
    try {
      const targets = enabledPages.value.filter(
        (p) =>
          (selectedPageId.value === 'all' || selectedPageId.value === p.id) &&
          nextCursor.value[p.id]
      );
      await Promise.all(
        targets.map(async (p) => {
          const res = await facebookApi.conversations(p.id, nextCursor.value[p.id]);
          const known = byPage.value[p.id] || [];
          const ids = new Set(known.map((c) => c.id));
          byPage.value = {
            ...byPage.value,
            [p.id]: [...known, ...res.items.filter((c) => !ids.has(c.id))],
          };
          nextCursor.value = { ...nextCursor.value, [p.id]: res.after };
        })
      );
      void loadAvatars();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      loadingMore.value = false;
    }
  }

  function retryAvatars(): void {
    avatarTriedAt.clear();
    void loadAvatars();
  }

  /** Lượt tải sẵn đang chạy, lỗi thì ra undefined */
  const warming = new Map<string, Promise<FacebookMessage[] | undefined>>();
  /** Mốc của cuộc trò chuyện lúc tải sẵn, có tin mới thì mốc này đổi */
  const warmedAt = new Map<string, number>();

  /** Rê chuột tới thì tải sẵn tin. Mỗi lần là một lượt hỏi Facebook nên không tự tải cả danh sách. */
  async function warm(conv: FacebookConversation): Promise<void> {
    const { id, updatedAt } = conv;
    if (id === activeId.value || warming.has(id)) return;
    if (cache.get(id) && warmedAt.get(id) === updatedAt) return;
    const job = facebookApi.messages(conv.pageId, id).catch(() => undefined);
    warming.set(id, job);
    warmedAt.set(id, updatedAt);
    const list = await job;
    if (warming.get(id) !== job) return;
    warming.delete(id);
    if (!list?.length) warmedAt.delete(id);
    else if (id !== activeId.value) cache.put(id, list);
  }

  async function loadMessages(silent = false): Promise<void> {
    const conv = activeConversation.value;
    if (!conv) return;
    if (!silent) messagesLoading.value = true;
    try {
      // Đang tải sẵn dở thì chờ luôn lượt đó, trừ khi giữa chừng đã có tin mới
      const fresh = !silent && warmedAt.get(conv.id) === conv.updatedAt;
      const ready = fresh ? await warming.get(conv.id) : undefined;
      if (activeId.value !== conv.id) return;
      const list = ready || (await facebookApi.messages(conv.pageId, conv.id));
      if (activeId.value !== conv.id) return;
      pending.absorb(conv.id, list);
      messages.value = [...list, ...pending.of(conv.id)];
      messagesError.value = '';
    } catch (err) {
      if (activeId.value !== conv.id) return;
      messagesError.value = (err as Error).message;
    } finally {
      if (activeId.value === conv.id) messagesLoading.value = false;
    }
  }

  function select(id: string | null): void {
    if (activeId.value === id) return;
    const leaving = activeId.value;
    const seen = messages.value.filter((m) => !m.pending);
    if (leaving && seen.length > 0) {
      cache.put(leaving, seen);
      warmedAt.set(leaving, activeConversation.value?.updatedAt || 0);
    }
    pending.release();
    if (id) reads.forget(id);
    activeId.value = id;
    messages.value = id ? [...(cache.get(id) || []), ...pending.of(id)] : [];
    messagesError.value = '';
    messagesLoading.value = false;
    replyingTo.value = null;
    if (id) void loadMessages();
  }

  function setStaged(convId: string, list: MediaAttachment[]): void {
    staged.value = { ...staged.value, [convId]: list };
  }

  function stageUploaded(files: MediaAttachment[]): void {
    const id = activeId.value;
    if (!id) return;
    const list = [...(staged.value[id] || []), ...files];
    if (list.length > MAX_FILES) toast.error(`Mỗi lần gửi tối đa ${MAX_FILES} tệp`);
    setStaged(id, list.slice(0, MAX_FILES));
  }

  async function stageFiles(files: File[]): Promise<void> {
    const id = activeId.value;
    if (!id || uploading.value || files.length === 0) return;
    const ok = files.filter((f) => f.size <= MAX_FACEBOOK_FILE_BYTES);
    if (ok.length < files.length) toast.error('Facebook chỉ nhận tệp tối đa 25 MB');
    const room = MAX_FILES - (staged.value[id]?.length || 0);
    if (ok.length > room) toast.error(`Mỗi lần gửi tối đa ${MAX_FILES} tệp`);
    if (ok.length === 0 || room <= 0) return;
    uploading.value = true;
    try {
      const uploaded = await uploadMediaFiles(ok.slice(0, room));
      setStaged(id, [...(staged.value[id] || []), ...uploaded]);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      uploading.value = false;
    }
  }

  function unstage(fileId: string): void {
    const id = activeId.value;
    if (id) setStaged(id, (staged.value[id] || []).filter((f) => f.id !== fileId));
  }

  const post = createOutbox<OutgoingPart>(
    async ({ conv, tempId, text, file: chosen, sticker, reply }) => {
      const file = sticker ? await toFile(conv.pageId, sticker) : chosen;
      const { messageId } = file
        ? await facebookApi.sendAttachment(conv.pageId, conv.customerId, {
            filename: file.filename,
            mimeType: file.mimeType,
            name: file.originalName,
          })
        : await facebookApi.send(conv.pageId, conv.customerId, text, reply?.id);
      const temp = messages.value.find((m) => m.id === tempId);
      if (temp) {
        const sent = { ...temp, id: messageId, pending: false };
        messages.value = pending.settle(conv.id, tempId, sent, messages.value);
      } else pending.take(conv.id, tempId);
      byPage.value = {
        ...byPage.value,
        [conv.pageId]: (byPage.value[conv.pageId] || []).map((c) =>
          c.id === conv.id
            ? {
                ...c,
                lastText: text || '[Ảnh, nhãn dán hoặc tệp]',
                lastFromCustomer: false,
                unanswered: [],
                updatedAt: Date.now(),
              }
            : c
        ),
      };
      if (flagsFor(conv).marked) void setFlags(conv, { marked: false });
    },
    (parts, err) => {
      const { chat } = parts[0];
      // Phần nào đã thấy hiện lên rồi thì coi như đã gửi, không trả lại để khỏi gửi hai lần
      const back = parts.filter((p) => pending.take(chat, p.tempId));
      const gone = new Set(back.map((p) => p.tempId));
      messages.value = messages.value.filter((m) => !gone.has(m.id));
      // Phần nào chưa gửi được thì trả về ô nhập, giữ cả phần vừa gõ thêm
      const files = back.flatMap((p) => p.file || []);
      if (files.length > 0) setStaged(chat, [...files, ...(staged.value[chat] || [])]);
      const texts = [...back.map((p) => p.text), drafts.value[chat] || ''].filter(Boolean);
      drafts.value = { ...drafts.value, [chat]: texts.join('\n') };
      const reply = back.find((p) => p.reply)?.reply;
      if (reply && activeId.value === chat && !replyingTo.value) replyingTo.value = reply;
      toast.error(err.message);
    }
  );

  const toFile = (pageId: string, sticker: StickerRef): Promise<MediaAttachment> =>
    stickerApi.upload(stickerAccountOf(pageId), sticker).catch((err: unknown) => {
      throw err instanceof WorkerOutdatedError
        ? new Error('Cần cài gói mới trên điện thoại mới gửi được nhãn dán và GIF')
        : err;
    });

  /** Gửi nhãn dán hoặc GIF chọn từ bảng, hiện ngay bằng hình đang có trên bảng */
  async function sendSticker(item: StickerItem, gif: boolean): Promise<void> {
    const conv = activeConversation.value;
    if (!conv) return;
    const sticker: StickerRef = { id: item.id, set: item.set };
    const file = await loadSticker(
      stickerAccountOf(conv.pageId),
      sticker,
      gif ? 'small' : 'full'
    ).catch(() => null);
    const mime = file?.blob.type || 'image/png';
    const shown: FacebookMessage = {
      id: newTempId(),
      text: '',
      fromCustomer: false,
      senderName: conv.pageName,
      createdAt: Date.now(),
      attachments: file
        ? [
            {
              kind: fileKind(mime),
              url: URL.createObjectURL(file.blob),
              name: gif ? `gif.${mime.split('/')[1]}` : STICKER_NAME,
            },
          ]
        : [],
      pending: true,
    };
    const open = activeId.value === conv.id;
    pending.add(conv.id, [shown], open ? messages.value : []);
    if (open) messages.value = [...messages.value, shown];
    post([
      { lane: conv.pageId, chat: conv.id, conv, tempId: shown.id, text: '', sticker, reply: null },
    ]);
  }

  /** Hiện tin ngay rồi gửi lần lượt ở dưới nền, gõ và gửi tiếp được luôn */
  function send(text: string): void {
    const conv = activeConversation.value;
    const clean = text.trim();
    const files = activeStaged.value;
    if (!conv || (!clean && files.length === 0) || uploading.value) return;
    const base = { lane: conv.pageId, chat: conv.id, conv };
    const parts: OutgoingPart[] = files.map((file) => ({
      ...base,
      tempId: newTempId(),
      text: '',
      file,
      reply: null,
    }));
    if (clean) parts.push({ ...base, tempId: newTempId(), text: clean, reply: replyingTo.value });
    const now = Date.now();
    const shown = parts.map(
      (p): FacebookMessage => ({
        id: p.tempId,
        text: p.text,
        fromCustomer: false,
        senderName: conv.pageName,
        createdAt: now,
        attachments: p.file
          ? [
              {
                kind: fileKind(p.file.mimeType),
                url: buildUploadedMediaUrl(p.file.filename, authStore.idToken || ''),
                name: p.file.originalName,
              },
            ]
          : [],
        replyToId: p.reply?.id,
        pending: true,
      })
    );
    pending.add(conv.id, shown, messages.value);
    messages.value = [...messages.value, ...shown];
    drafts.value = { ...drafts.value, [conv.id]: '' };
    setStaged(conv.id, []);
    replyingTo.value = null;
    post(parts);
  }

  async function react(message: FacebookMessage, emoji: string): Promise<void> {
    const conv = activeConversation.value;
    if (!conv || message.pending) return;
    const before = message.pageReaction || '';
    const next = before === emoji ? '' : emoji;
    const patch = (pageReaction: string) => {
      messages.value = messages.value.map((m) => (m.id === message.id ? { ...m, pageReaction } : m));
    };
    patch(next);
    try {
      await facebookApi.react(conv.pageId, conv.customerId, message.id, next);
    } catch (err) {
      patch(before);
      toast.error((err as Error).message);
    }
  }

  async function hideMessage(message: FacebookMessage): Promise<void> {
    const conv = activeConversation.value;
    if (!conv) return;
    try {
      await facebookApi.hideMessage(conv.pageId, message.id);
      if (activeId.value === conv.id) {
        messages.value = messages.value.filter((m) => m.id !== message.id);
        if (replyingTo.value?.id === message.id) replyingTo.value = null;
      }
      toast.success('Đã xóa khỏi SUPER SONAI');
      void refreshPage(conv.pageId);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function markSeen(conv = activeConversation.value): Promise<void> {
    if (!conv) return;
    try {
      await facebookApi.seen(conv.pageId, conv.customerId);
      toast.success(`Đã báo "đã xem" cho ${conv.customerName}`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  /** Mỗi lần bật là một lượt nghe riêng, lượt cũ tự dừng */
  let listenRun = 0;
  let listening: AbortController | null = null;
  let wakeUp: (() => void) | null = null;

  function pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = window.setTimeout(done, ms);
      function done(): void {
        window.clearTimeout(timer);
        wakeUp = null;
        resolve();
      }
      wakeUp = done;
    });
  }

  function retryFailed(run: number, ids: string[]): void {
    const failed = ids.filter((id) => pageErrors.value[id]);
    if (failed.length === 0) return;
    window.setTimeout(() => {
      const still = failed.filter((id) => enabledPages.value.some((p) => p.id === id));
      if (run === listenRun && still.length > 0) {
        void refreshList(still).then(() => retryFailed(run, still));
      }
    }, RETRY_FAILED_MS);
  }

  async function listen(): Promise<void> {
    const run = ++listenRun;
    let boot = '';
    let seq = 0;
    while (run === listenRun) {
      if (!status.value) await loadStatus();
      if (run !== listenRun) return;
      if (!status.value?.connected || status.value.needsReconnect || !enabledPages.value.length) {
        // Chưa kết nối hoặc worker chưa trả lời: thử lại sau, khỏi phải tải lại trang
        await pause(status.value ? 2_000 : RETRY_MS);
        continue;
      }
      // Trang vừa được bật thì chưa có danh sách
      const missing = enabledPages.value
        .map((p) => p.id)
        .filter((id) => !byPage.value[id] && !pageErrors.value[id]);
      if (missing.length > 0) await refreshList(missing);
      if (run !== listenRun) return;

      const abort = new AbortController();
      listening = abort;
      try {
        const res = await facebookApi.events(seq, boot, !document.hidden, abort);
        if (run !== listenRun) return;
        boot = res.boot;
        seq = res.seq;
        slowPages.value = res.slow;
        const comments = useFacebookCommentsStore();
        if (res.commentPages?.length) void comments.refresh(res.commentPages);
        else void comments.ensure();
        if (res.needsReconnect) await loadStatus();
        else if (res.pages.length > 0) {
          await refreshList(res.pages);
          retryFailed(run, res.pages);
        }
      } catch (err) {
        if (run !== listenRun) return;
        if (err instanceof WorkerOutdatedError) {
          await refreshList();
          await pause(OLD_WORKER_POLL_MS);
          // Cập nhật worker xong thì web tự nhận ra
          await loadStatus();
        } else if (!abort.signal.aborted) {
          await pause(RETRY_MS);
        }
      }
    }
  }

  function onVisible(): void {
    // Vừa quay lại trang: bỏ lượt chờ cũ (có thể đã đứt lúc ngủ) và hỏi lại ngay
    if (document.hidden) return;
    listening?.abort();
    wakeUp?.();
  }

  function setViewing(on: boolean): void {
    viewing.value = on;
  }

  function start(): void {
    document.addEventListener('visibilitychange', onVisible);
    void listen();
  }

  function stop(): void {
    document.removeEventListener('visibilitychange', onVisible);
    listenRun++;
    listening?.abort();
    wakeUp?.();
    status.value = null;
    loadState.value = 'idle';
    byPage.value = {};
    flags.value = {};
    nextCursor.value = {};
    pageErrors.value = {};
    drafts.value = {};
    staged.value = {};
    avatars.value = {};
    avatarIssue.value = '';
    avatarTriedAt.clear();
    useFacebookCommentsStore().reset();
    useFacebookPostsStore().reset();
    selectedPageId.value = 'all';
    select(null);
    cache.clear();
    warming.clear();
    warmedAt.clear();
    pending.clear();
  }

  return {
    status,
    loadState,
    loadError,
    pageErrors,
    listLoading,
    loadingMore,
    canLoadMore,
    selectedPageId,
    activeId,
    activeConversation,
    messages,
    viewKey: pending.viewKey,
    tempOf: pending.tempOf,
    messagesLoading,
    messagesError,
    drafts,
    activeStaged,
    uploading,
    replyingTo,
    waitingByPage,
    avatars,
    avatarIssue,
    enabledPages,
    allConversations,
    waitingCount,
    flagsFor,
    needsReply,
    isUnseen,
    markWaiting,
    isWaiting,
    waitingLabel,
    workerOutdated,
    postsOutdated,
    extrasOutdated,
    openUrl,
    openLogin,
    slowPages,
    isMuted,
    setFlags,
    markRead,
    moderate,
    applyStatus,
    loadStatus,
    retryAvatars,
    refreshList,
    loadMore,
    loadMessages,
    select,
    warm,
    send,
    sendSticker,
    stageFiles,
    stageUploaded,
    unstage,
    react,
    hideMessage,
    markSeen,
    movePage,
    setViewing,
    start,
    stop,
  };
});
