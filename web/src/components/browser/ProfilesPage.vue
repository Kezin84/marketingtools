<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
  ArrowUpFromLine,
  Bot,
  Check,
  ChevronDown,
  Cookie,
  Download,
  ExternalLink,
  Fingerprint,
  Folder,
  Grid2x2,
  Loader2,
  Monitor,
  MousePointerClick,
  Network,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Square,
  Table2,
  Trash2,
  X,
} from 'lucide-vue-next';
import DeviceDialog from '@/components/browser/DeviceDialog.vue';
import LoginDialog from '@/components/browser/LoginDialog.vue';
import PcFbImportBatchDialog from '@/components/browser/PcFbImportBatchDialog.vue';
import PcFbPushDialog from '@/components/browser/PcFbPushDialog.vue';
import PickOneDialog from '@/components/browser/PickOneDialog.vue';
import ProfileDetail from '@/components/browser/ProfileDetail.vue';
import ProfileDialog from '@/components/browser/ProfileDialog.vue';
import ProfileFace from '@/components/browser/ProfileFace.vue';
import ProfileScreen from '@/components/browser/ProfileScreen.vue';
import ScriptPickDialog from '@/components/browser/ScriptPickDialog.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useLayoutStore } from '@/stores/layout';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcScriptsStore } from '@/stores/pcScripts';
import { useToastStore } from '@/stores/toast';
import { foldText } from '@/utils/listChips';
import type { MoreItem } from '@/utils/moreMenu';
import { pcBrowserApi, type PcBrowserProfile } from '@/utils/pcBrowserApi';
import {
  deviceLine,
  deviceMore,
  doingText,
  isActive,
  needsHand,
  statusOf,
  TONE_PILL,
  TONE_TEXT,
  type StatusTone,
} from '@/utils/pcProfile';
import { scriptsLine } from '@/utils/pcSchedule';
import { formatRelativeTime } from '@/utils/time';

/** Mục Hồ sơ: xem dạng bảng hoặc dạng màn hình, bấm một hồ sơ để xem chi tiết. */
const emit = defineEmits<{ logs: [profileId: string] }>();
const store = usePcBrowserStore();
const scripts = usePcScriptsStore();
const layout = useLayoutStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const VIEW_KEY = 'supersonai_pc_profiles_view';
const view = ref(localStorage.getItem(VIEW_KEY) === 'screens' ? 'screens' : 'table');
watch(view, (v) => localStorage.setItem(VIEW_KEY, v));
const views = computed(() => [
  { id: 'table', label: layout.isDesktop ? 'Bảng' : 'Danh sách', icon: Table2 },
  { id: 'screens', label: 'Màn hình', icon: Grid2x2 },
]);

// ---- Lọc ----
const filter = ref<'all' | 'run' | 'hand'>('all');
const group = ref('');
const search = ref('');
const inGroup = computed(() =>
  store.profiles.filter((p) => !group.value || (p.group || 'Facebook') === group.value)
);
const filters = computed(() => [
  { id: 'all' as const, label: 'Tất cả', dot: '', count: inGroup.value.length },
  {
    id: 'run' as const,
    label: 'Đang chạy',
    dot: 'bg-[#4dcd7e]',
    count: inGroup.value.filter(isActive).length,
  },
  {
    id: 'hand' as const,
    label: 'Cần xử lý',
    dot: 'bg-[#ffc857]',
    count: inGroup.value.filter(needsHand).length,
  },
]);
const shown = computed(() => {
  const q = foldText(search.value.trim());
  return inGroup.value.filter(
    (p) =>
      (filter.value === 'all' || (filter.value === 'run' ? isActive(p) : needsHand(p))) &&
      (!q ||
        foldText(
          `${p.name} ${p.note} ${p.fbName} ${p.fbUid} ${p.proxyName} ${p.proxySummary} ${p.startUrl}`
        ).includes(q))
  );
});
watch(
  () => store.groups,
  (all) => {
    if (group.value && !all.includes(group.value)) group.value = '';
  }
);

