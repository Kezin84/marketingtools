<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ArrowLeft,
  Bot,
  Check,
  CircleAlert,
  ExternalLink,
  Folder,
  Info,
  Loader2,
  LogIn,
  MousePointerClick,
  Network,
  Search,
  Square,
  TriangleAlert,
} from 'lucide-vue-next';
import ProfileFace from '@/components/browser/ProfileFace.vue';
import ProfileScreen from '@/components/browser/ProfileScreen.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ListRow from '@/components/page/ListRow.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcScriptsStore } from '@/stores/pcScripts';
import { useToastStore } from '@/stores/toast';
import type { MoreItem } from '@/utils/moreMenu';
import {
  pcBrowserApi,
  type PcBrowserProfile,
  type PcDeviceFingerprint,
  type PcProfileScript,
} from '@/utils/pcBrowserApi';
import {
  doingText,
  isActive,
  isNoStart,
  isToday,
  siteOf,
  statusOf,
  TONE_TEXT,
} from '@/utils/pcProfile';
import { scheduleText, scriptNote } from '@/utils/pcSchedule';
import { scriptLook } from '@/utils/pcSteps';
import { formatRelativeTime, formatShortTime } from '@/utils/time';

type Filter = 'all' | 'run' | 'hand';
/** Chi tiết một hồ sơ, bên trái vẫn còn danh sách để bấm qua hồ sơ khác. */
const props = defineProps<{
  profile: PcBrowserProfile;
  rows: PcBrowserProfile[];
  filters: Array<{ id: Filter; label: string; dot: string; count: number }>;
  menu: MoreItem[];
  busy: boolean;
  canRun: boolean;
}>();
const emit = defineEmits<{
  main: [];
  show: [kind: 'login' | 'proxy' | 'group' | 'device' | 'script', workflowId?: string];
  logs: [];
}>();
const openId = defineModel<string>('openId', { required: true });
const search = defineModel<string>('search', { required: true });
const filter = defineModel<Filter>('filter', { required: true });
const store = usePcBrowserStore();
const scripts = usePcScriptsStore();
const toast = useToastStore();

const active = computed(() => isActive(props.profile));
const shotAt = ref(0);
watch(
  () => props.profile.id,
  () => (shotAt.value = 0)
);

// ---- Hôm nay ----
const runsToday = computed(() =>
  scripts.history.filter((r) => r.profileId === props.profile.id && isToday(r.startedAt))
);
const today = computed(() => {
  const runs = runsToday.value;
  const minutes = runs.reduce((n, r) => n + (r.endedAt - r.startedAt) / 60_000, 0);
  return [
    { n: runs.length, label: 'Lượt chạy' },
    { n: Math.round(minutes), label: 'Phút chạy' },
    { n: runs.reduce((n, r) => n + r.hitsFound, 0), label: 'Bài khớp' },
  ];
});
const LEVEL = {
  info: { icon: Info, cls: 'text-[#8fd0ff]' },
  ok: { icon: Check, cls: 'text-[#5fd98a]' },
  warn: { icon: TriangleAlert, cls: 'text-[#ffc857]' },
  error: { icon: CircleAlert, cls: 'text-[#ff9d8f]' },
};
const logs = computed(() =>
  store.logs.filter((l) => l.profileId === props.profile.id && isToday(l.at)).slice(0, 8)
);

// ---- Đang chạy tới đâu ----
const live = computed(() => props.profile.live);
const progress = computed(() => {
  const l = live.value;
  return l && l.mode !== 'manual' && l.targetSec > 0
    ? Math.min(100, (l.elapsedSec / l.targetSec) * 100)
    : null;
});
const timeLeft = computed(() => {
  const l = live.value;
  if (!l || l.mode === 'manual') return '';
  const left = Math.ceil((l.targetSec - l.elapsedSec) / 60);
  if (l.targetSec > 0 && left > 0) return `Còn ${left} phút`;
  return `Đã chạy ${Math.max(1, Math.round(l.elapsedSec / 60))} phút`;
});

