import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { getWorkerBaseUrl } from '@/config/firebase';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { pcBrowserApi } from '@/utils/pcBrowserApi';
import {
  DEFAULT_RULES,
  peopleApi,
  type FoundPerson,
  type InviteAction,
  type InviteQueue,
  type InviteRules,
  type InviteState,
  type NewInvite,
  type NewScan,
  type PeopleScan,
  type ScanAction,
  type ScanDetail,
} from '@/utils/peopleApi';

const BUSY_MS = 4_000;
const IDLE_MS = 15_000;
const NICKS_KEY = 'telehub_people_nicks';
const WORDS_KEY = 'telehub_people_words';

function readNicks(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(NICKS_KEY) || '[]') as unknown;
    return Array.isArray(saved) ? saved.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Tìm người, kết bạn: các lần quét và hàng chờ lời mời đều nằm trên điện thoại, ở đây chỉ xem và ra lệnh. */
export const usePeopleStore = defineStore('people', () => {
  const personal = useFacebookPersonalStore();
  const pc = usePcBrowserStore();
  const toast = useToastStore();

  const scans = ref<PeopleScan[]>([]);
  const queues = ref<InviteQueue[]>([]);
  const loadState = ref<'idle' | 'ready' | 'outdated' | 'error'>('idle');
  const loadError = ref('');

  // ---- Nick ----
  const nickName = (id: string): string => {
    const a = personal.accounts.find((x) => x.id === id);
    return a?.note || a?.name || 'Nick đã xoá';
  };
  const queueOf = (nick: string): InviteQueue =>
    queues.value.find((q) => q.nick === nick) || {
      ...DEFAULT_RULES,
      nick,
      paused: false,
      pauseReason: '',
      nextAt: 0,
      items: [],
      today: 0,
      limitNow: DEFAULT_RULES.limit,
      offline: '',
    };
  const waitingOf = (q: InviteQueue): number => q.items.filter(isOpen).length;
  const waitingTotal = computed(() => queues.value.reduce((n, q) => n + waitingOf(q), 0));

  /** Nick đi mời, nhớ cho lần sau */
  const inviters = ref<string[]>(readNicks());
  watch(inviters, (v) => localStorage.setItem(NICKS_KEY, JSON.stringify(v)));
  const pickedNicks = computed(() =>
    inviters.value.filter((id) => personal.accounts.some((a) => a.id === id))
  );
  function flipNick(id: string): void {
    inviters.value = inviters.value.includes(id)
      ? inviters.value.filter((x) => x !== id)
      : [...inviters.value, id];
  }

  // ---- Hỏi điện thoại ----
  let rev = '';
  let viewing = false;
  let timer = 0;
  /** Vừa ra lệnh xong thì câu trả lời của lần hỏi trước đó đã cũ */
  let version = 0;
  let asking: Promise<void> | null = null;
  const load = (): Promise<void> => (asking ??= ask().finally(() => (asking = null)));

  async function ask(): Promise<void> {
    const mine = version;
    try {
      const res = await peopleApi.list(rev);
      if (mine !== version) return;
      if (!res.same) {
        scans.value = res.scans || [];
        queues.value = res.queues || [];
      }
      rev = res.rev;
      loadState.value = 'ready';
      loadError.value = '';
    } catch (err) {
      if (mine !== version) return;
      if (err instanceof WorkerOutdatedError) loadState.value = 'outdated';
      else if (loadState.value !== 'ready') loadState.value = 'error';
      loadError.value = (err as Error).message;
    }
    // Danh sách đang quét dở thì xin lại khi có thêm người
    const s = opened.value;
    if (s && detail.value && s.count !== detail.value.scan.count) await loadDetail();
  }

  function plan(): void {
    window.clearTimeout(timer);
    if (!viewing || loadState.value === 'outdated') return;
    const live =
      scans.value.some((s) => s.state === 'running' || s.state === 'waiting') ||
      queues.value.some((q) => q.items.some((i) => i.state === 'sending'));
    timer = window.setTimeout(
      async () => {
        if (!document.hidden) await load();
        plan();
      },
      live ? BUSY_MS : IDLE_MS
    );
  }
  function setViewing(on: boolean): void {
    viewing = on;
    window.clearTimeout(timer);
    if (on) void load().then(plan);
  }
  async function retry(): Promise<void> {
    loadState.value = 'idle';
    await load();
    plan();
  }
  function took(next: { scans?: PeopleScan[]; queues?: InviteQueue[] }): void {
    version++;
    rev = '';
    if (next.scans) scans.value = next.scans;
    if (next.queues) queues.value = next.queues;
    plan();
  }

  /** Đang chờ điện thoại trả lời một lệnh */
  const acting = ref(false);
  async function act<T>(fn: () => Promise<T>): Promise<T | null> {
    if (acting.value) return null;
    acting.value = true;
    try {
      return await fn();
    } catch (err) {
      if (err instanceof WorkerOutdatedError) loadState.value = 'outdated';
      toast.error((err as Error).message);
      return null;
    } finally {
      acting.value = false;
    }
  }

  // ---- Xem một lần quét ----
  const openedId = ref('');
  const opened = computed(() => scans.value.find((s) => s.id === openedId.value) || null);
  const detail = ref<ScanDetail | null>(null);
  const detailError = ref('');
  const picked = ref<Set<string>>(new Set());
  /** Chỉ hiện bình luận có các từ này */
  const words = ref(localStorage.getItem(WORDS_KEY) || '');
  watch(words, (v) => localStorage.setItem(WORDS_KEY, v));

  let reading = false;
  async function loadDetail(): Promise<void> {
    const id = openedId.value;
    if (!id || reading) return;
    reading = true;
    try {
      const d = await peopleApi.scan(id);
      if (openedId.value !== id) return;
      detail.value = d;
      detailError.value = '';
    } catch (err) {
      if (openedId.value === id) detailError.value = (err as Error).message;
    } finally {
      reading = false;
      // Vừa đổi sang lần quét khác trong lúc đang đọc
      if (openedId.value && openedId.value !== id) void loadDetail();
    }
  }
  function open(id: string): void {
    if (openedId.value === id) return;
    openedId.value = id;
    detail.value = null;
    detailError.value = '';
    picked.value = new Set();
    void loadDetail();
  }

  /** Ai đang ở hàng chờ hay đã mời. Hàng chờ mới hơn danh sách quét nên lấy trước. */
  const states = computed(() => {
    const out = new Map<string, { state: InviteState; nick: string }>();
    for (const [uid, s] of Object.entries(detail.value?.states || {})) {
      // Đang chờ mà hàng chờ không còn nghĩa là vừa bị bỏ ra
      if (s.state === 'sent' || s.state === 'friend') out.set(uid, s);
    }
    for (const q of queues.value) {
      for (const i of q.items) if (i.uid) out.set(i.uid, { state: i.state, nick: q.nick });
    }
    return out;
  });
  const canInvite = (p: FoundPerson): boolean =>
    !['friends', 'sent', 'incoming', 'no'].includes(p.relation) &&
    !p.admin &&
    !personal.accounts.some((a) => a.uid === p.uid) &&
    !['waiting', 'sending', 'sent', 'friend', 'skipped'].includes(
      states.value.get(p.uid)?.state || ''
    );
  const pickedPeople = computed(() =>
    (detail.value?.people || []).filter((p) => picked.value.has(p.uid) && canInvite(p))
  );
  function flip(uids: string[], on: boolean): void {
    const next = new Set(picked.value);
    for (const uid of uids) {
      if (on) next.add(uid);
      else next.delete(uid);
    }
    picked.value = next;
  }

  // ---- Nối máy tính ----
  /**
   * Nick chạy bằng Trình duyệt ảo thì máy tính phải biết điện thoại ở đâu để tới lấy việc.
   * Nối lại mỗi lần cũng không sao vì mã nối giữ nguyên.
   */
  async function linkPc(nicks: string[]): Promise<void> {
    if (!(await pc.refresh(true))) {
      throw new Error('Chưa nối được với máy tính. Mở mục Trình duyệt ảo để nối trước.');
    }
    if (pc.outdated) {
      throw new Error(
        'Phần Trình duyệt ảo trên máy tính đang là bản cũ, cần khởi động lại trên máy tính.'
      );
    }
    const missing = nicks.filter((id) => {
      const uid = personal.accounts.find((a) => a.id === id)?.uid;
      return !uid || !pc.profiles.some((p) => p.fbUid === uid);
    });
    if (missing.length) {
      throw new Error(`Trình duyệt ảo chưa có hồ sơ của ${missing.map(nickName).join(', ')}`);
    }
    const { key } = await peopleApi.pcKey();
    const link = await pcBrowserApi.linkPhone(pc.conn, getWorkerBaseUrl(), key);
    if (link.error) throw new Error(`Máy tính chưa gọi được tới điện thoại. ${link.error}`);
  }

  // ---- Ra lệnh ----
  const startScan = (input: NewScan) =>
    act(async () => {
      if (input.way === 'pc') await linkPc([input.nick]);
      const made = await peopleApi.createScan(input);
      took({ scans: [{ ...made, offline: '' }, ...scans.value] });
      open(made.id);
      return made;
    });
  const controlScan = (id: string, action: ScanAction, title = '') =>
    act(async () => {
      const s = scans.value.find((x) => x.id === id);
      if (action === 'again' && s?.way === 'pc') await linkPc([s.nick]);
      took({ scans: await peopleApi.controlScan(id, action, title) });
      if (action === 'delete' && openedId.value === id) {
        openedId.value = '';
        detail.value = null;
      }
      return true;
    });

  const invite = (people: NewInvite[], nicks: string[], source: string) =>
    act(async () => {
      const pcNicks = nicks.filter((id) => queueOf(id).way === 'pc');
      if (pcNicks.length) await linkPc(pcNicks);
      const res = await peopleApi.invite({
        nicks,
        source,
        people: people.map(({ uid, url, name, avatar }) => ({ uid, url, name, avatar })),
      });
      took({ queues: res.queues });
      const { added, dup } = res;
      if (added) {
        toast.success(`Đã đưa ${added} người vào hàng chờ${dup ? `, bỏ ${dup} người đã có` : ''}`);
      } else toast.info('Những người này đều đã mời hoặc đang chờ mời');
      return res;
    });
  const setRules = (nicks: string[], rules: InviteRules) =>
    act(async () => {
      const old = nicks.filter((id) => queueOf(id).way !== 'pc');
      if (rules.way === 'pc' && old.length) await linkPc(old);
      took(await peopleApi.setRules(nicks, rules));
      return true;
    });
  const controlQueue = (nick: string, action: InviteAction) =>
    act(async () => {
      if (action === 'resume' && queueOf(nick).way === 'pc') await linkPc([nick]);
      took(await peopleApi.control(nick, action));
      return true;
    });
  const drop = (nick: string, ids: string[] = []) =>
    act(async () => {
      took(await peopleApi.drop(nick, ids));
      return true;
    });

  return {
    scans,
    queues,
    loadState,
    loadError,
    nickName,
    queueOf,
    waitingOf,
    waitingTotal,
    pickedNicks,
    flipNick,
    setViewing,
    retry,
    acting,
    openedId,
    opened,
    detail,
    detailError,
    picked,
    words,
    open,
    loadDetail,
    states,
    canInvite,
    pickedPeople,
    flip,
    startScan,
    controlScan,
    invite,
    setRules,
    controlQueue,
    drop,
  };
});

export const isOpen = (i: { state: InviteState }): boolean =>
  i.state === 'waiting' || i.state === 'sending';
