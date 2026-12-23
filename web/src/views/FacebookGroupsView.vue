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
} from 'lucide-vue-next';
import AccountSelect from '@/components/facebook/AccountSelect.vue';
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
import { facebookApi, WorkerOutdatedError } from '@/utils/facebookApi';
import type { AccountOption } from '@/utils/facebookRail';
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
const ACC_KEY = 'telehub_group_share_nick';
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
    // Bài đã chọn là của acc khác
    store.post = null;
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
    if (ids && !store.post) loadPosts();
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
function changePost(): void {
  store.post = null;
  loadPosts();
}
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
const picked = ref<string[]>([]);
const caption = ref('');
const custom = reactive<Record<string, string>>({});
const who = reactive<Record<string, string>>({});
const search = ref('');
const pickedAcc = ref(localStorage.getItem(ACC_KEY) || '');
/** Mã nick hoặc Trang để lấy nhóm, rỗng = mọi nhóm đã lưu */
const groupAcc = computed({
  get: () =>
    [...personal.accounts, ...fb.enabledPages].some((a) => a.id === pickedAcc.value) ? pickedAcc.value : '',
  set: (id) => {
    pickedAcc.value = id;
    localStorage.setItem(ACC_KEY, id);
    // Nhóm đã chọn và tên đăng là của acc trước
    picked.value = [];
    for (const key of Object.keys(who)) delete who[key];
    editing.value = null;
  },
});
const groupPage = computed(() => fb.enabledPages.find((p) => p.id === groupAcc.value));
const accLabel = computed(() => (groupPage.value ? `Trang ${groupPage.value.name}` : nickLabel(groupAcc.value)));
const cookieNicks = computed(() => personal.accounts.filter((a) => a.hasCookie));
/** Trang → nick quản lý Trang đó, nhớ lần chọn gần nhất */
const admins = ref<Record<string, string>>(readAdmins());
function readAdmins(): Record<string, string> {
  try {
    return (JSON.parse(localStorage.getItem(ADMIN_KEY) || 'null') as Record<string, string> | null) || {};
  } catch {
    return {};
  }
}
const pageAdmin = computed({
  get: () => {
    const id = admins.value[groupAcc.value];
    return cookieNicks.value.some((a) => a.id === id) ? id : cookieNicks.value[0]?.id || '';
  },
  set: (id) => {
    admins.value = { ...admins.value, [groupAcc.value]: id };
    localStorage.setItem(ADMIN_KEY, JSON.stringify(admins.value));
  },
});
/** Nick dùng để đọc Facebook, rỗng = chưa đọc được */
const readerNick = computed(() =>
  groupPage.value ? pageAdmin.value : cookieNicks.value.find((a) => a.id === groupAcc.value)?.id || ''
);
const accGroups = computed(() =>
  groupAcc.value ? store.groups.filter((g) => g.accountIds?.includes(groupAcc.value)) : store.groups
);
const shownGroups = computed(() => {
  const q = search.value.trim().toLowerCase();
  return q ? accGroups.value.filter((g) => g.name.toLowerCase().includes(q)) : accGroups.value;
});
const identityOf = (g: ShareGroup): string =>
  who[g.id] ?? (groupAcc.value ? accLabel.value : g.identity);

function setWho(g: ShareGroup, name: string): void {
  // Đang mở vì chưa chọn acc, chọn xong vẫn để mở cho viết lời dẫn
  opened.value = g.id;
  who[g.id] = name;
}
/** Nhóm đang mở phần tùy chỉnh. Nhóm chưa chọn acc để đăng thì luôn mở. */
const opened = ref('');
const isOpen = (g: ShareGroup): boolean => opened.value === g.id || !identityOf(g);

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

const importing = ref(false);
async function importGroups(): Promise<void> {
  const id = groupAcc.value;
  const reader = readerNick.value;
  const label = accLabel.value;
  if (!id || !reader || importing.value) return;
  importing.value = true;
  try {
    const found = groupPage.value
      ? await facebookApi.pageGroups(reader, id)
      : await facebookApi.personalGroups(id);
    const added = await store.importGroups(id, label, found);
    toast.success(`Đọc được ${found.groups.length} nhóm, ${added} nhóm mới`);
    if (!found.complete) toast.info(`Có thể còn thiếu nhóm, thêm tay nếu cần. ${found.note}`);
  } catch (err) {
    toast.error(
      err instanceof WorkerOutdatedError
        ? 'Worker trên điện thoại chưa có phần lấy nhóm, hãy cài gói cập nhật mới.'
        : (err as Error).message
    );
  } finally {
    importing.value = false;
  }
}

