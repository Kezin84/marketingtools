<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Shuffle,
  X,
} from 'lucide-vue-next';
import AccountAvatar from '@/components/facebook/AccountAvatar.vue';
import AccountSelect from '@/components/facebook/AccountSelect.vue';
import PageManagerSelect from '@/components/facebook/PageManagerSelect.vue';
import GroupShareForm from '@/components/facebook/GroupShareForm.vue';
import GroupShareRun from '@/components/facebook/GroupShareRun.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { MAX_GAP_MIN, normalizeGroupUrl, useGroupShareStore, type ShareGroup } from '@/stores/groupShare';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalCommentsStore } from '@/stores/personalComments';
import { useToastStore } from '@/stores/toast';
import { expandSpin } from '@/utils/spintax';
import { facebookApi, WorkerOutdatedError } from '@/utils/facebookApi';
import type { AccountOption } from '@/utils/facebookRail';
import { buildSharePlan, seededRandom, SHARE_MODES, type ShareMode } from '@/utils/sharePlan';
import { formatDateTimeVN, formatRelativeTime } from '@/utils/time';

const store = useGroupShareStore();
const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const posts = useFacebookPostsStore();
const toast = useToastStore();
const confirm = useConfirmStore();
const walls = usePersonalCommentsStore();
const messenger = useMessengerStore();

const SOURCE_KEY = 'telehub_group_share_source';
const ACCS_KEY = 'telehub_group_share_accs';
const MODE_KEY = 'telehub_group_share_mode';
const ADMIN_KEY = 'telehub_group_share_page_admin';

onMounted(() => {
  store.start();
  void personal.load(personal.loadState === 'ready');
});
onBeforeUnmount(() => store.stop());

const nickLabel = (id: string): string => `Nick ${messenger.nickName(id)}`;

// ── Acc có bài ──
/** all, page:ID hoặc nick:ID */
const pickedSource = ref(localStorage.getItem(SOURCE_KEY) || 'all');
/** Trang vừa tắt hoặc nick vừa xóa thì quay về mọi Trang */
const source = computed({
  get: () => {
    const id = pickedSource.value.slice(5);
    const list = pickedSource.value.startsWith('nick:') ? personal.accounts : fb.enabledPages;
    return list.some((x) => x.id === id) ? pickedSource.value : 'all';
  },
  set: (v) => {
    pickedSource.value = v;
    localStorage.setItem(SOURCE_KEY, v);
  },
});
const sourceNick = computed(() => (source.value.startsWith('nick:') ? source.value.slice(5) : ''));
const sourcePages = computed(() =>
  fb.enabledPages.map((p) => p.id).filter((id) => source.value === 'all' || source.value === `page:${id}`)
);
function loadPosts(): void {
  if (sourceNick.value) void walls.load(sourceNick.value);
  else if (sourcePages.value.length) void posts.load('published', false, sourcePages.value);
}
// Mở thẳng trang này thì danh sách Trang và nick về sau, phải chờ có mới tải bài được
watch(
  () => sourceNick.value || sourcePages.value.join(),
  (ids) => {
    if (ids) loadPosts();
  },
  { immediate: true }
);
const postsLoading = computed(() =>
  sourceNick.value ? Boolean(walls.busy[sourceNick.value]) : posts.lists.published.loading
);
function reloadPosts(): void {
  if (sourceNick.value) void walls.refresh(sourceNick.value);
  else loadPosts();
}
/** Chưa có bài nào thì danh sách luôn mở, chọn bài đầu tiên xong thì thu lại */
const addingPosts = ref(false);
const isPicked = (id: string): boolean => store.posts.some((p) => p.id === id);
const postLink = ref('');
async function addPostLink(): Promise<void> {
  if (!postLink.value.trim()) return;
  if (await walls.add(sourceNick.value, postLink.value.trim())) postLink.value = '';
}

/** Chỉ là tên để nhắc, việc chuyển nick hay Trang vẫn làm trên Facebook */
const identities = computed(() => [
  ...new Set([
    ...fb.enabledPages.map((p) => `Trang ${p.name}`),
    ...personal.accounts.map((a) => nickLabel(a.id)),
    ...store.groups.map((g) => g.identity),
  ]),
].filter(Boolean));