// ---- Chọn nhiều ----
const picked = ref<string[]>([]);
const pickedSet = computed(() => new Set(picked.value));
const pickedProfiles = computed(() => store.profiles.filter((p) => pickedSet.value.has(p.id)));
const allPicked = computed(
  () => shown.value.length > 0 && shown.value.every((p) => pickedSet.value.has(p.id))
);
function toggle(id: string): void {
  picked.value = pickedSet.value.has(id)
    ? picked.value.filter((x) => x !== id)
    : [...picked.value, id];
}
function toggleAll(): void {
  picked.value = allPicked.value ? [] : shown.value.map((p) => p.id);
}

// ---- Xem chi tiết một hồ sơ ----
const openId = ref('');
const opened = computed(() => store.profiles.find((p) => p.id === openId.value) || null);
watch(
  opened,
  (p) => {
    layout.paneOpen = Boolean(p);
  },
  { immediate: true }
);
onBeforeUnmount(() => (layout.paneOpen = false));

watch(
  () => store.profiles.map((p) => p.id),
  (ids) => {
    picked.value = picked.value.filter((id) => ids.includes(id));
    if (openId.value && !ids.includes(openId.value)) openId.value = '';
  }
);

// ---- Hộp thoại ----
type DialogKind = 'edit' | 'login' | 'device' | 'push' | 'script' | 'proxy' | 'group' | 'fb';
const dialog = ref<{ kind: DialogKind; ids: string[]; workflowId?: string } | null>(null);
const dialogProfiles = computed(() =>
  store.profiles.filter((p) => dialog.value?.ids.includes(p.id))
);
const dialogOne = computed(() => dialogProfiles.value[0] || null);
const show = (kind: DialogKind, ids: string[] = [], workflowId?: string): void => {
  dialog.value = { kind, ids, workflowId };
};

// ---- Việc làm với hồ sơ ----
const busyIds = ref<string[]>([]);
const canRun = computed(() => Boolean(store.state?.camoufoxInstalled));
async function work(ids: string[], job: () => Promise<unknown>): Promise<void> {
  busyIds.value = [...busyIds.value, ...ids];
  try {
    await job();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busyIds.value = busyIds.value.filter((id) => !ids.includes(id));
  }
}
const isBusy = (p: PcBrowserProfile): boolean => busyIds.value.includes(p.id);

/** Nút chính của mỗi hồ sơ: đang chạy thì dừng, còn lại thì mở cửa sổ */
function main(p: PcBrowserProfile): void {
  void work([p.id], async () => {
    if (isActive(p)) await store.closeProfile(p.id);
    else {
      await store.openManual(p.id);
      toast.success(`Đã mở ${p.name} trên máy tính`);
    }
  });
}
function runOwn(ids: string[]): void {
  void work(ids, async () => {
    const res = await scripts.runOwn(ids);
    if (res.started) toast.success(`Đang chạy ${res.started} lượt`);
    if (res.none) toast.info(`${res.none} hồ sơ chưa chọn kịch bản nào`);
    if (res.skipped.length) toast.info(`Bỏ qua: ${res.skipped.join(', ')}`);
  });
}
async function removeAll(list: PcBrowserProfile[]): Promise<void> {
  const ok = await confirmModal.ask({
    title: list.length === 1 ? `Xoá hồ sơ "${list[0]!.name}"?` : `Xoá ${list.length} hồ sơ?`,
    message: 'Đăng nhập và thông số máy của hồ sơ trên máy tính sẽ mất hẳn.',
    confirmText: 'Xoá hồ sơ',
    variant: 'danger',
  });
  if (!ok) return;
  await work(
    list.map((p) => p.id),
    async () => {
      for (const p of list) await store.deleteProfile(p.id);
      toast.success('Đã xoá');
    }
  );
}
function menu(p: PcBrowserProfile): MoreItem[] {
  const active = isActive(p);
  return [
    {
      label: 'Điều khiển',
      icon: MousePointerClick,
      disabled: !canRun.value || !store.canRemote || p.status === 'queued',
      run: () => (store.remoteId = p.id),
    },
    {
      label: 'Chạy kịch bản',
      icon: Play,
      disabled: !canRun.value || p.status === 'manual' || !p.scripts.some((s) => s.enabled),
      run: () => runOwn([p.id]),
    },
    { label: 'Chọn kịch bản', icon: Bot, run: () => show('script', [p.id]) },
    {
      label: 'Lấy đăng nhập Facebook',
      icon: Cookie,
      disabled: active || !canRun.value,
      run: () => show('login', [p.id]),
    },
    {
      label: 'Đưa đăng nhập về điện thoại',
      icon: ArrowUpFromLine,
      disabled: !p.fbUid || p.status === 'surfing' || p.status === 'queued' || !canRun.value,
      run: () => show('push', [p.id]),
    },
    { label: 'Đổi proxy', icon: Network, run: () => show('proxy', [p.id]) },
    { label: 'Thông số máy', icon: Fingerprint, run: () => show('device', [p.id]) },
    { label: 'Sửa hồ sơ', icon: Pencil, run: () => show('edit', [p.id]) },
    { label: 'Xoá hồ sơ', icon: Trash2, disabled: active, run: () => void removeAll([p]) },
  ];
}