const pickedGroups = computed(() => store.groups.filter((g) => picked.value.includes(g.id)));
const missingWho = computed(() => pickedGroups.value.some((g) => !identityOf(g)));
const gapError = computed(() => {
  const { min, max } = store.gap;
  if (typeof min !== 'number' || typeof max !== 'number') return 'Nhập đủ hai số phút';
  if (min < 0 || max > MAX_GAP_MIN) return `Khoảng nghỉ từ 0 tới ${MAX_GAP_MIN} phút`;
  return min > max ? 'Số đầu phải nhỏ hơn hoặc bằng số sau' : '';
});

/** Vì sao chưa bắt đầu được, rỗng = bắt đầu được */
const blocker = computed(() => {
  if (!store.post) return picked.value.length ? 'Chọn bài cần share' : 'Chọn bài và nhóm để bắt đầu';
  if (!picked.value.length) return 'Chọn ít nhất một nhóm';
  if (missingWho.value) return 'Có nhóm chưa chọn acc để đăng';
  return picked.value.length > 1 ? gapError.value : '';
});

function warning(g: ShareGroup): string {
  if (store.post && store.alreadyShared(g.id, store.post.id)) return 'Đã share bài này vào nhóm rồi';
  const next = store.nextAt(g);
  return next ? `Chưa tới ngày, đăng lại từ ${formatDateTimeVN(next)}` : '';
}

