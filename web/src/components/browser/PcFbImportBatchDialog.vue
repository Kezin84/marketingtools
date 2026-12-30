<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cookie,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  Square,
  XCircle,
} from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import {
  facebookApi,
  WorkerOutdatedError,
  type FacebookPersonalAccount,
} from '@/utils/facebookApi';
import type { PcBrowserProfile } from '@/utils/pcBrowserApi';

/** Nhập nhanh một hoặc nhiều nick Facebook đã lưu trên SUPER SONAI sang Trình duyệt ảo PC. */
const props = defineProps<{
  groups: string[];
}>();
const emit = defineEmits<{ close: [] }>();

const fbPersonal = useFacebookPersonalStore();
const store = usePcBrowserStore();
const toast = useToastStore();

const search = ref('');
const selectedIds = ref<string[]>([]);
const copyProxy = ref(true);
const targetGroup = ref('Facebook');

const running = ref(false);
const stopRequested = ref(false);
const currentName = ref('');
const doneCount = ref(0);
const totalCount = ref(0);

type RowOutcome = { state: 'ok' | 'warn' | 'error'; message: string };
const outcomes = ref<Record<string, RowOutcome>>({});

onMounted(() => {
  void fbPersonal.load(fbPersonal.loadState === 'ready');
});

const STATUS_RANK: Record<FacebookPersonalAccount['status'], number> = {
  live: 0,
  checkpoint: 1,
  expired: 2,
  error: 3,
};

const STATUS_BADGE: Record<FacebookPersonalAccount['status'], { label: string; cls: string }> = {
  live: { label: 'Hoạt động', cls: 'bg-emerald-500/15 text-emerald-300' },
  checkpoint: { label: 'Checkpoint', cls: 'bg-rose-500/15 text-rose-300' },
  expired: { label: 'Hết hạn', cls: 'bg-amber-500/15 text-amber-200' },
  error: { label: 'Đang lỗi', cls: 'bg-slate-500/20 text-slate-300' },
};

const cookieAccounts = computed(() =>
  [...fbPersonal.accounts]
    .filter((a) => a.hasCookie)
    .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.name.localeCompare(b.name, 'vi'))
);

const filteredAccounts = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return cookieAccounts.value;
  return cookieAccounts.value.filter((a) =>
    `${a.name} ${a.uid} ${a.username} ${a.note} ${a.proxySummary}`.toLowerCase().includes(q)
  );
});

const profileByUid = computed(() => {
  const map = new Map<string, PcBrowserProfile>();
  for (const p of store.profiles) {
    if (p.fbUid) map.set(p.fbUid, p);
  }
  return map;
});

function isBusyProfile(p?: PcBrowserProfile): boolean {
  return Boolean(p && (p.status === 'surfing' || p.status === 'manual' || p.status === 'queued'));
}

const selectedSet = computed(() => new Set(selectedIds.value));

function togglePick(acc: FacebookPersonalAccount): void {
  if (running.value) return;
  const existing = profileByUid.value.get(acc.uid);
  if (isBusyProfile(existing)) return;
  const next = new Set(selectedIds.value);
  if (!next.delete(acc.id)) next.add(acc.id);
  selectedIds.value = [...next];
}

function selectAllLive(): void {
  if (running.value) return;
  const ids = filteredAccounts.value
    .filter((a) => a.status === 'live' && !isBusyProfile(profileByUid.value.get(a.uid)))
    .map((a) => a.id);
  selectedIds.value = ids;
}

function selectAllVisible(): void {
  if (running.value) return;
  const ids = filteredAccounts.value
    .filter((a) => !isBusyProfile(profileByUid.value.get(a.uid)))
    .map((a) => a.id);
  selectedIds.value = ids;
}

const groupOptions = computed(() => {
  const set = new Set<string>(['Facebook', ...props.groups]);
  return [...set];
});