interface PostRow {
  id: string;
  pageName: string;
  /** Bài của Trang thì bỏ trống, store tự ghép từ tên Trang */
  owner?: string;
  message: string;
  permalink: string;
  createdAt: number;
  picture: string;
}
const recent = computed<PostRow[]>(() => {
  const nick = sourceNick.value;
  const rows: PostRow[] = nick
    ? (walls.walls[nick]?.posts || []).map((p) => ({
        id: p.id,
        pageName: nickLabel(nick),
        owner: nickLabel(nick),
        message: p.text,
        permalink: p.url,
        createdAt: p.createdAt,
        picture: '',
      }))
    : sourcePages.value.flatMap((id) => posts.lists.published.items[id] || []);
  return rows
    .filter((p) => p.permalink)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 30);
});
const postsNote = computed(() => {
  if (sourceNick.value) {
    return walls.errors[sourceNick.value] || 'Chưa có bài nào của nick này. Bấm Tải bài, hoặc dán link bài.';
  }
  if (posts.lists.published.loading) return 'Đang tải bài của Trang...';
  return (
    sourcePages.value.map((id) => posts.lists.published.errors[id]).find(Boolean) ||
    'Chưa có bài nào đã đăng từ các Trang đang bật.'
  );
});

// ── Chọn nhóm ──
/** Các nhóm đã tick, tính cả nhóm đang bị ẩn vì đổi acc */
const picked = ref<string[]>([]);
const caption = ref('');
const custom = reactive<Record<string, string>>({});
const who = reactive<Record<string, string>>({});
const search = ref('');
/** Mã các nick và Trang sẽ đăng bài. Rỗng = dùng mọi nhóm đã lưu, đăng bằng acc ghi ở từng nhóm. */
const pickedAccs = ref<string[]>(readJson<string[]>(ACCS_KEY, []));
function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) || 'null') as T | null) || fallback;
  } catch {
    return fallback;
  }
}
function setAccs(ids: string[]): void {
  pickedAccs.value = ids;
  localStorage.setItem(ACCS_KEY, JSON.stringify(ids));
}
function removeAcc(acc: ShareAcc): void {
  setAccs(pickedAccs.value.filter((id) => id !== acc.id));
  for (const [groupId, name] of Object.entries(who)) if (name === acc.label) delete who[groupId];
}
interface ShareAcc {
  id: string;
  page: boolean;
  /** Tên dùng để nhắc và ghi lịch sử */
  label: string;
  option: AccountOption;
}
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
const accs = computed(() => pickedAccs.value.flatMap((id) => allAccs.value.find((a) => a.id === id) || []));
const accChoices = computed(() => allAccs.value.filter((a) => !pickedAccs.value.includes(a.id)).map((a) => a.option));
const groupCount = (id: string): number => store.groups.filter((g) => g.accountIds?.includes(id)).length;
const cookieNicks = computed(() => personal.accounts.filter((a) => a.hasCookie));
/** Trang → nick quản lý Trang đó, nhớ lần chọn gần nhất */
const admins = ref<Record<string, string>>(readJson<Record<string, string>>(ADMIN_KEY, {}));
function setAdmin(pageId: string, nickId: string): void {
  admins.value = { ...admins.value, [pageId]: nickId };
  localStorage.setItem(ADMIN_KEY, JSON.stringify(admins.value));
}
/** Nick dùng để đọc nhóm trên Facebook, rỗng = chưa đọc được */
function readerOf(acc: ShareAcc): string {
  const id = acc.page ? admins.value[acc.id] : acc.id;
  if (cookieNicks.value.some((a) => a.id === id)) return id;
  if (!acc.page) return '';
  const manager = cookieNicks.value.find((a) => personal.managesPage(a.id, acc.id));
  return (manager || cookieNicks.value[0])?.id || '';
}
const accGroups = computed(() =>
  accs.value.length ? store.groups.filter((g) => accs.value.some((a) => g.accountIds?.includes(a.id))) : store.groups
);
const shownGroups = computed(() => {
  const q = search.value.trim().toLowerCase();
  return q ? accGroups.value.filter((g) => g.name.toLowerCase().includes(q)) : accGroups.value;
});
/** Các acc đăng được vào nhóm. Đã chọn riêng một acc cho nhóm thì chỉ dùng acc đó. */
function identitiesOf(g: ShareGroup): string[] {
  if (who[g.id]) return [who[g.id]];
  const joined = accs.value.filter((a) => g.accountIds?.includes(a.id)).map((a) => a.label);
  return joined.length ? joined : [g.identity].filter(Boolean);
}
function setWho(g: ShareGroup, name: string): void {
  // Đang mở vì chưa chọn acc, chọn xong vẫn để mở cho viết lời dẫn
  opened.value = g.id;
  who[g.id] = name;
}
function whoText(g: ShareGroup): string {
  const names = identitiesOf(g);
  if (!names.length) return 'Chưa chọn acc để đăng';
  return names.length > 1 ? `${names.length} acc đăng được, xếp theo cách đăng` : `Đăng bằng ${names[0]}`;
}
/** Nhóm đang mở phần tùy chỉnh. Nhóm chưa chọn acc để đăng thì luôn mở. */
const opened = ref('');
const isOpen = (g: ShareGroup): boolean => opened.value === g.id || !identitiesOf(g).length;