// ---- Làm với nhiều hồ sơ ----
function openPicked(): void {
  const { value: ids } = picked;
  void work(ids, async () => {
    const res = await store.openManualBatch(ids);
    if (res.opened) toast.success(`Đã mở ${res.opened} hồ sơ trên máy tính`);
    if (res.skipped.length) toast.info(`Bỏ qua: ${res.skipped.join(', ')}`);
  });
}
function closePicked(): void {
  const on = pickedProfiles.value.filter(isActive);
  if (!on.length) return toast.info('Không có hồ sơ nào đang mở');
  void work(
    on.map((p) => p.id),
    async () => {
      for (const p of on) await store.closeProfile(p.id);
      toast.info(`Đã đóng ${on.length} hồ sơ`);
    }
  );
}
async function newDevices(): Promise<void> {
  const list = pickedProfiles.value.filter((p) => !isActive(p));
  if (!list.length) return toast.info('Các hồ sơ này đang mở, đóng lại rồi mới đổi được');
  const ok = await confirmModal.ask({
    title: `Đổi sang máy khác cho ${list.length} hồ sơ?`,
    message:
      'Màn hình, CPU, card đồ hoạ sẽ đổi hết. Nick đang đăng nhập rồi thì không nên đổi, dễ bị nghi là đổi máy.',
    confirmText: 'Đổi máy',
    variant: 'warning',
  });
  if (!ok) return;
  await work(
    list.map((p) => p.id),
    async () => {
      for (const p of list) await pcBrowserApi.regenerateFingerprint(store.conn, p.id);
      await store.refresh(true);
      toast.success(`Đã đổi thông số ${list.length} hồ sơ`);
    }
  );
}
const bulk = computed(() => [
  { label: 'Mở', icon: ExternalLink, run: openPicked },
  { label: 'Chạy ngay', icon: Play, run: () => runOwn(picked.value) },
  { label: 'Chọn kịch bản', icon: Bot, run: () => show('script', picked.value) },
  { label: 'Đổi proxy', icon: Network, run: () => show('proxy', picked.value) },
  { label: 'Đổi thông số', icon: Fingerprint, run: () => void newDevices() },
  { label: 'Đóng', icon: Square, run: closePicked },
]);
const bulkMore = computed<MoreItem[]>(() => [
  { label: 'Đổi nhóm', icon: Folder, run: () => show('group', picked.value) },
  {
    label: 'Xoá hồ sơ',
    icon: Trash2,
    disabled: pickedProfiles.value.some(isActive),
    run: () => void removeAll(pickedProfiles.value),
  },
]);

// ---- Tạm dừng, dừng hết ----
const pausing = ref(false);
async function togglePause(): Promise<void> {
  pausing.value = true;
  try {
    if (store.paused) await store.resumeRun();
    else await store.pauseRun();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    pausing.value = false;
  }
}
async function stopAll(): Promise<void> {
  try {
    await store.stopRun();
    toast.info('Đã dừng mọi kịch bản đang chạy');
  } catch (err) {
    toast.error((err as Error).message);
  }
}

const proxyName = (p: PcBrowserProfile): string =>
  p.proxyEnabled ? p.proxyName || p.proxySummary : 'Mạng của PC';
