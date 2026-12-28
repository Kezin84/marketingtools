import { computed, reactive, ref, watch, type ComputedRef, type Ref } from 'vue';
import { useAccountsStore } from '@/stores/accounts';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useCrmStore } from '@/stores/crm';
import { useInboxStore } from '@/stores/inbox';
import { orderConvId, useOrdersStore } from '@/stores/orders';
import {
  makeTarget,
  MANY,
  type BulkForm,
  type BulkNick,
  type BulkSource,
  type BulkTarget,
} from '@/utils/bulkForm';
import { crmConvId, crmPlatformOf, customerName, type CrmPlatform } from '@/utils/crmTarget';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { outreachApi, readPeople, type OutreachPlatform } from '@/utils/outreachApi';
import { parseBulkTargetText } from '@/utils/targetParser';

/** Danh sách người nhận của trang Nhắn hàng loạt: lấy từ đâu, ai được chọn, ai bị bỏ qua. */
const DAY = 24 * 3600_000;
const LONG_AGO = 30 * DAY;
/** Tài khoản của chính Telegram */
const TELEGRAM_BOTS = new Set(['777000', '42777', '93372553', '178220800']);

/** Người chọn từ cuộc trò chuyện: điện thoại cần biết đây là mã cuộc trò chuyện chứ không phải link */
export const chatTo = (platform: CrmPlatform, chat: string): string =>
  ['messenger', 'instagram', 'threads'].includes(platform) ? `chat:${chat}` : chat;

export interface PeopleChip {
  id: string;
  label: string;
  n: number;
  test: (t: BulkTarget) => boolean;
}
export type Dropped = 'sent' | 'bad' | '';

// ---- Dữ liệu tải từ điện thoại, giữ lại để đổi mục qua lại không phải tải lại ----
interface Loaded {
  list: BulkTarget[];
  busy: boolean;
  error: string;
  at: number;
}
const loaded = reactive<Record<string, Loaded>>({});
/** Lần nhắn hàng loạt gần nhất, theo khoá người nhận. Telegram theo mã người và @tên */
const sentTimes = reactive<Record<string, number>>({});
const FRESH = 60_000;

async function loadChats(
  platform: OutreachPlatform,
  account: string,
  force = false
): Promise<void> {
  const key = `${platform}:${account}`;
  loaded[key] ??= { list: [], busy: false, error: '', at: 0 };
  const box = loaded[key];
  if (box.busy || (!force && Date.now() - box.at < FRESH)) return;
  box.busy = true;
  try {
    const list = await outreachApi.people(platform, account);
    box.list = list.map((p) => {
      const chat = platform === 'page' ? `${p.ref || ''}:${p.to}` : p.to.replace(/^chat:/, '');
      const t = makeTarget({
        to: p.to,
        name: p.name,
        avatar: p.avatar,
        account,
        until: p.until,
        ref: p.ref || '',
        at: p.at || 0,
        waiting: p.unanswered,
        crmId: platform === 'page' && !p.ref ? '' : crmConvId(platform, account, chat),
      });
      sentTimes[`${platform}:${t.key}`] = p.greetedAt;
      return t;
    });
    box.error = '';
    box.at = Date.now();
  } catch (err) {
    box.error = (err as Error).message;
  } finally {
    box.busy = false;
  }
}