const somePicked = computed(() => shownGroups.value.some((g) => picked.value.includes(g.id)));
const allPicked = computed(
  () => shownGroups.value.length > 0 && shownGroups.value.every((g) => picked.value.includes(g.id))
);
/** Chỉ đụng tới các nhóm đang hiện, nhóm đã chọn mà bị ô tìm kiếm ẩn đi vẫn giữ nguyên */
function toggleAll(): void {
  const shown = shownGroups.value.map((g) => g.id);
  const others = picked.value.filter((id) => !shown.includes(id));
  picked.value = allPicked.value ? others : [...others, ...shown];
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
    const added = await store.importGroups(acc.id, acc.label, found);
    toast.success(`Đọc được ${found.groups.length} nhóm, ${added} nhóm mới`);
    if (!found.complete) toast.info(`Có thể còn thiếu nhóm, thêm tay nếu cần. ${found.note}`);
  } catch (err) {
    toast.error(
      err instanceof WorkerOutdatedError
        ? 'Worker trên điện thoại chưa có phần lấy nhóm, hãy cài gói cập nhật mới.'
        : (err as Error).message
    );
  } finally {
    importing.value = '';
  }
}

const pickedGroups = computed(() => accGroups.value.filter((g) => picked.value.includes(g.id)));
const missingWho = computed(() => pickedGroups.value.some((g) => !identitiesOf(g).length));
const gapError = computed(() => {
  const { min, max } = store.gap;
  if (typeof min !== 'number' || typeof max !== 'number') return 'Nhập đủ hai số phút';
  if (min < 0 || max > MAX_GAP_MIN) return `Khoảng nghỉ từ 0 tới ${MAX_GAP_MIN} phút`;
  return min > max ? 'Số đầu phải nhỏ hơn hoặc bằng số sau' : '';
});

function warning(g: ShareGroup): string {
  const shared = store.posts.filter((p) => store.alreadyShared(g.id, p.id)).length;
  if (shared) {
    return store.posts.length > 1
      ? `Đã share ${shared}/${store.posts.length} bài vào nhóm rồi`
      : 'Đã share bài này vào nhóm rồi';
  }
  const next = store.nextAt(g);
  return next ? `Chưa tới ngày, đăng lại từ ${formatDateTimeVN(next)}` : '';
}

// ── Cách đăng ──
const savedMode = localStorage.getItem(MODE_KEY);
const mode = ref<ShareMode>(SHARE_MODES.find((m) => m.id === savedMode)?.id || 'sequence');
watch(mode, (m) => localStorage.setItem(MODE_KEY, m));
const seed = ref(Date.now());
const plan = computed(() =>
  buildSharePlan(
    mode.value,
    store.posts,
    pickedGroups.value.map((g) => ({ id: g.id, identities: identitiesOf(g), single: g.everyDays > 0 })),
    seededRandom(seed.value)
  )
);
const PREVIEW = 6;
const showAll = ref(false);
const shownPlan = computed(() => (showAll.value ? plan.value.items : plan.value.items.slice(0, PREVIEW)));
const groupName = (id: string): string => store.groups.find((g) => g.id === id)?.name || '';
const postText = (id: string): string => store.posts.find((p) => p.id === id)?.message || 'Bài không có chữ';
const optionOf = (name: string): AccountOption =>
  identityOptions.value.find((o) => o.value === name) || { value: name, kind: 'other', id: '', name };
/** Chọn cách này mà không khác gì "Lần lượt" thì nhắc, không chặn */
const modeNote = computed(() => {
  const used = new Set(pickedGroups.value.flatMap(identitiesOf)).size;
  if (!plan.value.items.length) return '';
  if (mode.value === 'alternate' && used < 2) return 'Mới có một acc nên chưa xen kẽ được, thêm acc ở phần Chọn nhóm.';
  if (mode.value === 'rotate' && store.posts.length < 2) return 'Mới có một bài nên chưa xoay được, chọn thêm bài.';
  return '';
});
const duration = computed(() => {
  const gaps = plan.value.items.length - 1;
  if (gaps < 1 || gapError.value) return '';
  const minutes = Math.round((gaps * (store.gap.min + store.gap.max)) / 2);
  if (minutes < 60) return `khoảng ${minutes} phút`;
  return `khoảng ${Math.floor(minutes / 60)} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ''}`;
});

/** Vì sao chưa bắt đầu được, rỗng = bắt đầu được */
const blocker = computed(() => {
  const groups = pickedGroups.value.length;
  if (!store.posts.length) return groups ? 'Chọn bài cần share' : 'Chọn bài và nhóm để bắt đầu';
  if (!groups) return 'Chọn ít nhất một nhóm';
  if (missingWho.value) return 'Có nhóm chưa chọn acc để đăng';
  if (!plan.value.items.length) return 'Đăng chéo cần acc khác với acc có bài';
  return plan.value.items.length > 1 ? gapError.value : '';
});