function proxyNote(p: PcBrowserProfile): { text: string; bad: boolean } {
  if (!p.proxyEnabled) return { text: 'Không qua proxy', bad: false };
  const x = store.proxies.find((i) => i.id === p.proxyId);
  if (!x) return { text: 'Proxy riêng', bad: false };
  if (x.lastError) return { text: 'Không vào được', bad: true };
  const text = [x.lastCountry, x.lastLatencyMs ? `${x.lastLatencyMs} ms` : ''].filter(Boolean);
  return { text: text.join(', ') || 'Chưa thử', bad: false };
}
const todayNote = (p: PcBrowserProfile): string =>
  p.status === 'surfing'
    ? 'Đang chạy'
    : p.status === 'manual'
      ? 'Đang mở'
      : p.lastSurfedAt
        ? formatRelativeTime(p.lastSurfedAt)
        : 'Chưa chạy';
const RING: Partial<Record<StatusTone, string>> = {
  bad: 'ring-2 ring-[#ff9d8f]',
  wait: 'ring-2 ring-[#ffc857]',
};
const COLS =
  'grid grid-cols-[28px_minmax(170px,1.5fr)_120px_minmax(165px,1.15fr)_minmax(110px,0.8fr)_minmax(165px,1.15fr)_100px_132px] items-center gap-x-3 px-3';
defineExpose({ add: () => show('edit'), fromPhone: () => show('fb') });
</script>