// ---- Kịch bản ----
const TONE = {
  main: 'bg-(--chat-main)',
  good: 'bg-[#1f7a45]',
  wait: 'bg-[#8a5d10]',
  mute: 'bg-[#42525f]',
};
const look = (s: PcProfileScript) => scriptLook(scripts.byId(s.workflowId) || { steps: [] });
async function setOn(s: PcProfileScript, enabled: boolean): Promise<void> {
  try {
    await store.assignScript([props.profile.id], s.workflowId, { enabled });
  } catch (err) {
    toast.error((err as Error).message);
  }
}
const noteOf = (s: PcProfileScript): string => {
  const note = scriptNote(props.profile, s);
  return note === 'Đang chạy' && s.schedule.kind !== 'manual'
    ? `Đang chạy, ${scheduleText(s.schedule).toLowerCase()}`
    : note;
};

// ---- Thông tin máy ----
const print = ref<PcDeviceFingerprint | null>(null);
watch(
  [() => props.profile.id, () => JSON.stringify(props.profile.device)],
  async ([id]) => {
    print.value = null;
    if (!props.profile.device) return;
    try {
      const res = await pcBrowserApi.getFingerprint(store.conn, id);
      if (id === props.profile.id) print.value = res.fingerprint;
    } catch {
      // Không đọc được thì chỉ thiếu hai dòng cuối
    }
  },
  { immediate: true }
);
const LANGS: Record<string, string> = {
  vi: 'Tiếng Việt',
  en: 'Tiếng Anh',
  th: 'Tiếng Thái',
  id: 'Tiếng Indonesia',
  ja: 'Tiếng Nhật',
  ko: 'Tiếng Hàn',
  zh: 'Tiếng Trung',
};
const specs = computed(() => {
  const d = props.profile.device;
  if (!d) return [];
  const f = print.value;
  return [
    ['Hệ điều hành', d.os],
    ['Màn hình', d.screen],
    ['Card đồ hoạ', d.gpu],
    ['CPU', `${d.cpu} nhân`],
    ...(f
      ? [
          ['Ngôn ngữ', LANGS[f.locale.slice(0, 2)] || f.locale],
          ['Múi giờ', f.timezone.split('/').pop()!.replace(/_/g, ' ')],
          ['IP thật', f.webrtcBlocked ? 'Đang giấu' : 'Không giấu'],
        ]
      : []),
  ] as Array<[string, string]>;
});
/**
 * Chỉ Facebook mới lấy được đăng nhập từ nick đã lưu, trang khác thì tự đăng nhập trong cửa sổ.
 * Hồ sơ không mở sẵn trang nào thì vẫn có thể chạy kịch bản Facebook.
 */
const isFacebook = computed(
  () => siteOf(props.profile.startUrl) === 'facebook' || isNoStart(props.profile.startUrl)
);
const login = computed(() => {
  const p = props.profile;
  if (p.status === 'login_required') return { text: 'Hết đăng nhập', cls: 'text-[#ffc857]' };
  if (p.status === 'checkpoint') return { text: 'Bị xác minh', cls: 'text-[#ff9d8f]' };
  if (p.fbUid || p.fbName) return { text: p.fbName || `UID ${p.fbUid}`, cls: 'text-[#5fd98a]' };
  return isFacebook.value
    ? { text: 'Chưa có nick Facebook', cls: 'text-white' }
    : { text: 'Mở trình duyệt để đăng nhập', cls: 'text-white' };
});
const proxy = computed(() => {
  const p = props.profile;
  if (!p.proxyEnabled) return { text: 'Mạng của PC', bad: false };
  const x = store.proxies.find((i) => i.id === p.proxyId);
  const name = p.proxyName || p.proxySummary;
  if (x?.lastError) return { text: `${name}, không vào được`, bad: true };
  return { text: x?.lastLatencyMs ? `${name}, ${x.lastLatencyMs} ms` : name, bad: false };
});
</script>