function handleClose(): void {
  if (running.value) {
    stopRequested.value = true;
    return;
  }
  emit('close');
}

async function runImport(): Promise<void> {
  const targets = cookieAccounts.value.filter((a) => selectedSet.value.has(a.id));
  if (!targets.length || running.value) return;

  running.value = true;
  stopRequested.value = false;
  outcomes.value = {};
  doneCount.value = 0;
  totalCount.value = targets.length;

  let okCount = 0;
  let warnCount = 0;
  let errCount = 0;

  try {
    for (const acc of targets) {
      if (stopRequested.value) break;
      currentName.value = acc.name || acc.uid;

      try {
        const session = await facebookApi.personalExportSession(acc.id);
        const existing = store.profiles.find((p) => p.fbUid && p.fbUid === (session.uid || acc.uid));

        let profileId: string;
        if (existing) {
          if (isBusyProfile(existing)) {
            throw new Error(`Hồ sơ "${existing.name}" đang mở hoặc đang lướt, hãy đóng trước.`);
          }
          profileId = existing.id;
          if (copyProxy.value && session.proxy) {
            await store.updateProfile(profileId, {
              proxyId: null,
              proxy: session.proxy,
            });
          }
        } else {
          const created = await store.createProfile({
            name: (session.name || acc.name || `FB ${acc.uid}`).trim(),
            group: targetGroup.value || 'Facebook',
            startUrl: 'https://www.facebook.com/',
            note: session.note || acc.note || '',
            enabled: true,
            ...(copyProxy.value && session.proxy ? { proxy: session.proxy } : {}),
          });
          profileId = created.id;
        }

        const res = await store.importCookies(profileId, session.cookie);
        if (res.status === 'ready') {
          okCount += 1;
          outcomes.value = {
            ...outcomes.value,
            [acc.id]: {
              state: 'ok',
              message: existing
                ? `Đã cập nhật hồ sơ "${existing.name}"${copyProxy.value && session.proxy ? ' + Proxy' : ''}`
                : `Đã tạo hồ sơ & nạp thành công${copyProxy.value && session.proxy ? ' + Proxy' : ''}`,
            },
          };
        } else {
          warnCount += 1;
          outcomes.value = {
            ...outcomes.value,
            [acc.id]: { state: 'warn', message: res.message },
          };
        }
      } catch (err) {
        errCount += 1;
        const msg =
          err instanceof WorkerOutdatedError
            ? 'Điện thoại chưa cập nhật bản v97 để trích cookie sang Trình duyệt ảo.'
            : (err as Error).message || 'Không nạp được nick này';
        outcomes.value = {
          ...outcomes.value,
          [acc.id]: { state: 'error', message: msg },
        };
        if (err instanceof WorkerOutdatedError) {
          toast.error(msg);
          break;
        }
      } finally {
        doneCount.value += 1;
      }
    }

    const parts = [
      okCount && `${okCount} thành công`,
      warnCount && `${warnCount} cần kiểm tra/CP`,
      errCount && `${errCount} lỗi`,
    ].filter(Boolean);
    if (parts.length) {
      if (errCount === 0 && warnCount === 0) toast.success(`Nạp từ nick FB xong: ${parts.join(', ')}`);
      else toast.info(`Nạp từ nick FB: ${parts.join(', ')}`);
    }
  } finally {
    running.value = false;
    currentName.value = '';
  }
}
</script>