function begin(): void {
  store.begin(
    plan.value.items.map((i) => ({ ...i, caption: expandSpin(custom[i.groupId]?.trim() || caption.value.trim()) }))
  );
  picked.value = [];
  showAll.value = false;
}

// ── Mục trong các ô chọn acc ──
const accOptions = (
  pageValue: (id: string, name: string) => string,
  nickValue: (id: string) => string
): AccountOption[] => [
  ...fb.enabledPages.map((p): AccountOption => ({ value: pageValue(p.id, p.name), kind: 'page', id: p.id, name: p.name })),
  ...personal.accounts.map(
    (a): AccountOption => ({ value: nickValue(a.id), kind: 'nick', id: a.id, name: messenger.nickName(a.id) })
  ),
];
const sourceOptions = computed<AccountOption[]>(() => [
  { value: 'all', kind: 'all', id: '', name: `Tất cả Trang (${fb.enabledPages.length})` },
  ...accOptions((id) => `page:${id}`, (id) => `nick:${id}`),
]);
/** Lịch sử lưu theo tên, nên giá trị ở đây là tên chứ không phải mã */
const identityOptions = computed<AccountOption[]>(() => {
  const list = accOptions((_id, name) => `Trang ${name}`, nickLabel);
  const others = identities.value.filter((i) => !list.some((o) => o.value === i));
  return [...list, ...others.map((i): AccountOption => ({ value: i, kind: 'other', id: '', name: i }))];
});

/** Nhóm có nhiều acc đăng được thì có thêm mục để cách đăng tự xếp */
function whoOptions(g: ShareGroup): AccountOption[] {
  const auto = accs.value.some((a) => g.accountIds?.includes(a.id));
  return [
    ...(auto ? [{ value: '', kind: 'all' as const, id: '', name: 'Tự xếp theo cách đăng' }] : []),
    ...identityOptions.value,
  ];
}

function closeRun(): void {
  store.run = null;
  store.posts = [];
  loadPosts();
}

