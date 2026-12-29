import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { MAX_GAP_MIN, useGroupShareStore, type ShareGroup } from '@/stores/groupShare';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import { facebookApi, WorkerOutdatedError } from '@/utils/facebookApi';
import type { AccountOption } from '@/utils/facebookRail';
import { buildSharePlan, seededRandom, SHARE_MODES, type ShareMode } from '@/utils/sharePlan';
import { expandSpin } from '@/utils/spintax';

const ACCS_KEY = 'telehub_group_share_accs';
const MODE_KEY = 'telehub_group_share_mode';
const ADMIN_KEY = 'telehub_group_share_page_admin';

export interface ShareAcc {
  id: string;
  page: boolean;
  /** Tên dùng để nhắc và ghi lịch sử, dạng "Trang ..." hoặc "Nick ..." */
  label: string;
  option: AccountOption;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) || 'null') as T | null) || fallback;
  } catch {
    return fallback;
  }
}

/** Lượt share đang soạn: acc nào, nhóm nào, lời dẫn gì, xếp thứ tự ra sao. */
export const useGroupShareDraftStore = defineStore('groupShareDraft', () => {
  const share = useGroupShareStore();
  const fb = useFacebookStore();
  const personal = useFacebookPersonalStore();
  const messenger = useMessengerStore();
  const toast = useToastStore();

  // ── Acc đăng bài ──
  const nickLabel = (id: string): string => `Nick ${messenger.nickName(id)}`;
  const allAccs = computed<ShareAcc[]>(() => [
    ...fb.enabledPages.map((p): ShareAcc => ({
      id: p.id,
      page: true,
      label: `Trang ${p.name}`,
      option: { value: p.id, kind: 'page', id: p.id, name: p.name },
    })),
    ...personal.accounts.map((a): ShareAcc => ({
      id: a.id,
      page: false,
      label: nickLabel(a.id),
      option: { value: a.id, kind: 'nick', id: a.id, name: messenger.nickName(a.id) },
    })),
  ]);
  /** Rỗng = dùng mọi nhóm đã lưu, đăng bằng acc ghi ở từng nhóm */
  const pickedAccs = ref<string[]>(readJson<string[]>(ACCS_KEY, []));
  const accs = computed(() =>
    pickedAccs.value.flatMap((id) => allAccs.value.find((a) => a.id === id) || [])
  );
  function setAccs(ids: string[]): void {
    pickedAccs.value = ids;
    localStorage.setItem(ACCS_KEY, JSON.stringify(ids));
  }
  function flipAcc(id: string): void {
    if (!pickedAccs.value.includes(id)) return setAccs([...pickedAccs.value, id]);
    setAccs(pickedAccs.value.filter((x) => x !== id));
    const label = allAccs.value.find((a) => a.id === id)?.label;
    who.value = Object.fromEntries(Object.entries(who.value).filter(([, name]) => name !== label));
  }
  const groupCount = (id: string): number =>
    share.groups.filter((g) => g.accountIds?.includes(id)).length;

  // Lịch sử lưu theo tên, nên giá trị ở đây là tên chứ không phải mã
  const identities = computed<AccountOption[]>(() => {
    const own = allAccs.value.map((a): AccountOption => ({ ...a.option, value: a.label }));
    const others = [...new Set(share.groups.map((g) => g.identity))].filter(
      (name) => name && !own.some((o) => o.value === name)
    );
    return [
      ...own,
      ...others.map((name): AccountOption => ({ value: name, kind: 'other', id: '', name })),
    ];
  });
  const optionOf = (name: string): AccountOption =>
    identities.value.find((o) => o.value === name) || { value: name, kind: 'other', id: '', name };

  // ── Lấy nhóm từ Facebook ──
  /** Trang → nick quản lý Trang đó, nhớ lần chọn gần nhất */
  const admins = ref<Record<string, string>>(readJson<Record<string, string>>(ADMIN_KEY, {}));
  function setAdmin(pageId: string, nickId: string): void {
    admins.value = { ...admins.value, [pageId]: nickId };
    localStorage.setItem(ADMIN_KEY, JSON.stringify(admins.value));
  }
  const cookieNicks = computed(() => personal.accounts.filter((a) => a.hasCookie));
  /** Nick dùng để đọc nhóm trên Facebook, rỗng = chưa đọc được */
  function readerOf(acc: ShareAcc): string {
    const id = acc.page ? admins.value[acc.id] : acc.id;
    if (cookieNicks.value.some((a) => a.id === id)) return id;
    if (!acc.page) return '';
    // Ưu tiên nick đã lấy Trang này bằng cookie (còn sống trước)
    const via = fb.status?.pages.find((p) => p.id === acc.id)?.viaNickIds || [];
    const linked =
      cookieNicks.value.find((a) => via.includes(a.id) && a.status === 'live') ||
      cookieNicks.value.find((a) => via.includes(a.id));
    if (linked) return linked.id;
    const manager = cookieNicks.value.find((a) => personal.managesPage(a.id, acc.id));
    return (manager || cookieNicks.value[0])?.id || '';
  }
  /** Mã acc đang lấy nhóm */
  const importing = ref('');
  async function importGroups(acc: ShareAcc): Promise<void> {
    const reader = readerOf(acc);
    if (!reader || importing.value) return;
    importing.value = acc.id;
    try {
      const found = acc.page
        ? await facebookApi.pageGroups(reader, acc.id)
        : await facebookApi.personalGroups(acc.id);
      const added = await share.importGroups(acc.id, acc.label, found);
      if (!pickedAccs.value.includes(acc.id)) setAccs([...pickedAccs.value, acc.id]);
      toast.success(`Đọc được ${found.groups.length} nhóm, ${added} nhóm mới`);
      if (!found.complete) toast.info(`Có thể còn thiếu nhóm, thêm tay nếu cần. ${found.note}`);
    } catch (err) {
      toast.error(
        err instanceof WorkerOutdatedError
          ? 'Điện thoại chưa có phần lấy nhóm, hãy cài gói cập nhật mới.'
          : (err as Error).message
      );
    } finally {
      importing.value = '';
    }
  }

  // ── Nhóm ──
  /** Các nhóm đã tick, tính cả nhóm đang bị ẩn vì đổi acc */
  const picked = ref<string[]>([]);
  const caption = ref('');
  /** Lời dẫn riêng của từng nhóm */
  const custom = ref<Record<string, string>>({});
  /** Acc chọn riêng cho từng nhóm */
  const who = ref<Record<string, string>>({});
  const joinedBy = (g: ShareGroup): ShareAcc[] =>
    accs.value.filter((a) => g.accountIds?.includes(a.id));
  const groups = computed(() =>
    accs.value.length ? share.groups.filter((g) => joinedBy(g).length) : share.groups
  );
  const pickedGroups = computed(() => groups.value.filter((g) => picked.value.includes(g.id)));
  function flip(id: string): void {
    picked.value = picked.value.includes(id)
      ? picked.value.filter((x) => x !== id)
      : [...picked.value, id];
  }
  /** Các acc đăng được vào nhóm. Đã chọn riêng một acc cho nhóm thì chỉ dùng acc đó. */
  function identitiesOf(g: ShareGroup): string[] {
    if (who.value[g.id]) return [who.value[g.id]];
    const joined = joinedBy(g).map((a) => a.label);
    return joined.length ? joined : [g.identity].filter(Boolean);
  }

  // ── Thứ tự đăng ──
  const savedMode = localStorage.getItem(MODE_KEY);
  const mode = ref<ShareMode>(SHARE_MODES.find((m) => m.id === savedMode)?.id || 'sequence');
  watch(mode, (m) => localStorage.setItem(MODE_KEY, m));
  const seed = ref(Date.now());
  const shuffle = (): void => void (seed.value = Math.floor(Math.random() * 2 ** 31));
  const plan = computed(() =>
    buildSharePlan(
      mode.value,
      share.posts,
      pickedGroups.value.map((g) => ({
        id: g.id,
        identities: identitiesOf(g),
        single: g.everyDays > 0,
      })),
      seededRandom(seed.value)
    )
  );
  const gapError = computed(() => {
    const { min, max } = share.gap;
    if (typeof min !== 'number' || typeof max !== 'number') return 'Nhập đủ hai số phút nghỉ';
    if (min < 0 || max > MAX_GAP_MIN) return `Khoảng nghỉ từ 0 tới ${MAX_GAP_MIN} phút`;
    return min > max ? 'Phút nghỉ: số đầu phải nhỏ hơn hoặc bằng số sau' : '';
  });
  const duration = computed(() => {
    const gaps = plan.value.items.length - 1;
    if (gaps < 1 || gapError.value) return '';
    const minutes = Math.round((gaps * (share.gap.min + share.gap.max)) / 2);
    if (minutes < 60) return `khoảng ${minutes} phút`;
    return `khoảng ${Math.floor(minutes / 60)} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ''}`;
  });
  /** Chọn cách này mà không khác gì "Lần lượt" thì nhắc, không chặn */
  const note = computed(() => {
    if (!plan.value.items.length) return '';
    const used = new Set(pickedGroups.value.flatMap(identitiesOf)).size;
    if (mode.value === 'alternate' && used < 2)
      return 'Mới có một acc nên chưa xen kẽ được, chọn thêm acc.';
    if (mode.value === 'rotate' && share.posts.length < 2)
      return 'Mới có một bài nên chưa xoay được, chọn thêm bài.';
    return '';
  });
  /** Vì sao chưa bắt đầu được, rỗng = bắt đầu được */
  const blocker = computed(() => {
    if (!share.posts.length)
      return pickedGroups.value.length ? 'Chọn bài cần share' : 'Chọn bài và nhóm để bắt đầu';
    if (!pickedGroups.value.length) return 'Chọn ít nhất một nhóm';
    if (pickedGroups.value.some((g) => !identitiesOf(g).length))
      return 'Có nhóm chưa chọn acc để đăng';
    if (!plan.value.items.length) return 'Đăng chéo cần acc khác với acc có bài';
    return plan.value.items.length > 1 ? gapError.value : '';
  });
  function begin(): void {
    if (blocker.value) return;
    share.begin(
      plan.value.items.map((i) => ({
        ...i,
        caption: expandSpin(custom.value[i.groupId]?.trim() || caption.value.trim()),
      }))
    );
    picked.value = [];
  }

  return {
    allAccs,
    pickedAccs,
    accs,
    setAccs,
    flipAcc,
    groupCount,
    nickLabel,
    identities,
    optionOf,
    cookieNicks,
    setAdmin,
    readerOf,
    importing,
    importGroups,
    picked,
    caption,
    custom,
    who,
    joinedBy,
    groups,
    pickedGroups,
    flip,
    identitiesOf,
    mode,
    shuffle,
    plan,
    duration,
    note,
    blocker,
    begin,
  };
});