<template>
  <div
    class="flex min-h-0 flex-1 max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:bg-[#0e1621] max-lg:pb-[env(safe-area-inset-bottom)]"
  >
    <!-- Danh sách bên trái -->
    <aside
      class="flex w-[344px] shrink-0 flex-col border-r border-black/30 bg-[#17212b] max-lg:hidden max-xl:w-[280px]"
      aria-label="Các hồ sơ"
    >
      <div class="space-y-2.5 p-3 pb-2">
        <button type="button" class="pbtn w-full !justify-start" @click="openId = ''">
          <ArrowLeft class="h-4 w-4" />
          Về xem tổng quan
        </button>
        <label
          class="flex h-[38px] items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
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
        <div class="no-scrollbar flex gap-1.5 overflow-x-auto">
          <button
            v-for="f in filters"
            :key="f.id"
            type="button"
            class="chip"
            :class="filter === f.id ? 'is-on' : ''"
            @click="filter = f.id"
          >
            <span v-if="f.dot" class="h-2 w-2 rounded-full" :class="f.dot" />
            {{ f.label }} <span class="tabular-nums opacity-75">{{ f.count }}</span>
          </button>
        </div>
      </div>
      <div class="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2.5">
        <ListRow
          v-for="p in rows"
          :key="p.id"
          :title="p.name"
          :sub="doingText(p)"
          :on="p.id === profile.id"
          @click="openId = p.id"
        >
          <template #lead>
            <ProfileFace :profile="p" :edge="p.id === profile.id ? '#2b5278' : '#17212b'" />
          </template>
          <template #end>
            <span
              class="shrink-0 self-start pt-0.5 text-xs font-semibold"
              :class="p.id === profile.id ? 'text-white' : TONE_TEXT[statusOf(p).tone]"
              >{{ statusOf(p).label }}</span
            >
          </template>
        </ListRow>
        <p v-if="!rows.length" class="py-8 text-center text-[13px] text-[#93a3b4]">
          Không có hồ sơ nào khớp.
        </p>
      </div>
    </aside>

    <section class="flex min-w-0 flex-1 flex-col" :aria-label="profile.name">
      <header
        class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2.5 border-b border-black/30 bg-[#17212b] px-4 py-3 max-lg:px-2"
      >
        <button
          type="button"
          class="icon-btn lg:hidden"
          aria-label="Về danh sách"
          @click="openId = ''"
        >
          <ArrowLeft class="h-5 w-5" />
        </button>
        <ProfileFace :profile="profile" size="lg" />
        <div class="min-w-0 flex-1">
          <h2 class="truncate text-lg leading-snug font-bold text-white max-lg:text-base">
            {{ profile.name }}
          </h2>
          <p class="truncate text-[13px]" :class="TONE_TEXT[statusOf(profile).tone]">
            {{ statusOf(profile).label }}
          </p>
        </div>
        <div class="flex items-center gap-2 max-sm:order-last max-sm:w-full max-sm:px-2">
          <button type="button" class="pbtn max-sm:flex-1" @click="emit('show', 'script')">
            <Bot class="h-4 w-4" />
            Chọn kịch bản
          </button>
          <button
            type="button"
            class="pbtn max-sm:flex-1"
            :class="active ? '' : 'is-main'"
            :disabled="busy || (!canRun && !active)"
            @click="emit('main')"
          >
            <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
            <component :is="active ? Square : ExternalLink" v-else class="h-4 w-4" />
            {{ active ? statusOf(profile).action : 'Mở trình duyệt' }}
          </button>
        </div>
        <MoreMenu :items="menu" />
      </header>

      <div class="min-h-0 flex-1 overflow-y-auto p-3 lg:p-4">
        <p
          v-if="profile.lastError"
          class="mb-3 flex items-start gap-2 rounded-2xl bg-[#3a2626] px-4 py-3 text-[#ffb4a8]"
        >
          <CircleAlert class="mt-0.5 h-4 w-4 shrink-0" />
          {{ profile.lastError }}
        </p>
        <div class="grid items-start gap-3 lg:gap-3.5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div class="min-w-0 space-y-3 lg:space-y-3.5">
            <section class="pcard">
              <div class="mb-3 flex items-baseline justify-between gap-3">
                <h3 class="text-[15px] font-bold text-white">Màn hình lúc này</h3>
                <span v-if="live && shotAt" class="text-[13px] text-[#93a3b4]">
                  Cập nhật {{ formatRelativeTime(shotAt).toLowerCase() }}
                </span>
              </div>
              <ProfileScreen
                :profile="profile"
                class="aspect-[16/9] w-full"
                @shot="(at) => (shotAt = at)"
              />
              <button
                type="button"
                class="pbtn is-main mt-3 w-full max-lg:!min-h-12"
                :disabled="!canRun || !store.canRemote || profile.status === 'queued'"
                @click="store.remoteId = profile.id"
              >
                <MousePointerClick class="h-4.5 w-4.5" />
                Điều khiển
              </button>
              <p class="mt-2 text-[13px] text-[#93a3b4]">
                {{
                  !store.canRemote
                    ? 'Khởi động lại phần trình duyệt ảo trên máy tính thì mới dùng được.'
                    : live?.hold === 'code'
                      ? 'Trang đang hỏi mã xác minh, vào nhập rồi cho máy chạy tiếp.'
                      : live
                        ? 'Bấm, gõ vào trang ngay từ máy bạn đang cầm.'
                        : 'Hồ sơ sẽ mở ẩn, không hiện cửa sổ trên máy tính.'
                }}
              </p>
              <template v-if="live">
                <div class="mt-3 flex items-baseline justify-between gap-3">
                  <span class="min-w-0 truncate">{{ doingText(profile) }}</span>
                  <span class="shrink-0 text-[13px] text-[#93a3b4]">{{ timeLeft }}</span>
                </div>
                <div
                  v-if="progress !== null"
                  class="mt-2 h-1 overflow-hidden rounded-full bg-white/15"
                >
                  <div
                    class="h-full rounded-full bg-(--chat-tick) transition-[width] duration-500"
                    :style="{ width: `${progress}%` }"
                  />
                </div>
              </template>
            </section>

            <section class="pcard">
              <div class="mb-3 flex items-baseline justify-between gap-3">
                <h3 class="text-[15px] font-bold text-white">Hôm nay</h3>
                <button
                  type="button"
                  class="cursor-pointer text-[13px] text-(--chat-tick) hover:underline"
                  @click="emit('logs')"
                >
                  Xem hết nhật ký
                </button>
              </div>
              <div class="grid grid-cols-3 gap-2">
                <div
                  v-for="t in today"
                  :key="t.label"
                  class="flex flex-wrap items-baseline gap-x-2 rounded-xl bg-[#0e1621] px-3 py-2"
                >
                  <span class="text-xl font-bold text-white tabular-nums">{{ t.n }}</span>
                  <span class="text-[13px] text-[#93a3b4]">{{ t.label }}</span>
                </div>
              </div>
              <ul v-if="logs.length" class="mt-3 space-y-2.5">
                <li v-for="l in logs" :key="l.id" class="flex items-start gap-3">
                  <component
                    :is="LEVEL[l.level].icon"
                    class="mt-0.5 h-4 w-4 shrink-0"
                    :class="LEVEL[l.level].cls"
                  />
                  <span class="min-w-0 flex-1 break-words">{{ l.message }}</span>
                  <span class="shrink-0 text-[13px] text-[#93a3b4] tabular-nums">{{
                    formatShortTime(l.at)
                  }}</span>
                </li>
              </ul>
              <p v-else class="mt-3 text-[13px] text-[#93a3b4]">Hôm nay chưa làm gì.</p>
            </section>
          </div>

          <div class="min-w-0 space-y-3 lg:space-y-3.5">
            <section class="pcard">
              <div class="flex items-baseline justify-between gap-3">
                <h3 class="text-[15px] font-bold text-white">Kịch bản</h3>
                <button
                  type="button"
                  class="cursor-pointer text-[13px] text-(--chat-tick) hover:underline"
                  @click="emit('show', 'script')"
                >
                  Thêm
                </button>
              </div>
              <p v-if="!profile.scripts.length" class="mt-2 text-[13px] text-[#93a3b4]">
                Chưa chọn kịch bản, hồ sơ này chỉ mở tay.
              </p>
              <div
                v-for="s in profile.scripts"
                :key="s.workflowId"
                class="flex items-center gap-3 border-white/6 py-2 not-first-of-type:border-t"
              >
                <button
                  type="button"
                  class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
                  :aria-label="`Đổi lịch ${s.name}`"
                  @click="emit('show', 'script', s.workflowId)"
                >
                  <span
                    class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white"
                    :class="TONE[look(s).tone]"
                  >
                    <component :is="look(s).icon" class="h-4.5 w-4.5" />
                  </span>
                  <span class="min-w-0">
                    <span class="block truncate font-semibold text-white">{{ s.name }}</span>
                    <span
                      class="block truncate text-[13px]"
                      :class="
                        live?.workflowId === s.workflowId
                          ? 'text-[#5fd98a]'
                          : s.held && s.enabled
                            ? 'text-[#ffc857]'
                            : 'text-[#93a3b4]'
                      "
                      >{{ noteOf(s) }}</span
                    >
                  </span>
                </button>
                <SwitchToggle
                  :model-value="s.enabled"
                  :label="`Bật ${s.name}`"
                  @update:model-value="(on) => setOn(s, on)"
                />
              </div>
            </section>

            <section class="pcard divide-y divide-white/6 !py-1.5">
              <div
                v-for="r in [
                  {
                    icon: LogIn,
                    label: 'Đăng nhập',
                    text: login.text,
                    cls: login.cls,
                    act: isFacebook || profile.fbUid ? 'Lấy lại' : '',
                    kind: 'login' as const,
                    off: active || !canRun,
                  },
                  {
                    icon: Network,
                    label: 'Proxy',
                    text: proxy.text,
                    cls: proxy.bad ? 'text-[#ff9d8f]' : 'text-white',
                    act: 'Đổi',
                    kind: 'proxy' as const,
                    off: false,
                  },
                  {
                    icon: Folder,
                    label: 'Nhóm',
                    text: profile.group || 'Facebook',
                    cls: 'text-white',
                    act: 'Đổi',
                    kind: 'group' as const,
                    off: false,
                  },
                ]"
                :key="r.label"
                class="flex items-center gap-3 py-2.5"
              >
                <component :is="r.icon" class="h-4.5 w-4.5 shrink-0 text-(--chat-tick)" />
                <span class="min-w-0 flex-1">
                  <span class="block text-[13px] text-[#93a3b4]">{{ r.label }}</span>
                  <span class="block truncate font-semibold" :class="r.cls" :title="r.text">{{
                    r.text
                  }}</span>
                </span>
                <button
                  v-if="r.act"
                  type="button"
                  class="shrink-0 cursor-pointer text-[13px] text-(--chat-tick) hover:underline disabled:cursor-default disabled:opacity-40"
                  :disabled="r.off"
                  @click="emit('show', r.kind)"
                >
                  {{ r.act }}
                </button>
              </div>
            </section>

            <section class="pcard">
              <div class="flex items-baseline justify-between gap-3">
                <h3 class="text-[15px] font-bold text-white">Thông số máy</h3>
                <button
                  type="button"
                  class="cursor-pointer text-[13px] text-(--chat-tick) hover:underline"
                  @click="emit('show', 'device')"
                >
                  Sửa
                </button>
              </div>
              <dl v-if="specs.length" class="mt-1.5 divide-y divide-white/6">
                <div
                  v-for="[k, v] in specs"
                  :key="k"
                  class="flex items-baseline justify-between gap-4 py-1.5"
                >
                  <dt class="shrink-0 text-[#93a3b4]">{{ k }}</dt>
                  <dd class="min-w-0 truncate font-semibold text-white" :title="v">{{ v }}</dd>
                </div>
              </dl>
              <p v-else class="mt-2 text-[13px] text-[#93a3b4]">
                Mở hồ sơ lần đầu thì máy mới tạo thông số.
              </p>
            </section>
            <p v-if="profile.note" class="px-1 text-[13px] text-[#93a3b4]">{{ profile.note }}</p>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
