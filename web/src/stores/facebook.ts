import { defineStore } from 'pinia';
import { computed, effectScope, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useChatNamesStore } from '@/stores/chatNames';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment } from '@/types';
import {
  FACEBOOK_COOKIE_PAGES_VERSION,
  FACEBOOK_COOKIE_POST_COMMENT_VERSION,
  FACEBOOK_EXTRAS_VERSION,
  FACEBOOK_POSTS_VERSION,
  FACEBOOK_SEEN_VERSION,
  FACEBOOK_WORKER_VERSION,
  facebookApi,
  WorkerOutdatedError,
  type FacebookConversation,
  type FacebookEvents,
  type FacebookFlagPatch,
  type FacebookFlags,
  type FacebookMessage,
  type FacebookModeration,
  type FacebookStatus,
} from '@/utils/facebookApi';
import { crmConvId } from '@/utils/crmTarget';
import { waitForNews } from '@/utils/eventLine';
import { announceFacebook } from '@/utils/facebookAlert';
import { createReadQueue, pageVisible } from '@/utils/readQueue';
import {
  createChatCache,
  createOutbox,
  createPendingBook,
  holdPage,
  newTempId,
  sendFileFrom,
  swapTemp,
} from '@/utils/outgoing';
import { timeSend, type SendTimer } from '@/utils/sendNotes';
import { dropUpload, previewUrl, startUploads, startVoice, uploaded } from '@/utils/uploads';
import type { VoiceClip } from '@/utils/voice/clip';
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
const NO_TEXT = '[Ảnh, nhãn dán hoặc tệp]';
const AVATAR_BATCH = 25;
const AVATAR_RETRY_MS = 10 * 60_000;

/** Một phần của lần bấm gửi: một tệp, hoặc phần chữ */
interface OutgoingPart {
  chat: string;
  timer: SendTimer;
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
  const names = useChatNamesStore();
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
  const pageOrder = ref<string[]>(loadPageOrder());

  const avatars = ref<Record<string, string>>({});
  /** Lý do chưa có ảnh khách, rỗng = bình thường */
  const avatarIssue = ref('');
  const avatarTriedAt = new Map<string, number>();
  let avatarBusy = false;

  /** Đang đứng ở tab Facebook thì hỏi tin mới dày hơn */
  const viewing = ref(false);
  /** Trang tin nhắn đứng đầu, sau đó là các ô của trang chia màn hình */
  const sessions = shallowRef<Session[]>([]);
  const openIn = (id: string): Session[] =>
    sessions.value.filter((x) => x.open.activeId.value === id);
  const isOpen = (id: string): boolean => openIn(id).length > 0;