<template>
  <PageDialog
    title="Lấy nick Facebook đã lưu nạp vào Trình duyệt ảo"
    sub="Tự tạo hồ sơ mới hoặc cập nhật cookie cho hồ sơ trùng UID, có thể chép kèm Proxy để khớp IP"
    wide
    @close="handleClose"
  >
    <div class="space-y-3.5">
      <!-- Thanh tìm & chọn nhanh -->
      <div class="flex flex-wrap items-center gap-2">
        <div class="relative min-w-44 flex-1">
          <Search class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7f8fa0]" />
          <input
            v-model="search"
            type="search"
            placeholder="Tìm tên nick, UID, ghi chú..."
            class="field !pl-9 !py-1.5 text-sm"
            :disabled="running"
          />
        </div>
        <button
          type="button"
          class="chip"
          :disabled="running || !filteredAccounts.length"
          @click="selectAllLive"
        >
          Chọn nick đang sống
        </button>
        <button
          type="button"
          class="chip"
          :disabled="running || !filteredAccounts.length"
          @click="selectedIds.length === filteredAccounts.length ? (selectedIds = []) : selectAllVisible()"
        >
          {{ selectedIds.length === filteredAccounts.length && filteredAccounts.length ? 'Bỏ chọn' : 'Chọn hết' }}
        </button>
        <button
          type="button"
          class="icon-btn"
          title="Tải lại danh sách nick FB"
          :disabled="running || fbPersonal.loadState === 'loading'"
          @click="fbPersonal.load(false)"
        >
          <RefreshCw class="h-4 w-4" :class="fbPersonal.loadState === 'loading' && 'animate-spin'" />
        </button>
      </div>

      <!-- Tùy chọn Proxy & Nhóm -->
      <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#0e1621] p-3">
        <div class="min-w-0 flex-1">
          <p class="text-[13px] font-semibold text-white">Chép kèm Proxy của nick FB (khuyên bật)</p>
          <p class="text-xs text-[#93a3b4]">
            Nếu nick trên điện thoại đang gắn Proxy, chép sang hồ sơ PC giúp 2 bên đi ra cùng 1 IP, giảm rủi ro checkpoint.
          </p>
        </div>
        <SwitchToggle v-model="copyProxy" label="Chép kèm Proxy của nick FB" :disabled="running" />
      </div>

      <div class="flex flex-wrap items-center gap-2 text-xs text-[#93a3b4]">
        <span>Nhóm cho hồ sơ tạo mới:</span>
        <select v-model="targetGroup" class="field !w-auto !py-1 text-xs" :disabled="running">
          <option v-for="g in groupOptions" :key="g" :value="g">{{ g }}</option>
        </select>
      </div>

      <!-- Tiến độ khi đang chạy -->
      <div v-if="running" class="space-y-1.5 rounded-xl bg-sky-500/10 p-3 text-xs text-sky-200">
        <div class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-2 font-semibold">
            <Loader2 class="h-4 w-4 animate-spin" />
            Đang nạp {{ Math.min(doneCount + 1, totalCount) }}/{{ totalCount }}: {{ currentName }}
          </span>
          <span class="tabular-nums">{{ doneCount }}/{{ totalCount }}</span>
        </div>
        <p v-if="stopRequested" class="text-amber-200">
          Sẽ dừng lại sau khi xong nick hiện tại...
        </p>
      </div>

      <!-- Danh sách nick FB -->
      <div v-if="fbPersonal.loadState === 'loading' && !cookieAccounts.length" class="py-10 text-center text-xs text-[#93a3b4]">
        <Loader2 class="mx-auto mb-2 h-5 w-5 animate-spin text-(--chat-accent)" />
        Đang tải danh sách nick Facebook từ điện thoại...
      </div>

      <p
        v-else-if="fbPersonal.loadError && !cookieAccounts.length"
        class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200"
      >
        {{ fbPersonal.loadError }}
      </p>

      <div v-else-if="!cookieAccounts.length" class="rounded-xl bg-[#0e1621] p-6 text-center text-xs text-[#93a3b4]">
        Chưa có nick Facebook cá nhân nào lưu cookie trên SUPER SONAI.
      </div>

      <div v-else class="max-h-72 space-y-1.5 overflow-y-auto pr-1">
        <button
          v-for="acc in filteredAccounts"
          :key="acc.id"
          type="button"
          class="flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition"
          :class="
            selectedSet.has(acc.id)
              ? 'border-(--chat-accent) bg-(--chat-accent)/12'
              : 'border-white/8 bg-[#0e1621] hover:border-white/20'
          "
          :disabled="running || isBusyProfile(profileByUid.get(acc.uid))"
          @click="togglePick(acc)"
        >
          <span
            class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition"
            :class="
              selectedSet.has(acc.id)
                ? 'border-(--chat-main) bg-(--chat-main) text-white'
                : 'border-slate-600 bg-[#17212b] text-transparent'
            "
          >
            <Check class="h-3.5 w-3.5" />
          </span>

          <span class="min-w-0 flex-1 space-y-1">
            <span class="flex flex-wrap items-center gap-1.5">
              <strong class="truncate text-[13.5px] text-white">{{ acc.name || acc.uid }}</strong>
              <span
                class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                :class="STATUS_BADGE[acc.status].cls"
              >
                {{ STATUS_BADGE[acc.status].label }}
              </span>
              <span
                v-if="profileByUid.get(acc.uid)"
                class="rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[11px] text-sky-200"
              >
                Đã có: {{ profileByUid.get(acc.uid)!.name }} (cập nhật)
              </span>
              <span
                v-else
                class="rounded-md bg-white/8 px-1.5 py-0.5 text-[11px] text-slate-300"
              >
                Tạo hồ sơ mới
              </span>
            </span>

            <span class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-[#93a3b4]">
              <span>UID {{ acc.uid }}</span>
              <span class="inline-flex items-center gap-1">
                <Globe class="h-3 w-3" :class="acc.proxyEnabled ? 'text-sky-300' : 'opacity-50'" />
                {{ acc.proxyEnabled ? acc.proxySummary : 'Không có proxy' }}
              </span>
              <span
                v-if="acc.missingDeviceCookies.length"
                class="inline-flex items-center gap-1 text-amber-300"
              >
                <AlertTriangle class="h-3 w-3" />
                Thiếu {{ acc.missingDeviceCookies.join(', ') }}
              </span>
            </span>

            <span
              v-if="outcomes[acc.id]"
              class="flex items-center gap-1 text-[11.5px]"
              :class="
                outcomes[acc.id]!.state === 'ok'
                  ? 'text-emerald-300'
                  : outcomes[acc.id]!.state === 'warn'
                    ? 'text-amber-300'
                    : 'text-rose-300'
              "
            >
              <CheckCircle2 v-if="outcomes[acc.id]!.state === 'ok'" class="h-3.5 w-3.5 shrink-0" />
              <AlertTriangle v-else-if="outcomes[acc.id]!.state === 'warn'" class="h-3.5 w-3.5 shrink-0" />
              <XCircle v-else class="h-3.5 w-3.5 shrink-0" />
              {{ outcomes[acc.id]!.message }}
            </span>
          </span>
        </button>
      </div>
    </div>

    <template #foot>
      <div class="flex flex-wrap items-center gap-2">
        <span class="min-w-0 flex-1 truncate text-xs text-[#93a3b4]">
          Đã chọn {{ selectedIds.length }} / {{ cookieAccounts.length }} nick có cookie
        </span>
        <template v-if="running">
          <button
            type="button"
            class="pbtn"
            :disabled="stopRequested"
            @click="stopRequested = true"
          >
            <Square class="h-3.5 w-3.5" />
            {{ stopRequested ? 'Đang dừng...' : 'Dừng sau nick này' }}
          </button>
        </template>
        <template v-else>
          <button type="button" class="pbtn" @click="emit('close')">Đóng</button>
          <button
            type="button"
            class="pbtn is-main"
            :disabled="!selectedIds.length"
            @click="runImport"
          >
            <Cookie class="h-4 w-4" />
            Nạp {{ selectedIds.length || '' }} nick vào Trình duyệt ảo
          </button>
        </template>
      </div>
    </template>
  </PageDialog>
</template>