function begin(): void {
  store.begin(
    pickedGroups.value.map((g) => ({
      groupId: g.id,
      identity: identityOf(g),
      caption: custom[g.id]?.trim() || caption.value.trim(),
    }))
  );
  picked.value = [];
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
const groupOptions = computed<AccountOption[]>(() => [
  { value: '', kind: 'all', id: '', name: 'Tất cả nhóm đã lưu' },
  ...accOptions((id) => id, (id) => id),
]);
const adminOptions = computed<AccountOption[]>(() =>
  cookieNicks.value.map((a) => ({ value: a.id, kind: 'nick', id: a.id, name: messenger.nickName(a.id) }))
);
/** Lịch sử lưu theo tên, nên giá trị ở đây là tên chứ không phải mã */
const identityOptions = computed<AccountOption[]>(() => {
  const list = accOptions((_id, name) => `Trang ${name}`, nickLabel);
  const others = identities.value.filter((i) => !list.some((o) => o.value === i));
  return [...list, ...others.map((i): AccountOption => ({ value: i, kind: 'other', id: '', name: i }))];
});

function closeRun(): void {
  store.run = null;
  changePost();
}

// ── Sửa danh sách nhóm ──
const editing = ref<ShareGroup | null>(null);
const saving = ref(false);
/** Sửa nhóm có sẵn thì mở ngay tại dòng đó, nhóm mới thì mở ở đầu danh sách */
const editingKnown = computed(() => store.groups.some((g) => g.id === editing.value?.id));
function edit(g?: ShareGroup): void {
  editing.value = g
    ? { ...g }
    : { id: crypto.randomUUID(), name: '', url: '', rules: '', everyDays: 0, identity: groupAcc.value ? accLabel.value : '', ...(groupAcc.value ? { accountIds: [groupAcc.value] } : {}) };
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
    message: 'Chỉ xóa trong TeleHub, không ảnh hưởng nhóm trên Facebook.',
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
const small =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-sky-400 transition hover:bg-slate-800 disabled:opacity-50';
</script>

<template>
  <div class="flex h-full w-full flex-col bg-slate-950 text-sm text-slate-200">
    <div class="min-h-0 flex-1 overflow-y-auto">
      <div class="mx-auto max-w-6xl space-y-4 p-3 lg:p-5">
        <div>
          <h1 class="text-lg font-bold text-white">Share vào nhóm</h1>
          <p class="text-xs text-slate-400">TeleHub chép sẵn nội dung và mở từng nhóm, bạn dán rồi bấm Đăng.</p>
        </div>
        <p v-if="store.error" role="alert" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">{{ store.error }}</p>

        <GroupShareRun v-if="store.run" :identities="identityOptions" @close="closeRun" />

        <div v-else class="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <!-- 1. Bài và lời dẫn -->
          <section :class="[card, 'lg:sticky lg:top-0']">
            <div class="flex min-h-9 items-center gap-2.5">
              <span :class="[badge, store.post ? badgeDone : badgeTodo]"><Check v-if="store.post" class="h-3.5 w-3.5" /><template v-else>1</template></span>
              <h2 class="flex-1 text-base font-semibold text-white">Chọn bài</h2>
              <button v-if="store.post" type="button" :class="small" @click="changePost">Đổi bài</button>
            </div>

            <template v-if="store.post">
              <div class="flex gap-3 rounded-xl bg-slate-950/70 p-3">
                <img v-if="store.post.picture" :src="store.post.picture" alt="" referrerpolicy="no-referrer" class="h-20 w-20 shrink-0 rounded-lg object-cover" />
                <div class="min-w-0 flex-1">
                  <p class="truncate text-xs text-slate-400">{{ store.post.pageName }}</p>
                  <p class="mt-0.5 line-clamp-3 break-words text-slate-100">{{ store.post.message || 'Bài không có chữ' }}</p>
                  <a :href="store.post.permalink" target="_blank" rel="noopener noreferrer" class="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-sky-400 hover:underline">
                    Xem bài gốc<ExternalLink class="h-3 w-3" />
                  </a>
                </div>
              </div>
              <div>
                <label for="share-caption" :class="label">Lời dẫn chung (không bắt buộc)</label>
                <textarea id="share-caption" v-model="caption" rows="4" placeholder="Viết vài câu giới thiệu, link bài sẽ nằm ngay bên dưới" :class="input" />
                <p v-if="picked.length > 1" class="mt-1.5 text-xs text-slate-400">
                  Đăng y hệt nhau ở nhiều nhóm dễ bị Facebook chặn. Bấm Tùy chỉnh ở từng nhóm để viết lời dẫn riêng.
                </p>
              </div>
            </template>

            <template v-else>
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
                  <button type="button" class="flex w-full items-center gap-3 rounded-xl p-2 text-left transition hover:bg-slate-800" @click="store.pick(p)">
                    <img v-if="p.picture" :src="p.picture" alt="" loading="lazy" referrerpolicy="no-referrer" class="h-14 w-14 shrink-0 rounded-lg object-cover" />
                    <span v-else class="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-slate-400"><FileText class="h-5 w-5" /></span>
                    <span class="min-w-0 flex-1">
                      <span class="line-clamp-2 break-words text-slate-100">{{ p.message || 'Bài không có chữ' }}</span>
                      <span class="mt-0.5 block truncate text-xs text-slate-400">{{ p.pageName }}, {{ formatRelativeTime(p.createdAt) }}</span>
                    </span>
                  </button>
                </li>
              </ul>
              <p v-else :class="empty">{{ postsNote }}</p>
              <form v-if="sourceNick" class="flex gap-2 border-t border-slate-800 pt-3" @submit.prevent="addPostLink">
                <input v-model="postLink" type="text" inputmode="url" placeholder="Hoặc dán link bài của nick" aria-label="Link bài của nick" :class="input" />
                <button type="submit" :disabled="!postLink.trim() || postsLoading" :class="ghost">Thêm</button>
              </form>
            </template>
          </section>

          <!-- 2. Nhóm -->
          <section :class="card">
            <div class="flex min-h-9 items-center gap-2.5">
              <span :class="[badge, picked.length ? badgeDone : badgeTodo]"><Check v-if="picked.length" class="h-3.5 w-3.5" /><template v-else>2</template></span>
              <h2 class="flex-1 text-base font-semibold text-white">Chọn nhóm</h2>
              <button type="button" :class="small" :disabled="!store.ready" @click="edit()"><Plus class="h-4 w-4" />Thêm nhóm</button>
            </div>

            <div>
              <p :class="label">Nhóm của acc</p>
              <div class="flex gap-2">
                <AccountSelect v-model="groupAcc" class="min-w-0 flex-1" label="Nhóm của acc" :options="groupOptions" :disabled="importing" />
                <button v-if="groupAcc" type="button" :disabled="importing || !store.ready || !readerNick" :class="ghost" @click="importGroups">
                  <Loader2 v-if="importing" class="h-4 w-4 animate-spin" /><Download v-else class="h-4 w-4" />Lấy nhóm
                </button>
              </div>
              <p v-if="importing" class="mt-1.5 text-xs text-slate-400">Đang đọc nhóm trên Facebook, có thể mất 2 phút.</p>
              <p v-else-if="groupAcc && !readerNick" class="mt-1.5 text-xs text-amber-300">
                {{ groupPage ? 'Cần một nick quản lý Trang đã dán cookie mới lấy nhóm được' : 'Nick này chưa có cookie nên không lấy nhóm được' }}, chỉ thêm tay.
              </p>
            </div>
            <div v-if="groupPage && cookieNicks.length">
              <p :class="label">Nick đang quản lý Trang này</p>
              <AccountSelect v-model="pageAdmin" label="Nick đang quản lý Trang này" :options="adminOptions" :disabled="importing" />
            </div>

            <GroupShareForm v-if="editing && !editingKnown" v-model="editing" :saving="saving" :identities="identities" @save="saveGroup" @cancel="editing = null" />

            <div v-if="accGroups.length" class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-800 pt-3">
              <label class="flex min-h-11 cursor-pointer items-center gap-3 pl-3 text-sm font-medium text-slate-200">
                <input type="checkbox" :checked="allPicked" :indeterminate="somePicked && !allPicked" :disabled="!shownGroups.length" :class="check" @change="toggleAll" />
                Chọn tất cả
              </label>
              <span class="text-xs text-slate-400">{{ picked.length ? `Đã chọn ${picked.length}/${accGroups.length}` : `${accGroups.length} nhóm` }}</span>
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
                    <span class="min-w-0 flex-1 truncate" :class="identityOf(g) ? 'text-slate-300' : 'text-amber-300'">
                      {{ identityOf(g) ? `Đăng bằng ${identityOf(g)}` : 'Chưa chọn acc để đăng' }}{{ custom[g.id]?.trim() ? ', có lời dẫn riêng' : '' }}
                    </span>
                    <span class="shrink-0 font-semibold text-sky-400">Tùy chỉnh</span>
                    <ChevronDown class="h-4 w-4 shrink-0 text-sky-400 transition-transform" :class="isOpen(g) ? 'rotate-180' : ''" />
                  </button>
                  <div v-if="isOpen(g)" class="space-y-3 px-3 pt-1 pb-3">
                    <div>
                      <p :class="label">Đăng bằng</p>
                      <AccountSelect
                        :model-value="identityOf(g)"
                        :label="`Đăng vào ${g.name} bằng`"
                        :options="identityOptions"
                        placeholder="Chọn nick hoặc Trang"
                        @update:model-value="setWho(g, $event)"
                      />
                    </div>
                    <div>
                      <label :for="`caption-${g.id}`" :class="label">Lời dẫn riêng</label>
                      <textarea :id="`caption-${g.id}`" v-model="custom[g.id]" rows="2" placeholder="Bỏ trống thì dùng lời dẫn chung" :class="input" />
                    </div>
                  </div>
                </template>
              </li>
            </ul>
            <p v-else-if="store.ready && !editing" :class="empty">
              <template v-if="accGroups.length">Không có nhóm nào khớp.</template>
              <template v-else-if="groupAcc">Chưa có nhóm nào của acc này. Bấm Lấy nhóm để đọc từ Facebook, hoặc Thêm nhóm.</template>
              <template v-else>Chưa có nhóm nào. Chọn một acc để lấy nhóm, hoặc bấm Thêm nhóm.</template>
            </p>
            <p v-else-if="!store.ready && !store.error" class="flex justify-center py-6 text-slate-400"><Loader2 class="h-5 w-5 animate-spin" /></p>
          </section>
        </div>
      </div>
    </div>

    <!-- Thanh bắt đầu, luôn thấy -->
    <div v-if="!store.run" class="shrink-0 border-t border-slate-800 bg-slate-900">
      <div class="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-3 py-2.5 lg:px-5">
        <div v-if="picked.length > 1" class="flex items-center gap-2 text-xs whitespace-nowrap text-slate-300" title="Mỗi lần đăng xong, TeleHub chọn ngẫu nhiên một số trong khoảng này">
          Nghỉ giữa nhóm, từ
          <input v-model.number="store.gap.min" type="number" min="0" :max="MAX_GAP_MIN" step="any" aria-label="Nghỉ ít nhất, phút" :class="gapInput" />
          tới
          <input v-model.number="store.gap.max" type="number" min="0" :max="MAX_GAP_MIN" step="any" aria-label="Nghỉ nhiều nhất, phút" :class="gapInput" />
          phút
        </div>
        <div class="flex min-w-0 flex-1 basis-64 items-center justify-end gap-3">
          <p v-if="blocker" class="min-w-0 flex-1 text-xs lg:text-right" :class="picked.length && store.post ? 'text-amber-300' : 'text-slate-400'">{{ blocker }}</p>
          <button type="button" :disabled="Boolean(blocker)" :class="[main, blocker ? '' : 'w-full lg:w-auto']" @click="begin">
            <Send class="h-4 w-4" />{{ picked.length ? `Bắt đầu share ${picked.length} nhóm` : 'Bắt đầu share' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