  const enabledPages = computed(() => {
    const rank = new Map(pageOrder.value.map((id, i) => [id, i]));
    return (status.value?.pages.filter((p) => p.enabled) || [])
      .map((p, i) => ({ p, at: rank.get(p.id) ?? pageOrder.value.length + i }))
      .sort((a, b) => a.at - b.at)
      .map((x) => x.p);
  });
  /** Trang này có kết nối Graph API đang hoạt động hay không */
  const hasPageApi = (p: { hasApi?: boolean }): boolean =>
    Boolean(status.value?.connected && !status.value.needsReconnect && p.hasApi !== false);
  /** Trang này có gắn với nick cá nhân dùng cookie hay không */
  const hasPageCookie = (p: { viaNickIds?: string[] }): boolean =>
    Boolean(p.viaNickIds && p.viaNickIds.length > 0);
  const cookiePostCommentReady = computed(
    () => (status.value?.version || 0) >= FACEBOOK_COOKIE_POST_COMMENT_VERSION
  );
  /** Các Trang đang bật và có API (dùng cho hộp thư, gọi điện, story, tự động trả lời) */
  const apiEnabledPages = computed(() => enabledPages.value.filter(hasPageApi));
  /** Các Trang đăng được bài lên tường (API có quyền hoặc cookie) */
  const postEnabledPages = computed(() =>
    enabledPages.value.filter(
      (p) =>
        (hasPageApi(p) && Boolean(status.value?.canPost) && !postsOutdated.value) ||
        (cookiePostCommentReady.value && hasPageCookie(p))
    )
  );
  /** Các Trang đọc và trả lời được bình luận (API có quyền hoặc cookie) */
  const commentEnabledPages = computed(() =>
    enabledPages.value.filter(
      (p) =>
        (hasPageApi(p) && Boolean(status.value?.canComment) && !postsOutdated.value) ||
        (cookiePostCommentReady.value && hasPageCookie(p))
    )
  );
  /** Khách đã đổi tên trên SUPER SONAI thì hiện tên đó */
  function withName(c: FacebookConversation): FacebookConversation {
    const real = c.realName ?? c.customerName;
    const own = names.own(crmConvId('page', c.pageId, `${c.id}:${c.customerId}`));
    if (own) return { ...c, customerName: own, realName: real };
    return c.realName === undefined ? c : { ...c, customerName: real, realName: undefined };
  }
  const allConversations = computed(() =>
    apiEnabledPages.value
      .flatMap((p) => (byPage.value[p.id] || []).map(withName))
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
  const cookiePagesOutdated = computed(
    () => (status.value?.version || 0) < FACEBOOK_COOKIE_PAGES_VERSION
  );
  /** Trang đang gần hết hạn mức gọi Facebook nên tin mới hiện chậm: id → số giây */
  const slowPages = ref<Record<string, number>>({});

  /** Khách đang tắt thông báo thì không tính vào số đỏ, giống các nền tảng khác */
  const isLoud = (c: FacebookConversation): boolean =>
    isWaiting(c) && isUnseen(c) && !isMuted(c);
  const waitingCount = computed(() => allConversations.value.filter(isLoud).length);
  const waitingByPage = computed<Record<string, number>>(() =>
    Object.fromEntries(
      apiEnabledPages.value.map((p) => [
        p.id,
        (byPage.value[p.id] || []).filter(isLoud).length,
      ])
    )
  );
  const canLoadMore = computed(() =>
    apiEnabledPages.value.some(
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
    const apiBefore = apiEnabledPages.value.map((p) => p.id).join();
    status.value = next;
    loadState.value = 'ready';
    loadError.value = '';
    const on = new Set(apiEnabledPages.value.map((p) => p.id));
    byPage.value = Object.fromEntries(Object.entries(byPage.value).filter(([id]) => on.has(id)));
    nextCursor.value = Object.fromEntries(
      Object.entries(nextCursor.value).filter(([id]) => on.has(id))
    );
    pageErrors.value = {};
    if (selectedPageId.value !== 'all' && !on.has(selectedPageId.value)) {
      selectedPageId.value = 'all';
    }
    if (main.open.activeId.value && !main.open.activeConversation.value) select(null);
    void useFacebookCommentsStore().ensure();
    // Vừa đổi Trang API thì khỏi chờ hết lượt nghe đang dở
    if (apiEnabledPages.value.map((p) => p.id).join() !== apiBefore) {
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

  /** Dòng của khách mình vừa nhắn, hiện ngay chứ không chờ Facebook */
  interface SentRow {
    /** Giờ của bản Facebook trả về trước đó, khác đi là đã có bản mới */
    baseAt: number;
    /** Gửi lỗi thì trở lại bản này */
    restore: FacebookConversation;
    shown: Partial<FacebookConversation>;
    /** Rỗng = đã gửi xong */
    tempId: string;
  }
  const sentRows = new Map<string, SentRow>();
  function patchRow(conv: FacebookConversation, patch: Partial<FacebookConversation>): void {
    byPage.value = {
      ...byPage.value,
      [conv.pageId]: (byPage.value[conv.pageId] || []).map((c) =>
        c.id === conv.id ? { ...c, ...patch } : c
      ),
    };
  }
  function showInRow(conv: FacebookConversation, tempId: string, text: string): void {
    const row = (byPage.value[conv.pageId] || []).find((c) => c.id === conv.id);
    if (!row) return;
    const shown = {
      lastText: text || NO_TEXT,
      lastFromCustomer: false,
      unanswered: [],
      updatedAt: Date.now(),
    };
    const { baseAt = row.updatedAt, restore = row } = sentRows.get(conv.id) || {};
    sentRows.set(conv.id, { baseAt, restore, shown, tempId });
    patchRow(conv, shown);
  }
  function withSent(c: FacebookConversation): FacebookConversation {
    const sent = sentRows.get(c.id);
    if (!sent) return c;
    if (c.updatedAt !== sent.baseAt) {
      // Bản mới là tin mình gửi trước đó, tin sau còn đang đi thì vẫn hiện tin sau
      if (!sent.tempId || c.lastFromCustomer) {
        sentRows.delete(c.id);
        return c;
      }
      sentRows.set(c.id, { ...sent, baseAt: c.updatedAt, restore: c });
    }
    return { ...c, ...sent.shown };
  }

  function mergePage(pageId: string, fresh: FacebookConversation[]): void {
    const known = byPage.value[pageId];
    if (known) {
      const before = new Map(known.map((c) => [c.id, c]));
      const incoming = fresh.filter((c) => {
        const at = sentRows.get(c.id)?.baseAt ?? before.get(c.id)?.updatedAt;
        return c.lastFromCustomer && c.updatedAt > (at ?? newestAt(known));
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
      [pageId]: [...fresh.map(withSent), ...(known || []).filter((c) => !freshIds.has(c.id))],
    };
  }

  function alertFor(list: FacebookConversation[], pageId: string): void {
    announceFacebook(
      { id: pageId, name: list[0].pageName },
      list.map((c) => ({
        id: `fb_${c.id}`,
        name: withName(c).customerName,
        avatarUrl: avatars.value[c.customerId] || '',
        text: c.lastText,
        count: c.unanswered?.length || 1,
        at: c.updatedAt,
        url: `/facebook?conv=${encodeURIComponent(c.id)}`,
        onScreen: openIn(c.id).some((x) => x !== main || viewing.value),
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
  /** Tự đánh dấu chưa rep. Đang mở thì số bị xóa ngay, nên phải đóng trước. */
  function markWaiting(conv: FacebookConversation): Promise<boolean> {
    for (const x of openIn(conv.id)) x.gone();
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
    if (!apiEnabledPages.value.some((x) => x.id === pageId)) return;
    const no = (requestNo.get(pageId) || 0) + 1;
    requestNo.set(pageId, no);
    const version = flagsVersion;
    let error = '';
    try {
      const res = await facebookApi.conversations(pageId);
      // Kết quả của lần hỏi cũ về trễ thì bỏ
      if (no < (appliedNo.get(pageId) || 0)) return;
      if (!apiEnabledPages.value.some((x) => x.id === pageId)) return;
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

  async function refreshList(ids = apiEnabledPages.value.map((p) => p.id)): Promise<void> {
    loadingPages.value++;
    const stampOf = (x: Session): number | undefined => x.open.activeConversation.value?.updatedAt;
    const before = new Map(sessions.value.map((x) => [x, stampOf(x)]));
    try {
      const queue = [...ids];
      const next = async () => {
        for (let id = queue.shift(); id; id = queue.shift()) await refreshPage(id);
      };
      await Promise.all([next(), next(), next()]);
    } finally {
      loadingPages.value--;
    }
    for (const x of sessions.value) {
      if (before.has(x) && stampOf(x) !== before.get(x)) void x.open.loadMessages(true);
    }
    void loadAvatars();
  }

  async function loadAvatars(): Promise<void> {
    if (avatarBusy) return;
    avatarBusy = true;
    try {
      const now = Date.now();
      for (const p of apiEnabledPages.value) {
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
      const targets = apiEnabledPages.value.filter(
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
    if (isOpen(id) || warming.has(id)) return;
    if (cache.get(id) && warmedAt.get(id) === updatedAt) return;
    const job = facebookApi.messages(conv.pageId, id).catch(() => undefined);
    warming.set(id, job);
    warmedAt.set(id, updatedAt);
    const list = await job;
    if (warming.get(id) !== job) return;
    warming.delete(id);
    if (!list?.length) warmedAt.delete(id);
    else if (!isOpen(id)) cache.put(id, list);
  }

  function setStaged(convId: string, list: MediaAttachment[]): void {
    staged.value = { ...staged.value, [convId]: list };
  }

  const post = createOutbox<OutgoingPart>(
    async ({ conv, timer, tempId, text, file: chosen, sticker, reply }) => {
      timer.onTurn();
      const file = sticker
        ? await toFile(conv.pageId, sticker)
        : chosen && (await holdPage(uploaded(chosen)));
      if (file) timer.onUploaded();
      const sentTo = await (file
        ? holdPage(
            sendFileFrom(`page:${conv.pageId}`, () =>
              facebookApi.sendAttachment(conv.pageId, conv.customerId, {
                filename: file.filename,
                mimeType: file.mimeType,
                name: file.originalName,
              })
            )
          )
        : facebookApi.send(conv.pageId, conv.customerId, text, reply?.id));
      timer.done(sentTo, 'Facebook');
      const { messageId } = sentTo;
      const open = openIn(conv.id);
      const temp = open.flatMap((x) => x.open.messages.value).find((m) => m.id === tempId);
      if (temp) {
        const sent = { ...temp, id: messageId, pending: false };
        pending.settle(conv.id, tempId, sent);
        for (const x of open) {
          x.open.messages.value = swapTemp(x.open.messages.value, tempId, sent);
        }
      } else pending.take(conv.id, tempId);
      // Danh sách vừa được làm mới trước khi có tin này. Khách nhắn chen vào thì giữ tin của khách.
      const inRow = sentRows.get(conv.id);
      const row = (byPage.value[conv.pageId] || []).find((c) => c.id === conv.id);
      if (!inRow && row && !row.lastFromCustomer) showInRow(row, '', text);
      else if (inRow && row) {
        const shown = { ...inRow.shown, lastText: text || NO_TEXT };
        sentRows.set(conv.id, {
          ...inRow,
          restore: { ...inRow.restore, ...shown },
          tempId: inRow.tempId === tempId ? '' : inRow.tempId,
        });
      }
      if (flagsFor(conv).marked) void setFlags(conv, { marked: false });
    },
    (parts, err) => {
      const { chat } = parts[0];
      for (const p of parts) p.timer.drop();
      const inRow = sentRows.get(chat);
      if (inRow && parts.some((p) => p.tempId === inRow.tempId)) {
        sentRows.delete(chat);
        patchRow(inRow.restore, inRow.restore);
      }
      // Phần nào đã thấy hiện lên rồi thì coi như đã gửi, không trả lại để khỏi gửi hai lần
      const back = parts.filter((p) => pending.take(chat, p.tempId));
      const gone = new Set(back.map((p) => p.tempId));
      for (const { open } of openIn(chat)) {
        open.messages.value = open.messages.value.filter((m) => !gone.has(m.id));
      }
      // Phần nào chưa gửi được thì trả về ô nhập, giữ cả phần vừa gõ thêm
      const files = back.flatMap((p) => p.file || []);
      if (files.length > 0) setStaged(chat, [...files, ...(staged.value[chat] || [])]);
      const texts = [...back.map((p) => p.text), drafts.value[chat] || ''].filter(Boolean);
      drafts.value = { ...drafts.value, [chat]: texts.join('\n') };
      const reply = back.find((p) => p.reply)?.reply;
      for (const { open } of openIn(chat)) {
        if (reply && !open.replyingTo.value) open.replyingTo.value = reply;
      }
      toast.error(err.message);
    }
  );

  const toFile = (pageId: string, sticker: StickerRef): Promise<MediaAttachment> =>
    stickerApi.upload(stickerAccountOf(pageId), sticker).catch((err: unknown) => {
      throw err instanceof WorkerOutdatedError
        ? new Error('Cần cài gói mới trên điện thoại mới gửi được nhãn dán và GIF')
        : err;
    });

  // ---- Cuộc trò chuyện đang mở. Trang tin nhắn có một, trang chia màn hình mỗi ô có một ----

  /** saved = khách của một ô, giữ lại vì khách cũ có thể chưa nằm trong danh sách đã tải */
  function createSession(saved?: FacebookConversation, onGone?: () => void) {
    /** Đang thật sự đọc, chỉ khi đó tin mới được tính là đã xem */
    const reading = saved ? ref(false) : viewing;
    const activeId = ref<string | null>(null);
    const messages = ref<FacebookMessage[]>([]);
    const messagesLoading = ref(false);
    const messagesError = ref('');
    const replyingTo = ref<FacebookMessage | null>(null);

    const activeStaged = computed(() => (activeId.value && staged.value[activeId.value]) || []);
    const activeConversation = computed(
      () => allConversations.value.find((c) => c.id === activeId.value) ||
        (saved?.id === activeId.value ? withName(saved) : null)
    );

    // Khách đang mở trên màn hình thì xóa số đỏ, khách không thấy "đã xem"
    watch(
      () => {
        const c = activeConversation.value;
        return c && reading.value && pageVisible.value && isUnseen(c) ? c : null;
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
      if (id) reads.forget(id);
      activeId.value = id;
      if (leaving && !isOpen(leaving)) pending.release(leaving);
      messages.value = id ? [...(cache.get(id) || []), ...pending.of(id)] : [];
      messagesError.value = '';
      messagesLoading.value = false;
      replyingTo.value = null;
      if (id) void loadMessages();
    }

    function stageUploaded(files: MediaAttachment[]): void {
      const id = activeId.value;
      if (!id) return;
      const list = [...(staged.value[id] || []), ...files];
      if (list.length > MAX_FILES) toast.error(`Mỗi lần gửi tối đa ${MAX_FILES} tệp`);
      setStaged(id, list.slice(0, MAX_FILES));
    }

    function stageFiles(files: File[]): void {
      const id = activeId.value;
      if (!id || files.length === 0) return;
      const ok = files.filter((f) => f.size <= MAX_FACEBOOK_FILE_BYTES);
      if (ok.length < files.length) toast.error('Facebook chỉ nhận tệp tối đa 25 MB');
      const room = MAX_FILES - (staged.value[id]?.length || 0);
      if (ok.length > room) toast.error(`Mỗi lần gửi tối đa ${MAX_FILES} tệp`);
      if (ok.length === 0 || room <= 0) return;
      setStaged(id, [...(staged.value[id] || []), ...startUploads(ok.slice(0, room))]);
    }

    function unstage(fileId: string): void {
      dropUpload(fileId);
      const id = activeId.value;
      if (id) setStaged(id, (staged.value[id] || []).filter((f) => f.id !== fileId));
    }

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
      showInRow(conv, shown.id, '');
      if (open) messages.value = [...messages.value, shown];
      post([
        {
          chat: conv.id,
          timer: timeSend(shown.id),
          conv,
          tempId: shown.id,
          text: '',
          sticker,
          reply: null,
        },
      ]);
    }

    /** Hiện tin ngay rồi gửi lần lượt ở dưới nền, gõ và gửi tiếp được luôn */
    function send(text: string): void {
      const conv = activeConversation.value;
      const files = activeStaged.value;
      if (!conv || (!text.trim() && files.length === 0)) return;
      push(text.trim(), files);
      drafts.value = { ...drafts.value, [conv.id]: '' };
      setStaged(conv.id, []);
      replyingTo.value = null;
    }
    /** Tin thoại đi riêng, tệp và chữ đang soạn vẫn để đó. usedText = đọc từ chính chữ đang soạn */
    function sendVoice(clip: VoiceClip, usedText: boolean): void {
      const conv = activeConversation.value;
      if (!conv) return;
      push('', [startVoice(clip)]);
      if (usedText) drafts.value = { ...drafts.value, [conv.id]: '' };
    }
    function push(clean: string, files: MediaAttachment[]): void {
      const conv = activeConversation.value;
      if (!conv) return;
      const part = (file?: MediaAttachment) => {
        const tempId = newTempId();
        return {
          chat: conv.id,
          conv,
          tempId,
          timer: timeSend(tempId, file ? [file.id] : []),
          file,
        };
      };
      const parts: OutgoingPart[] = files.map((file) => ({
        ...part(file),
        text: '',
        reply: null,
      }));
      if (clean) parts.push({ ...part(), text: clean, reply: replyingTo.value });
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
                  url: previewUrl(p.file, authStore.idToken || ''),
                  name: p.file.originalName,
                  ...(p.file.voice ? { voice: p.file.voice } : {}),
                },
              ]
            : [],
          replyToId: p.reply?.id,
          pending: true,
        })
      );
      pending.add(conv.id, shown, messages.value);
      const newest = shown[shown.length - 1];
      showInRow(conv, newest.id, newest.text);
      messages.value = [...messages.value, ...shown];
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

    return {
      reading,
      /** Cuộc này bị đóng từ chỗ khác */
      gone: onGone || (() => select(null)),
      open: {
        activeId,
        activeConversation,
        messages,
        messagesLoading,
        messagesError,
        activeStaged,
        replyingTo,
        loadMessages,
        select,
        send,
        sendSticker,
        sendVoice,
        stageFiles,
        stageUploaded,
        unstage,
        react,
        hideMessage,
        markSeen,
      },
    };
  }
  type Session = ReturnType<typeof createSession>;

  const main = createSession();
  const { select } = main.open;
  sessions.value = [main];

  /** Mở thêm một khách cho một ô, không đụng tới trang tin nhắn */
  function openPane(conv: FacebookConversation, onGone: () => void) {
    const scope = effectScope(true);
    const session = scope.run(() => createSession(conv, onGone)) as Session;
    sessions.value = [...sessions.value, session];
    session.open.select(conv.id);
    return {
      open: session.open,
      setReading(on: boolean): void {
        session.reading.value = on;
      },
      close(): void {
        session.open.select(null);
        sessions.value = sessions.value.filter((x) => x !== session);
        scope.stop();
      },
    };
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
      const still = failed.filter((id) => apiEnabledPages.value.some((p) => p.id === id));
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
      if (!status.value?.connected || status.value.needsReconnect || !apiEnabledPages.value.length) {
        // Chưa kết nối hoặc chưa bật Trang API: thử lại sau, khỏi phải tải lại trang
        await pause(status.value ? 2_000 : RETRY_MS);
        continue;
      }
      // Trang API vừa được bật thì chưa có danh sách
      const missing = apiEnabledPages.value
        .map((p) => p.id)
        .filter((id) => !byPage.value[id] && !pageErrors.value[id]);
      if (missing.length > 0) await refreshList(missing);
      if (run !== listenRun) return;

      const abort = new AbortController();
      listening = abort;
      try {
        const res = await waitForNews<FacebookEvents>(
          'facebook/events',
          { since: String(seq), boot, active: document.hidden ? '0' : '1' },
          abort
        );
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
    window.addEventListener('online', onVisible);
    void listen();
  }

  function stop(): void {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onVisible);
    sentRows.clear();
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
    for (const x of sessions.value) x.open.select(null);
    cache.clear();
    warming.clear();
    warmedAt.clear();
    pending.clear();
  }

  return {
    ...main.open,
    openPane,
    status,
    loadState,
    loadError,
    pageErrors,
    listLoading,
    loadingMore,
    canLoadMore,
    selectedPageId,
    viewKey: pending.viewKey,
    tempOf: pending.tempOf,
    drafts,
    waitingByPage,
    avatars,
    avatarIssue,
    enabledPages,
    apiEnabledPages,
    postEnabledPages,
    commentEnabledPages,
    hasPageApi,
    hasPageCookie,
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
    cookiePagesOutdated,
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
    warm,
    movePage,
    setViewing,
    start,
    stop,
  };
});