<template>
  <ProfileDetail
    v-if="opened"
    v-model:open-id="openId"
    v-model:search="search"
    v-model:filter="filter"
    :profile="opened"
    :rows="shown"
    :filters="filters"
    :menu="menu(opened)"
    :busy="isBusy(opened)"
    :can-run="canRun"
    @main="main(opened)"
    @show="(kind, workflowId) => show(kind, [opened!.id], workflowId)"
    @logs="emit('logs', opened.id)"
  />

  <div v-else class="relative flex min-h-0 flex-1 flex-col">
    <!-- Hàng lọc -->
    <div
      class="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3 pb-3 max-lg:bg-[#17212b] lg:px-4 lg:pt-4"
    >
      <SegTabs
        v-model="view"
        :tabs="views"
        label="Cách xem"
        class="max-lg:w-full"
        :fit="layout.isDesktop"
      />
      <div class="no-scrollbar flex items-center gap-1.5 overflow-x-auto max-lg:w-full">
        <button
          v-for="f in filters"
          :key="f.id"
          type="button"
          class="chip"
          :class="filter === f.id ? 'is-on' : ''"
          @click="filter = f.id"
        >
          <span v-if="f.dot" class="h-2 w-2 rounded-full" :class="f.dot" />
          {{ f.label }}
          <span class="tabular-nums opacity-75">{{ f.count }}</span>
        </button>
        <template v-if="store.isBusy">
          <button
            type="button"
            class="chip"
            :disabled="pausing"
            :title="store.paused ? 'Chạy tiếp' : 'Tạm dừng'"
            :aria-label="store.paused ? 'Chạy tiếp' : 'Tạm dừng'"
            @click="togglePause"
          >
            <component :is="store.paused ? Play : Pause" class="h-3.5 w-3.5" />
            <span class="lg:max-2xl:hidden">{{ store.paused ? 'Chạy tiếp' : 'Tạm dừng' }}</span>
          </button>
          <button
            type="button"
            class="chip !text-[#ffb4a8]"
            title="Dừng hết"
            aria-label="Dừng hết"
            @click="stopAll"
          >
            <Square class="h-3 w-3 fill-current" />
            <span class="lg:max-2xl:hidden">Dừng hết</span>
          </button>
        </template>
      </div>
      <div class="flex flex-1 items-center justify-end gap-2 max-lg:hidden">
        <ChipPop v-if="store.groups.length > 1" :label="group || 'Mọi nhóm'" :icon="Folder">
          <template #default="{ close }">
            <button
              v-for="g in ['', ...store.groups]"
              :key="g"
              type="button"
              class="flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-white/8"
              @click="
                group = g;
                close();
              "
            >
              {{ g || 'Mọi nhóm' }}
              <Check v-if="group === g" class="h-4 w-4 text-(--chat-tick)" />
            </button>
          </template>
        </ChipPop>
        <label
          class="flex h-[38px] w-48 items-center gap-2.5 rounded-xl bg-[#17212b] px-3 ring-(--chat-accent) focus-within:ring-1"
        >
          <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
          <input
            v-model="search"
            type="search"
            placeholder="Tìm tên hồ sơ"
            aria-label="Tìm tên hồ sơ"
            class="w-full min-w-0 bg-transparent text-[13.5px] outline-none placeholder:text-[#7f8fa0]"
          />
        </label>
        <button type="button" class="pbtn" :disabled="!canRun" @click="show('fb')">
          <Download class="h-4 w-4" />
          Lấy từ nick
        </button>
        <button type="button" class="pbtn is-main" @click="show('edit')">
          <Plus class="h-4 w-4" />
          Thêm hồ sơ
        </button>
      </div>
    </div>

    <div
      class="min-h-0 flex-1 overflow-auto px-3 pt-3 lg:px-4 lg:pt-0"
      :class="picked.length ? 'pb-24' : 'pb-4'"
    >
      <!-- Trống -->
      <div v-if="!shown.length" class="pcard mt-1 py-12 text-center">
        <Monitor class="mx-auto h-10 w-10 text-slate-500" />
        <h3 class="mt-3 text-[15px] font-bold text-white">
          {{ store.profiles.length ? 'Không có hồ sơ nào khớp' : 'Chưa có hồ sơ nào' }}
        </h3>
        <template v-if="!store.profiles.length">
          <p class="mx-auto mt-1 max-w-md text-[#93a3b4]">
            Mỗi hồ sơ là một trình duyệt riêng, giữ đăng nhập và proxy riêng. Dùng được cho mọi
            trang web.
          </p>
          <div class="mt-4 flex flex-wrap justify-center gap-2">
            <button type="button" class="pbtn is-main" @click="show('edit')">
              <Plus class="h-4 w-4" />
              Thêm hồ sơ
            </button>
            <button type="button" class="pbtn" :disabled="!canRun" @click="show('fb')">
              <Download class="h-4 w-4" />
              Lấy từ nick Facebook
            </button>
          </div>
        </template>
      </div>

      <!-- Dạng bảng trên máy tính -->
      <div
        v-else-if="view === 'table' && layout.isDesktop"
        role="table"
        aria-label="Các hồ sơ"
        class="min-w-[1090px] overflow-hidden rounded-2xl bg-[#17212b]"
      >
        <div role="row" class="h-[42px] text-[13px] font-semibold text-[#93a3b4]" :class="COLS">
          <button
            type="button"
            role="checkbox"
            :aria-checked="allPicked"
            aria-label="Chọn tất cả"
            class="flex h-5.5 w-5.5 cursor-pointer items-center justify-center rounded-full"
            :class="allPicked ? 'bg-(--chat-main) text-white' : 'border-2 border-[#5b6b7b]'"
            @click="toggleAll"
          >
            <Check v-if="allPicked" class="h-3.5 w-3.5" />
          </button>
          <span role="columnheader">Hồ sơ</span>
          <span role="columnheader">Trạng thái</span>
          <span role="columnheader">Thông số máy</span>
          <span role="columnheader">Proxy</span>
          <span role="columnheader">Kịch bản</span>
          <span role="columnheader">Hôm nay</span>
          <span />
        </div>
        <div
          v-for="p in shown"
          :key="p.id"
          role="row"
          class="min-h-[59px] cursor-pointer border-t border-black/25 py-1.5 transition-colors"
          :class="[COLS, pickedSet.has(p.id) ? 'bg-[#21364c]' : 'hover:bg-[#1c2834]']"
          @click="openId = p.id"
        >
          <button
            type="button"
            role="checkbox"
            :aria-checked="pickedSet.has(p.id)"
            :aria-label="`Chọn ${p.name}`"
            class="flex h-5.5 w-5.5 cursor-pointer items-center justify-center rounded-full"
            :class="
              pickedSet.has(p.id)
                ? 'bg-(--chat-main) text-white'
                : 'border-2 border-[#5b6b7b] hover:border-[#93a3b4]'
            "
            @click.stop="toggle(p.id)"
          >
            <Check v-if="pickedSet.has(p.id)" class="h-3.5 w-3.5" />
          </button>
          <span class="flex min-w-0 items-center gap-3">
            <ProfileFace :profile="p" />
            <span class="min-w-0">
              <button
                type="button"
                class="block max-w-full cursor-pointer truncate text-left text-sm font-semibold text-white"
              >
                {{ p.name }}
              </button>
              <span class="block truncate text-[13px] text-[#93a3b4]" :title="doingText(p)">{{
                doingText(p)
              }}</span>
            </span>
          </span>
          <span>
            <span
              class="inline-block rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold whitespace-nowrap"
              :class="TONE_PILL[statusOf(p).tone]"
              >{{ statusOf(p).label }}</span
            >
          </span>
          <span class="min-w-0">
            <span class="block truncate">{{ deviceLine(p) }}</span>
            <span class="block truncate text-[13px] text-[#93a3b4]" :title="deviceMore(p)">{{
              deviceMore(p)
            }}</span>
          </span>
          <span class="min-w-0">
            <span class="block truncate" :title="proxyName(p)">{{ proxyName(p) }}</span>
            <span
              class="block truncate text-[13px]"
              :class="proxyNote(p).bad ? 'text-[#ff9d8f]' : 'text-[#93a3b4]'"
              >{{ proxyNote(p).text }}</span
            >
          </span>
          <button
            type="button"
            class="flex min-w-0 cursor-pointer items-center gap-2 rounded-xl bg-white/5 px-2.5 py-1 text-left hover:bg-white/10"
            :aria-label="`Chọn kịch bản cho ${p.name}`"
            @click.stop="show('script', [p.id])"
          >
            <span class="min-w-0 flex-1">
              <span
                class="block truncate"
                :class="scriptsLine(p).empty ? 'text-[#93a3b4]' : 'text-slate-100'"
                >{{ scriptsLine(p).name }}</span
              >
              <span class="block truncate text-[13px] text-[#93a3b4]">{{
                scriptsLine(p).note
              }}</span>
            </span>
            <ChevronDown class="h-4 w-4 shrink-0 text-[#93a3b4]" />
          </button>
          <span class="min-w-0">
            <span class="block">{{ p.todaySessions }} lượt</span>
            <span class="block truncate text-[13px] text-[#93a3b4]">{{ todayNote(p) }}</span>
          </span>
          <span class="flex items-center justify-end gap-1" @click.stop>
            <button
              type="button"
              class="pbtn !min-h-[34px] !px-3"
              :class="!isActive(p) && !needsHand(p) ? 'is-main' : ''"
              :disabled="isBusy(p) || (!canRun && !isActive(p))"
              @click="main(p)"
            >
              <Loader2 v-if="isBusy(p)" class="h-4 w-4 animate-spin" />
              {{ statusOf(p).action }}
            </button>
            <MoreMenu :items="menu(p)" :label="`Thêm việc với ${p.name}`" />
          </span>
        </div>
      </div>

      <!-- Danh sách trên điện thoại -->
      <div v-else-if="view === 'table'" class="space-y-2">
        <div
          v-for="p in shown"
          :key="p.id"
          class="flex items-center gap-3 rounded-2xl bg-[#17212b] p-3"
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
            @click="openId = p.id"
          >
            <ProfileFace :profile="p" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[15px] font-semibold text-white">{{ p.name }}</span>
              <span
                class="block truncate text-[13px] font-semibold"
                :class="TONE_TEXT[statusOf(p).tone]"
                >{{ statusOf(p).label }}</span
              >
              <span class="block truncate text-[13px] text-[#93a3b4]">{{ deviceLine(p) }}</span>
            </span>
          </button>
          <button
            type="button"
            class="pbtn"
            :class="!isActive(p) && !needsHand(p) ? 'is-main' : ''"
            :disabled="isBusy(p) || (!canRun && !isActive(p))"
            @click="main(p)"
          >
            <Loader2 v-if="isBusy(p)" class="h-4 w-4 animate-spin" />
            {{ statusOf(p).action }}
          </button>
        </div>
      </div>

      <!-- Dạng màn hình -->
      <div
        v-else
        class="grid grid-cols-1 gap-3 p-0.5 sm:grid-cols-2 xl:grid-cols-3 min-[1360px]:grid-cols-4"
      >
        <article
          v-for="p in shown"
          :key="p.id"
          class="rounded-2xl bg-[#17212b] p-2"
          :class="RING[statusOf(p).tone]"
        >
          <button
            type="button"
            class="block w-full cursor-pointer text-left"
            :aria-label="`Xem ${p.name}`"
            @click="openId = p.id"
          >
            <ProfileScreen :profile="p" :every-sec="8" class="aspect-[16/9] w-full" />
            <span class="mt-2.5 flex items-center gap-3 px-1.5">
              <ProfileFace :profile="p" size="sm" />
              <span class="min-w-0">
                <span class="block truncate text-sm font-semibold text-white">{{ p.name }}</span>
                <span
                  class="block truncate text-[13px] font-semibold"
                  :class="TONE_TEXT[statusOf(p).tone]"
                  >{{ statusOf(p).label }}</span
                >
              </span>
            </span>
          </button>
          <div class="mt-2 space-y-1 px-1.5 text-[13px] text-[#93a3b4]">
            <button
              type="button"
              class="flex w-full cursor-pointer items-center gap-2 text-left text-slate-200 hover:text-white"
              :aria-label="`Chọn kịch bản cho ${p.name}`"
              @click="show('script', [p.id])"
            >
              <Bot class="h-3.5 w-3.5 shrink-0 text-(--chat-tick)" />
              <span class="min-w-0 flex-1 truncate">{{ scriptsLine(p).name }}</span>
              <ChevronDown class="h-4 w-4 shrink-0 text-[#93a3b4]" />
            </button>
            <p class="flex items-center gap-2">
              <Fingerprint class="h-3.5 w-3.5 shrink-0" />
              <span class="truncate">{{ deviceLine(p) }}</span>
            </p>
            <p class="flex items-center gap-2" :class="proxyNote(p).bad ? 'text-[#ff9d8f]' : ''">
              <Network class="h-3.5 w-3.5 shrink-0" />
              <span class="truncate"
                >{{ proxyName(p) }}{{ proxyNote(p).bad ? ', không vào được' : '' }}</span
              >
            </p>
          </div>
          <div class="mt-2.5 flex items-center gap-1 px-0.5">
            <button
              type="button"
              class="pbtn flex-1"
              :class="needsHand(p) ? 'is-main' : ''"
              :disabled="isBusy(p) || (!canRun && !isActive(p))"
              @click="main(p)"
            >
              <Loader2 v-if="isBusy(p)" class="h-4 w-4 animate-spin" />
              {{ statusOf(p).action === 'Mở' ? 'Mở trình duyệt' : statusOf(p).action }}
            </button>
            <MoreMenu :items="menu(p)" :label="`Thêm việc với ${p.name}`" />
          </div>
        </article>
      </div>
    </div>

    <!-- Thanh làm với nhiều hồ sơ -->
    <div
      v-if="picked.length && layout.isDesktop"
      class="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4"
    >
      <div
        class="pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl bg-(--chat-own) p-2 pl-4.5 shadow-2xl"
      >
        <span class="mr-2 font-bold text-white">Đã chọn {{ picked.length }}</span>
        <button v-for="b in bulk" :key="b.label" type="button" class="pbtn" @click="b.run()">
          <component :is="b.icon" class="h-4 w-4" />
          {{ b.label }}
        </button>
        <MoreMenu :items="bulkMore" label="Thêm việc" />
        <button type="button" class="icon-btn" aria-label="Bỏ chọn" @click="picked = []">
          <X class="h-4.5 w-4.5" />
        </button>
      </div>
    </div>
  </div>

  <template v-if="dialog">
    <ProfileDialog
      v-if="dialog.kind === 'edit'"
      :profile="dialogOne"
      :group="group"
      @close="dialog = null"
    />
    <PcFbImportBatchDialog
      v-else-if="dialog.kind === 'fb'"
      :groups="store.groups"
      @close="dialog = null"
    />
    <template v-else-if="dialogOne">
      <LoginDialog v-if="dialog.kind === 'login'" :profile="dialogOne" @close="dialog = null" />
      <DeviceDialog
        v-else-if="dialog.kind === 'device'"
        :profile="dialogOne"
        @close="dialog = null"
      />
      <PcFbPushDialog
        v-else-if="dialog.kind === 'push'"
        :profile="dialogOne"
        @close="dialog = null"
      />
      <ScriptPickDialog
        v-else-if="dialog.kind === 'script'"
        :profiles="dialogProfiles"
        :workflow-id="dialog.workflowId"
        @close="dialog = null"
      />
      <PickOneDialog
        v-else-if="dialog.kind === 'proxy' || dialog.kind === 'group'"
        :kind="dialog.kind"
        :profiles="dialogProfiles"
        @close="dialog = null"
      />
    </template>
  </template>
</template>