export function useBulkPeople(
  platform: Ref<CrmPlatform>,
  account: Ref<string>,
  nicks: Ref<BulkNick[]>,
  form: ComputedRef<BulkForm>,
  /** Bản trên điện thoại có nhận khách chọn từ hồ sơ không */
  modern: Ref<boolean>
) {
  const accounts = useAccountsStore();
  const crm = useCrmStore();
  const inbox = useInboxStore();
  const orders = useOrdersStore();
  const bulkDm = useBulkDmStore();

  const many = computed(() => account.value === MANY);
  const inScope = computed(
    () => new Set(many.value ? nicks.value.map((n) => n.id) : [account.value])
  );
  const sources = computed<BulkSource[]>(() => {
    const p = platform.value;
    if (p === 'page') return ['chats'];
    if (modern.value) return ['crm', 'chats', 'group', 'paste'];
    // Gói cũ trên điện thoại chỉ biết bấy nhiêu
    if (p === 'zalo' && !many.value) return ['chats', 'group', 'paste'];
    if (p === 'whatsapp' && !many.value) return ['chats', 'paste'];
    return ['paste'];
  });

  const crmPeople = computed(() =>
    Object.values(crm.customers).flatMap((c) => {
      if (c.chatType !== 'private' || crmPlatformOf(c.convId) !== platform.value) return [];
      if (!inScope.value.has(c.accountId)) return [];
      const tele = platform.value === 'telegram';
      return makeTarget({
        to: chatTo(platform.value, c.chatId),
        name: customerName(c),
        account: c.accountId,
        username: tele ? (c.chatUsername || '').replace(/^@+/, '') : '',
        chatId: tele ? c.chatId : '',
        photoBy: tele ? c.accountId : '',
        tags: c.tags,
        crmId: c.convId,
      });
    })
  );
  const source = computed<BulkSource>(() => {
    const { source: wanted } = form.value;
    if (wanted && sources.value.includes(wanted)) return wanted;
    if (sources.value[0] === 'crm' && !crmPeople.value.length) return 'chats';
    return sources.value[0];
  });

  const telegramChats = computed(() => {
    const own = new Set(nicks.value.map((n) => n.id));
    // Nick của mình nhắn với nhau thì không phải khách
    const mine = new Set(accounts.accounts.flatMap((a) => a.telegramUserId || []));
    return inbox.conversations.flatMap((c) => {
      if (c.category !== 'dm' || c.chatType !== 'private' || !own.has(c.accountId)) return [];
      if (!inScope.value.has(c.accountId) || TELEGRAM_BOTS.has(c.chatId)) return [];
      if (/bot$/i.test(c.chatUsername || '') || mine.has(c.chatId)) return [];
      if (c.chatTitle === 'Saved Messages') return [];
      return makeTarget({
        to: c.chatId,
        name: c.chatTitle,
        account: c.accountId,
        username: (c.chatUsername || '').replace(/^@+/, ''),
        chatId: c.chatId,
        photoBy: c.hasPhoto ? c.accountId : '',
        at: c.lastMessageAt,
        waiting: !c.lastMessageOut,
        tags: crm.customers[c.id]?.tags || [],
        crmId: c.id,
      });
    });
  });
  const chatBoxes = computed(() =>
    platform.value === 'telegram'
      ? []
      : [...inScope.value].map((id) => loaded[`${platform.value}:${id}`]).filter(Boolean)
  );
  const pasted = computed(() => {
    const { list } = form.value;
    if (platform.value === 'telegram') {
      const got = parseBulkTargetText(list, { allowTopics: false });
      return {
        people: got.valid.map((p) =>
          makeTarget({ to: p.username, name: p.customName || '', username: p.username })
        ),
        bad: got.invalid.map((b) => b.rawInput),
        repeated: got.duplicates.length,
      };
    }
    if (platform.value === 'page') return { people: [], bad: [], repeated: 0 };
    const got = readPeople(platform.value, list);
    return { ...got, people: got.people.map((p) => makeTarget({ to: p.to, name: p.name })) };
  });

  /** Mọi người ở mục đang mở, chưa tính ai được chọn */
  const all = computed<BulkTarget[]>(() => {
    switch (source.value) {
      case 'crm':
        return crmPeople.value;
      case 'group':
        return form.value.group?.people || [];
      case 'paste':
        return pasted.value.people;
      default:
        return platform.value === 'telegram'
          ? telegramChats.value
          : chatBoxes.value
              .flatMap((b) => b.list)
              .map((t) => ({ ...t, tags: crm.customers[t.crmId]?.tags || [] }));
    }
  });

  const bought = computed(() => {
    const at = new Map<string, number>();
    for (const o of orders.orders) {
      if (o.status !== 'confirmed' && o.status !== 'delivered') continue;
      const id = orderConvId(o);
      at.set(id, Math.max(at.get(id) || 0, o.createdAt));
    }
    return at;
  });
  const chips = computed<PeopleChip[]>(() => {
    const now = Date.now();
    const make = (id: string, label: string, test: PeopleChip['test']): PeopleChip => ({
      id,
      label,
      test,
      n: all.value.filter(test).length,
    });
    const tags = crm.tags
      .filter((t) => t.id !== 'blacklist')
      .map((t) => make(`tag:${t.id}`, t.label, (p) => p.tags.includes(t.id)));
    const any = (): boolean => true;
    let list: PeopleChip[] = [];
    if (source.value === 'crm') {
      list = [
        make('all', 'Tất cả khách', any),
        ...tags,
        make('bought', 'Đã mua hàng', (p) => bought.value.has(p.crmId)),
        make('idle', 'Lâu chưa mua', (p) => {
          const at = bought.value.get(p.crmId);
          return Boolean(at && now - at > LONG_AGO);
        }),
      ];
    } else if (source.value === 'chats') {
      const page = platform.value === 'page';
      list = [
        make('all', page ? 'Nhắn trong 24 giờ qua' : 'Tất cả', any),
        make('wait', 'Đang chờ trả lời', (p) => p.waiting),
        ...(page
          ? tags
          : [
              make('week', 'Nhắn trong 7 ngày', (p) => now - p.at < 7 * DAY),
              make('old', 'Lâu chưa nhắn', (p) => p.at > 0 && now - p.at > LONG_AGO),
              make('never', 'Chưa nhắn bao giờ', (p) => !p.at),
            ]),
      ];
    } else if (source.value === 'group') {
      list = [
        make('all', 'Cả nhóm', any),
        make('plain', 'Trừ quản trị viên', (p) => !p.admin),
      ].filter((c, i) => i === 0 || c.n < all.value.length);
    }
    return list.filter((c) => c.n > 0);
  });

  // ---- Ai được chọn ----
  const pick = computed(() => form.value.picks[source.value]);
  const isPicked = computed(() => {
    const { chips: on, plus, minus } = pick.value;
    const tests = chips.value.filter((c) => on.includes(c.id)).map((c) => c.test);
    // Dán danh sách thì ai cũng được chọn
    if (source.value === 'paste') tests.push(() => true);
    const [added, removed] = [new Set(plus), new Set(minus)];
    return (t: BulkTarget): boolean =>
      !removed.has(t.key) && (added.has(t.key) || tests.some((test) => test(t)));
  });
  const sentAt = (t: BulkTarget): number =>
    platform.value === 'telegram'
      ? Math.max(sentTimes[t.chatId] || 0, sentTimes[t.username.toLowerCase()] || 0)
      : sentTimes[`${platform.value}:${t.key}`] || 0;
  /** Vì sao người này không được gửi, rỗng = sẽ gửi */
  function dropOf(t: BulkTarget): Dropped {
    const f = form.value;
    if (f.skipBad && crm.customers[t.crmId]?.tags.includes('blacklist')) return 'bad';
    const at = f.skipSent ? sentAt(t) : 0;
    return at && (!f.skipDays || Date.now() - at < f.skipDays * DAY) ? 'sent' : '';
  }
  const result = computed(() => {
    const count = { same: 0, sent: 0, bad: 0 };
    const people: BulkTarget[] = [];
    const seen = new Set<string>();
    for (const t of all.value) {
      if (!isPicked.value(t)) continue;
      const why = dropOf(t);
      if (why) {
        count[why]++;
        continue;
      }
      // Khách Telegram nhắn với hai nick thì vẫn là một người
      const who = platform.value === 'telegram' ? t.chatId || t.username.toLowerCase() : t.key;
      if (seen.has(who)) count.same++;
      else {
        seen.add(who);
        people.push(t);
      }
    }
    return { people, ...count };
  });
  /** Chọn hoặc bỏ một loạt người, không đụng tới các nhãn đang bật */
  function setMany(list: BulkTarget[], on: boolean): void {
    const p = pick.value;
    const keys = new Set(list.map((t) => t.key));
    p.plus = p.plus.filter((k) => !keys.has(k));
    p.minus = p.minus.filter((k) => !keys.has(k));
    const test = isPicked.value;
    const left = list.filter((t) => test(t) !== on).map((t) => t.key);
    if (on) p.plus = [...p.plus, ...left];
    else p.minus = [...p.minus, ...left];
  }
  function toggleChip(id: string): void {
    const p = pick.value;
    if (p.chips.includes(id)) p.chips = p.chips.filter((c) => c !== id);
    // "Tất cả" đã gồm mọi nhãn, bật cả hai thì đọc số dễ nhầm
    else p.chips = id === 'all' ? ['all'] : [...p.chips.filter((c) => c !== 'all'), id];
    p.minus = [];
  }

  // ---- Tải ----
  const loading = computed(() => source.value === 'chats' && chatBoxes.value.some((b) => b.busy));
  const error = computed(() =>
    source.value === 'chats' ? chatBoxes.value.find((b) => b.error)?.error || '' : ''
  );
  async function reload(force = true): Promise<void> {
    const p = platform.value;
    if (p === 'telegram' || source.value !== 'chats') return;
    const down = new Set(nicks.value.filter((n) => n.offline).map((n) => n.id));
    await Promise.all(
      [...inScope.value]
        .filter((id) => !many.value || !down.has(id))
        .map((id) => loadChats(p, id, force))
    );
  }
  const sentError = ref(false);
  let asking = 0;
  /** Hỏi điện thoại xem ai đã được nhắn ở đợt trước */
  async function readSent(): Promise<void> {
    if (!modern.value) return;
    const at = ++asking;
    const p = platform.value;
    try {
      if (p === 'telegram') Object.assign(sentTimes, await bulkDm.readSent());
      else {
        const list = all.value;
        if (!list.length) return;
        const times = await outreachApi.sentTo(
          p,
          list.map((t) => ({ to: t.to, account: t.account }))
        );
        list.forEach((t, i) => (sentTimes[`${p}:${t.key}`] = times[i] || 0));
      }
      if (at === asking) sentError.value = false;
    } catch (err) {
      if (at === asking) sentError.value = !(err instanceof WorkerOutdatedError);
    }
  }
  watch([platform, account, source], () => void reload(false), { immediate: true });
  let timer = 0;
  watch(
    () =>
      `${platform.value}|${source.value}|${modern.value}|${all.value.length}|${form.value.list.length}`,
    () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void readSent(), 400);
    },
    { immediate: true }
  );
  watch(
    source,
    (s) => {
      if (s === 'crm' && !orders.orders.length) void orders.load();
    },
    { immediate: true }
  );

  return {
    sources,
    source,
    all,
    chips,
    pick,
    pasted,
    result,
    isPicked,
    dropOf,
    sentAt,
    setMany,
    toggleChip,
    loading,
    error,
    reload,
    readSent,
    sentError,
  };
}
export type BulkPeople = ReturnType<typeof useBulkPeople>;