// ── Sửa danh sách nhóm ──
const editing = ref<ShareGroup | null>(null);
const saving = ref(false);
/** Sửa nhóm có sẵn thì mở ngay tại dòng đó, nhóm mới thì mở ở đầu danh sách */
const editingKnown = computed(() => store.groups.some((g) => g.id === editing.value?.id));
function edit(g?: ShareGroup): void {
  editing.value = g
    ? { ...g }
    : { id: crypto.randomUUID(), name: '', url: '', rules: '', everyDays: 0, identity: accs.value[0]?.label || '', ...(accs.value.length ? { accountIds: accs.value.map((a) => a.id) } : {}) };
}
async function saveGroup(): Promise<void> {
  const g = editing.value;
  if (!g || saving.value) return;
  const url = normalizeGroupUrl(g.url);
  if (!g.name.trim()) return toast.error('Nhóm chưa có tên');
  if (!url) return toast.error('Link phải có dạng facebook.com/groups/...');
  if (store.groups.some((x) => x.id !== g.id && x.url === url)) return toast.error('Nhóm này có trong danh sách rồi');
  const clean: ShareGroup = {
    ...g,
    name: g.name.trim(),
    url,
    rules: g.rules.trim(),
    everyDays: Math.min(90, Math.max(0, Math.round(Number(g.everyDays) || 0))),
  };
  const known = store.groups.some((x) => x.id === g.id);
  saving.value = true;
  try {
    await store.saveGroups(known ? store.groups.map((x) => (x.id === g.id ? clean : x)) : [...store.groups, clean]);
    editing.value = null;
    toast.success('Đã lưu nhóm');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}
async function removeGroup(g: ShareGroup): Promise<void> {
  const ok = await confirm.ask({
    title: `Bỏ ${g.name} khỏi danh sách?`,
    message: 'Chỉ xóa trong SUPER SONAI, không ảnh hưởng nhóm trên Facebook.',
    confirmText: 'Bỏ nhóm',
    cancelText: 'Giữ lại',
    variant: 'danger',
  });
  if (!ok) return;
  editing.value = null;
  picked.value = picked.value.filter((id) => id !== g.id);
  await store.saveGroups(store.groups.filter((x) => x.id !== g.id)).catch((err) => toast.error((err as Error).message));
}

const label = 'mb-1.5 block text-xs font-medium text-slate-300';
const input =
  'w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm';
const gapInput =
  'h-10 w-16 rounded-lg border border-slate-700 bg-slate-950 text-center text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm';
const check = 'h-5 w-5 shrink-0 accent-blue-500 [color-scheme:dark]';
const card = 'min-w-0 space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4';
const empty = 'rounded-xl border border-dashed border-slate-700 px-4 py-8 text-center text-xs text-slate-400';
const badge = 'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold';
const badgeTodo = 'bg-slate-700 text-white';
const badgeDone = 'bg-emerald-500/20 text-emerald-300';
const btn =
  'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition disabled:opacity-50';
const main = `${btn} bg-blue-600 text-white hover:bg-blue-500`;
const ghost = `${btn} border border-slate-700 text-slate-200 hover:bg-slate-800`;
const iconBtn =
  'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-50';
const small =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-sky-400 transition hover:bg-slate-800 disabled:opacity-50';
</script>

<template>
  <div class="flex h-full w-full flex-col bg-slate-950 text-sm text-slate-200">
    <div class="min-h-0 flex-1 overflow-y-auto">
      <div class="mx-auto max-w-6xl space-y-4 p-3 lg:p-5">
        <div>
          <h1 class="text-lg font-bold text-white">Share vào nhóm</h1>
          <p class="text-xs text-slate-400">SUPER SONAI chép sẵn nội dung và mở từng nhóm, bạn dán rồi bấm Đăng.</p>
        </div>
        <p v-if="store.error" role="alert" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">{{ store.error }}</p>

        <GroupShareRun v-if="store.run" :identities="identityOptions" @close="closeRun" />

        <div v-else class="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[auto_1fr]">
          <!-- 1. Bài và lời dẫn -->
          <section :class="card">
            <div class="flex min-h-9 items-center gap-2.5">
              <span :class="[badge, store.posts.length ? badgeDone : badgeTodo]"><Check v-if="store.posts.length" class="h-3.5 w-3.5" /><template v-else>1</template></span>
              <h2 class="flex-1 text-base font-semibold text-white">Chọn bài</h2>
              <button v-if="store.posts.length" type="button" :class="small" @click="addingPosts = !addingPosts">
                <template v-if="addingPosts">Thu gọn</template><template v-else><Plus class="h-4 w-4" />Thêm bài</template>
              </button>
            </div>

            <ul v-if="store.posts.length" class="space-y-2" aria-label="Bài đã chọn">
              <li v-for="p in store.posts" :key="p.id" class="flex items-center gap-3 rounded-xl bg-slate-950/70 p-2.5">
                <img v-if="p.picture" :src="p.picture" alt="" referrerpolicy="no-referrer" class="h-14 w-14 shrink-0 rounded-lg object-cover" />
                <div class="min-w-0 flex-1">
                  <p class="truncate text-xs text-slate-400">{{ p.owner }}</p>
                  <p class="line-clamp-2 break-words text-slate-100">{{ p.message || 'Bài không có chữ' }}</p>
                  <a :href="p.permalink" target="_blank" rel="noopener noreferrer" class="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-sky-400 hover:underline">
                    Xem bài gốc<ExternalLink class="h-3 w-3" />
                  </a>
                </div>
                <button type="button" :class="iconBtn" :aria-label="`Bỏ bài ${p.message.slice(0, 40)}`" title="Bỏ bài này" @click="store.toggle(p)"><X class="h-4 w-4" /></button>
              </li>
            </ul>

            <template v-if="addingPosts || !store.posts.length">
              <div>
                <p :class="label">Acc có bài</p>
                <div class="flex gap-2">
                  <AccountSelect v-model="source" class="min-w-0 flex-1" label="Acc có bài" :options="sourceOptions" />
                  <button type="button" :disabled="postsLoading" :class="ghost" @click="reloadPosts">
                    <RefreshCw class="h-4 w-4" :class="postsLoading ? 'animate-spin' : ''" />Tải bài
                  </button>
                </div>
                <p v-if="sourceNick" class="mt-1.5 text-xs text-slate-400">
                  {{ postsLoading ? 'Đang đọc tường, có thể mất một phút.' : 'Bài của nick phải để Công khai thì người trong nhóm mới xem được.' }}
                </p>
              </div>
              <ul v-if="recent.length" class="-mx-1 max-h-[26rem] space-y-1 overflow-y-auto px-1">
                <li v-for="p in recent" :key="p.id">
                  <button type="button" class="flex w-full items-center gap-3 rounded-xl p-2 text-left transition" :class="isPicked(p.id) ? 'bg-blue-500/15' : 'hover:bg-slate-800'" :aria-pressed="isPicked(p.id)" @click="store.toggle(p)">
                    <img v-if="p.picture" :src="p.picture" alt="" loading="lazy" referrerpolicy="no-referrer" class="h-14 w-14 shrink-0 rounded-lg object-cover" />
                    <span v-else class="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-slate-400"><FileText class="h-5 w-5" /></span>
                    <span class="min-w-0 flex-1">
                      <span class="line-clamp-2 break-words text-slate-100">{{ p.message || 'Bài không có chữ' }}</span>
                      <span class="mt-0.5 block truncate text-xs text-slate-400">{{ p.pageName }}, {{ formatRelativeTime(p.createdAt) }}</span>
                    </span>
                    <Check v-if="isPicked(p.id)" class="h-5 w-5 shrink-0 text-sky-400" />
                  </button>
                </li>
              </ul>
              <p v-else :class="empty">{{ postsNote }}</p>
              <form v-if="sourceNick" class="flex gap-2 border-t border-slate-800 pt-3" @submit.prevent="addPostLink">
                <input v-model="postLink" type="text" inputmode="url" placeholder="Hoặc dán link bài của nick" aria-label="Link bài của nick" :class="input" />
                <button type="submit" :disabled="!postLink.trim() || postsLoading" :class="ghost">Thêm</button>
              </form>
            </template>

            <template v-if="store.posts.length">
              <div>
                <label for="share-caption" :class="label">Lời dẫn chung (không bắt buộc)</label>
                <textarea data-spin="many" id="share-caption" v-model="caption" rows="4" placeholder="Viết vài câu giới thiệu, link bài sẽ nằm ngay bên dưới" :class="input" />
                <p v-if="plan.items.length > 1" class="mt-1.5 text-xs text-slate-400">
                  Đăng y hệt nhau ở nhiều nhóm dễ bị Facebook chặn. Bấm Tùy chỉnh ở từng nhóm để viết lời dẫn riêng.
                </p>
              </div>
            </template>
          </section>

          <!-- 2. Acc và nhóm -->
          <section :class="[card, 'lg:col-start-2 lg:row-span-2 lg:row-start-1']">
            <div class="flex min-h-9 items-center gap-2.5">
              <span :class="[badge, pickedGroups.length ? badgeDone : badgeTodo]"><Check v-if="pickedGroups.length" class="h-3.5 w-3.5" /><template v-else>2</template></span>
              <h2 class="flex-1 text-base font-semibold text-white">Chọn acc và nhóm</h2>
              <button type="button" :class="small" :disabled="!store.ready" @click="edit()"><Plus class="h-4 w-4" />Thêm nhóm</button>
            </div>

            <div>
              <p :class="label">Acc đăng bài</p>
              <ul v-if="accs.length" class="mb-2 space-y-2">
                <li v-for="a in accs" :key="a.id" class="rounded-xl border border-slate-800 bg-slate-950/50 p-2">
                  <div class="flex items-center gap-2.5">
                    <AccountAvatar :option="a.option" />
                    <div class="min-w-0 flex-1">
                      <p class="truncate font-semibold text-slate-100">{{ a.option.name }}</p>
                      <p class="truncate text-xs text-slate-400">
                        {{ importing === a.id ? 'Đang đọc Facebook, có thể mất 2 phút' : `${a.page ? 'Trang' : 'Nick cá nhân'}, ${groupCount(a.id)} nhóm` }}
                      </p>
                    </div>
                    <button type="button" :disabled="Boolean(importing) || !store.ready || !readerOf(a)" :class="small" :aria-label="`Lấy nhóm của ${a.option.name}`" @click="importGroups(a)">
                      <Loader2 v-if="importing === a.id" class="h-4 w-4 animate-spin" /><Download v-else class="h-4 w-4" />Lấy nhóm
                    </button>
                    <button type="button" :disabled="importing === a.id" :class="iconBtn" :aria-label="`Bỏ ${a.option.name}`" title="Bỏ acc này" @click="removeAcc(a)"><X class="h-4 w-4" /></button>
                  </div>
                  <div v-if="a.page && cookieNicks.length" class="mt-2">
                    <p :class="label">Nick quản lý Trang, dùng để lấy nhóm</p>
                    <PageManagerSelect :model-value="readerOf(a)" :page-id="a.id" :page-name="a.option.name" :disabled="Boolean(importing)" @update:model-value="setAdmin(a.id, $event)" />
                  </div>
                  <p v-if="!readerOf(a)" class="mt-1.5 text-xs text-amber-300">
                    {{ a.page ? 'Cần một nick quản lý Trang đã dán cookie mới lấy nhóm được' : 'Nick này chưa có cookie nên không lấy nhóm được' }}, chỉ thêm tay.
                  </p>
                </li>
              </ul>
              <AccountSelect v-if="accChoices.length" model-value="" label="Thêm acc" :options="accChoices" :placeholder="accs.length ? 'Thêm acc nữa' : 'Chọn acc để đăng'" @update:model-value="setAccs([...pickedAccs, $event])" />
              <p v-if="!accs.length && store.groups.length" class="mt-1.5 text-xs text-slate-400">Chưa chọn acc nào nên đang hiện mọi nhóm đã lưu.</p>
            </div>

            <GroupShareForm v-if="editing && !editingKnown" v-model="editing" :saving="saving" :identities="identities" @save="saveGroup" @cancel="editing = null" />

            <div v-if="accGroups.length" class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-800 pt-3">
              <label class="flex min-h-11 cursor-pointer items-center gap-3 pl-3 text-sm font-medium text-slate-200">
                <input type="checkbox" :checked="allPicked" :indeterminate="somePicked && !allPicked" :disabled="!shownGroups.length" :class="check" @change="toggleAll" />
                Chọn tất cả
              </label>
              <span class="text-xs text-slate-400">{{ pickedGroups.length ? `Đã chọn ${pickedGroups.length}/${accGroups.length}` : `${accGroups.length} nhóm` }}</span>
              <div v-if="accGroups.length > 5" class="relative min-w-40 flex-1">
                <Search class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input v-model="search" type="search" placeholder="Tìm nhóm" aria-label="Tìm nhóm" :class="[input, '!pl-9']" />
              </div>
            </div>

            <ul v-if="shownGroups.length" class="space-y-2">
              <li
                v-for="g in shownGroups"
                :key="g.id"
                class="rounded-xl border transition"
                :class="picked.includes(g.id) ? 'border-blue-500/50 bg-blue-500/10' : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'"
              >
                <div class="flex items-center">
                  <label class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2.5 pl-3">
                    <input v-model="picked" type="checkbox" :value="g.id" :class="check" />
                    <span class="min-w-0">
                      <span class="block truncate font-medium text-white">{{ g.name }}</span>
                      <span v-if="warning(g)" class="block text-xs text-amber-300">{{ warning(g) }}</span>
                      <span v-else class="block text-xs text-slate-400">
                        {{ store.lastAt(g.id) ? `Đăng gần nhất ${formatRelativeTime(store.lastAt(g.id))}` : 'Chưa đăng lần nào' }}
                      </span>
                    </span>
                  </label>
                  <button type="button" class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:text-white" :title="`Sửa ${g.name}`" :aria-label="`Sửa ${g.name}`" @click="edit(g)"><Pencil class="h-4 w-4" /></button>
                </div>

                <div v-if="editing?.id === g.id" class="px-3 pb-3">
                  <GroupShareForm v-model="editing" :saving="saving" :identities="identities" removable @save="saveGroup" @cancel="editing = null" @remove="removeGroup(g)" />
                </div>
                <template v-else-if="picked.includes(g.id)">
                  <button
                    type="button"
                    class="flex min-h-10 w-full items-center gap-2 border-t border-blue-500/20 px-3 text-left text-xs"
                    :aria-expanded="isOpen(g)"
                    :aria-label="`Tùy chỉnh ${g.name}`"
                    @click="opened = isOpen(g) ? '' : g.id"
                  >
                    <span class="min-w-0 flex-1 truncate" :class="identitiesOf(g).length ? 'text-slate-300' : 'text-amber-300'">
                      {{ whoText(g) }}{{ custom[g.id]?.trim() ? ', có lời dẫn riêng' : '' }}
                    </span>
                    <span class="shrink-0 font-semibold text-sky-400">Tùy chỉnh</span>
                    <ChevronDown class="h-4 w-4 shrink-0 text-sky-400 transition-transform" :class="isOpen(g) ? 'rotate-180' : ''" />
                  </button>
                  <div v-if="isOpen(g)" class="space-y-3 px-3 pt-1 pb-3">
                    <div>
                      <p :class="label">Đăng bằng</p>
                      <AccountSelect
                        :model-value="who[g.id] || (accs.some((a) => g.accountIds?.includes(a.id)) ? '' : g.identity)"
                        :label="`Đăng vào ${g.name} bằng`"
                        :options="whoOptions(g)"
                        placeholder="Chọn nick hoặc Trang"
                        @update:model-value="setWho(g, $event)"
                      />
                    </div>
                    <div>
                      <label :for="`caption-${g.id}`" :class="label">Lời dẫn riêng</label>
                      <textarea data-spin="many" :id="`caption-${g.id}`" v-model="custom[g.id]" rows="2" placeholder="Bỏ trống thì dùng lời dẫn chung" :class="input" />
                    </div>
                  </div>
                </template>
              </li>
            </ul>
            <p v-else-if="store.ready && !editing" :class="empty">
              <template v-if="accGroups.length">Không có nhóm nào khớp.</template>
              <template v-else-if="accs.length">Chưa có nhóm nào của acc đã chọn. Bấm Lấy nhóm để đọc từ Facebook, hoặc Thêm nhóm.</template>
              <template v-else>Chưa có nhóm nào. Chọn một acc để lấy nhóm, hoặc bấm Thêm nhóm.</template>
            </p>
            <p v-else-if="!store.ready && !store.error" class="flex justify-center py-6 text-slate-400"><Loader2 class="h-5 w-5 animate-spin" /></p>
          </section>

          <!-- 3. Cách đăng -->
          <section :class="[card, 'lg:col-start-1 lg:row-start-2']">
            <div class="flex min-h-9 items-center gap-2.5">
              <span :class="[badge, badgeTodo]">3</span>
              <h2 class="flex-1 text-base font-semibold text-white">Cách đăng</h2>
            </div>
            <div class="space-y-1" role="radiogroup" aria-label="Cách đăng">
              <label
                v-for="m in SHARE_MODES"
                :key="m.id"
                class="flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 transition"
                :class="mode === m.id ? 'border-blue-500/50 bg-blue-500/10' : 'border-transparent hover:bg-slate-800'"
              >
                <input v-model="mode" type="radio" name="share-mode" :value="m.id" :class="[check, 'mt-0.5']" />
                <span class="min-w-0">
                  <span class="block font-medium text-white">{{ m.name }}</span>
                  <span class="block text-xs text-slate-400">{{ m.hint }}</span>
                </span>
              </label>
            </div>
            <p v-if="modeNote" class="text-xs text-amber-300">{{ modeNote }}</p>
            <p v-if="plan.items.length && plan.skipped.length" class="text-xs text-amber-300">
              Bỏ qua {{ plan.skipped.length }} nhóm vì không có acc phù hợp: {{ plan.skipped.map(groupName).join(', ') }}
            </p>

            <div v-if="plan.items.length" class="border-t border-slate-800 pt-3">
              <div class="flex min-h-9 items-center justify-between gap-2">
                <p class="text-xs text-slate-300">
                  <b class="text-white">{{ plan.items.length }} lượt đăng</b>{{ duration ? `, ${duration}` : '' }}
                </p>
                <button v-if="mode === 'random'" type="button" :class="small" @click="seed = Math.floor(Math.random() * 2 ** 31)"><Shuffle class="h-4 w-4" />Trộn lại</button>
              </div>
              <ol class="mt-1 space-y-1" aria-label="Thứ tự đăng">
                <li v-for="(i, n) in shownPlan" :key="n" class="flex items-center gap-2.5 py-1">
                  <span class="w-5 shrink-0 text-right text-xs text-slate-400 tabular-nums">{{ n + 1 }}</span>
                  <AccountAvatar :option="optionOf(i.identity)" />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-slate-100">{{ groupName(i.groupId) }}</span>
                    <span class="block truncate text-xs text-slate-400">
                      {{ optionOf(i.identity).name }}{{ store.posts.length > 1 ? `, bài: ${postText(i.postId)}` : '' }}
                    </span>
                  </span>
                </li>
              </ol>
              <button v-if="plan.items.length > PREVIEW" type="button" :class="[small, 'mt-1']" @click="showAll = !showAll">
                {{ showAll ? 'Thu gọn' : `Xem cả ${plan.items.length} lượt` }}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>

    <!-- Thanh bắt đầu, luôn thấy -->
    <div v-if="!store.run" class="shrink-0 border-t border-slate-800 bg-slate-900">
      <div class="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-3 py-2.5 lg:px-5">
        <div v-if="plan.items.length > 1" class="flex items-center gap-2 text-xs whitespace-nowrap text-slate-300" title="Mỗi lượt đăng xong, SUPER SONAI chọn ngẫu nhiên một số trong khoảng này">
          Nghỉ giữa lượt, từ
          <input v-model.number="store.gap.min" type="number" min="0" :max="MAX_GAP_MIN" step="any" aria-label="Nghỉ ít nhất, phút" :class="gapInput" />
          tới
          <input v-model.number="store.gap.max" type="number" min="0" :max="MAX_GAP_MIN" step="any" aria-label="Nghỉ nhiều nhất, phút" :class="gapInput" />
          phút
        </div>
        <div class="flex min-w-0 flex-1 basis-64 items-center justify-end gap-3">
          <p v-if="blocker" class="min-w-0 flex-1 text-xs lg:text-right" :class="pickedGroups.length && store.posts.length ? 'text-amber-300' : 'text-slate-400'">{{ blocker }}</p>
          <button type="button" :disabled="Boolean(blocker)" :class="[main, blocker ? '' : 'w-full lg:w-auto']" @click="begin">
            <Send class="h-4 w-4" />{{ plan.items.length ? `Bắt đầu ${plan.items.length} lượt` : 'Bắt đầu share' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
