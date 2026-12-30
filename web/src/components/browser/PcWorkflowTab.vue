<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  AlertTriangle,
  Bell,
  Bot,
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Monitor,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-vue-next';
import PcWorkflowEditorDialog from '@/components/browser/PcWorkflowEditorDialog.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { downloadCsv, downloadText } from '@/utils/csv';
import { pcEmulatorApi, type PcEmulatorInstance } from '@/utils/pcEmulatorApi';
import {
  pcWorkflowApi,
  PcWorkflowOutdatedError,
  type PcWorkflowDefinition,
  type PcWorkflowState,
  type PcWorkflowStep,
} from '@/utils/pcWorkflowApi';
import { formatDateTimeVN, formatRelativeTime } from '@/utils/time';

const browserStore = usePcBrowserStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const subTab = ref<'builder' | 'hits' | 'default'>('builder');
const wfState = ref<PcWorkflowState | null>(null);
const loading = ref(false);
const outdated = ref(false);
const error = ref('');

// Trình sửa kịch bản
const editorOpen = ref(false);
const editingWorkflow = ref<PcWorkflowDefinition | null>(null);

// Chọn hồ sơ / máy ảo để chạy kịch bản
const runTargetWf = ref<PcWorkflowDefinition | null>(null);
const androidList = ref<PcEmulatorInstance[]>([]);
const pickedTargets = ref<Array<string | number>>([]);
const runBusy = ref(false);

// Báo Telegram Bot
const alertPanelOpen = ref(false);
const alertEnabled = ref(false);
const alertBotToken = ref('');
const alertChatId = ref('');
const alertSaving = ref(false);
const alertTesting = ref(false);

// Lọc bảng Bài khớp
const hitSearch = ref('');

let pollTimer = 0;
let inFlight = false;

async function refresh(silent = false): Promise<void> {
  if (inFlight && silent) return;
  inFlight = true;
  if (!silent) loading.value = true;
  try {
    const data = await pcWorkflowApi.getState(browserStore.conn);
    wfState.value = data;
    outdated.value = false;
    error.value = '';
    if (!alertPanelOpen.value) {
      alertEnabled.value = data.alertConfig.enabled;
      alertChatId.value = data.alertConfig.chatId;
    }
  } catch (err) {
    if (err instanceof PcWorkflowOutdatedError) {
      outdated.value = true;
      error.value = err.message;
    } else if (!silent || !wfState.value) {
      error.value = (err as Error).message || 'Không tải được danh sách kịch bản.';
    }
  } finally {
    inFlight = false;
    if (!silent) loading.value = false;
  }
}

onMounted(() => {
  void refresh(false);
  pollTimer = window.setInterval(() => {
    if (!document.hidden && !outdated.value) void refresh(true);
  }, 3_000);
});

onBeforeUnmount(() => {
  window.clearInterval(pollTimer);
});

const workflows = computed(() => wfState.value?.workflows || []);
const hits = computed(() => wfState.value?.hits || []);
const activeRuns = computed(() => wfState.value?.activeRuns || []);

const filteredHits = computed(() => {
  const q = hitSearch.value.trim().toLowerCase();
  if (!q) return hits.value;
  return hits.value.filter((h) =>
    `${h.author} ${h.groupName} ${h.text} ${h.matchedKeywords.join(' ')} ${h.profileName} ${h.workflowName}`
      .toLowerCase()
      .includes(q)
  );
});

function countAllSteps(list: PcWorkflowStep[]): number {
  let n = 0;
  for (const s of list) {
    n += 1;
    if (s.steps?.length) n += countAllSteps(s.steps);
  }
  return n;
}

function openCreate(): void {
  editingWorkflow.value = null;
  editorOpen.value = true;
}

function openEdit(wf: PcWorkflowDefinition): void {
  editingWorkflow.value = wf;
  editorOpen.value = true;
}

async function cloneWf(wf: PcWorkflowDefinition): Promise<void> {
  try {
    await pcWorkflowApi.clone(browserStore.conn, wf.id);
    toast.success(`Đã nhân bản kịch bản "${wf.name}"`);
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function exportWfJson(wf: PcWorkflowDefinition): void {
  const slug = wf.name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'kich-ban';
  downloadText(
    `workflow_${slug}.json`,
    JSON.stringify(
      {
        name: wf.name,
        target: wf.target,
        description: wf.description,
        variables: wf.variables,
        steps: wf.steps,
      },
      null,
      2
    )
  );
  toast.success(`Đã tải tệp workflow_${slug}.json`);
}

async function onImportJsonFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const raw = (await file.text()).replace(/^\uFEFF/, '').trim();
    const parsed = JSON.parse(raw) as Partial<PcWorkflowDefinition>;
    if (!parsed.name || !Array.isArray(parsed.steps)) {
      throw new Error('Tệp JSON không đúng định dạng kịch bản SUPER SONAI');
    }
    await pcWorkflowApi.create(browserStore.conn, {
      name: parsed.name,
      target: parsed.target === 'android' ? 'android' : 'browser',
      description: parsed.description || '',
      variables: parsed.variables || {},
      steps: parsed.steps,
    });
    toast.success(`Đã nhập kịch bản "${parsed.name}"`);
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message || 'Không đọc được tệp JSON kịch bản');
  }
}

async function removeWf(wf: PcWorkflowDefinition): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xóa kịch bản "${wf.name}"?`,
    message: 'Anh có thể khôi phục lại các kịch bản mẫu bất cứ lúc nào.',
    confirmText: 'Xóa',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await pcWorkflowApi.remove(browserStore.conn, wf.id);
    toast.success(`Đã xóa kịch bản "${wf.name}"`);
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function restorePresets(): Promise<void> {
  try {
    await pcWorkflowApi.restorePresets(browserStore.conn);
    toast.success('Đã khôi phục đầy đủ các kịch bản mẫu');
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function openRunPicker(wf: PcWorkflowDefinition): Promise<void> {
  runTargetWf.value = wf;
  pickedTargets.value = [];
  if (wf.target === 'android') {
    try {
      const st = await pcEmulatorApi.getState(browserStore.conn);
      androidList.value = st.instances;
    } catch {
      androidList.value = [];
    }
  } else {
    // Mặc định chọn sẵn các hồ sơ sẵn sàng
    pickedTargets.value = browserStore.profiles
      .filter((p) => p.enabled && p.status === 'ready')
      .map((p) => p.id);
  }
}

function togglePickedTarget(id: string | number): void {
  const set = new Set(pickedTargets.value);
  if (!set.delete(id)) set.add(id);
  pickedTargets.value = [...set];
}

async function executeRun(): Promise<void> {
  if (!runTargetWf.value || !pickedTargets.value.length || runBusy.value) return;
  runBusy.value = true;
  try {
    const res = await pcWorkflowApi.run(browserStore.conn, runTargetWf.value.id, pickedTargets.value);
    if (res.started > 0) {
      toast.success(
        `Đã khởi chạy "${runTargetWf.value.name}" trên ${res.started} đối tượng${res.skipped.length ? ` (bỏ qua: ${res.skipped.join(', ')})` : ''}`
      );
      runTargetWf.value = null;
    } else {
      toast.error(res.skipped.length ? `Không chạy được: ${res.skipped.join(', ')}` : 'Không có đối tượng sẵn sàng');
    }
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    runBusy.value = false;
  }
}

async function stopRun(runId?: string): Promise<void> {
  try {
    await pcWorkflowApi.stopRuns(browserStore.conn, runId);
    toast.info('Đã gửi lệnh dừng kịch bản');
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function saveAlert(): Promise<void> {
  alertSaving.value = true;
  try {
    await pcWorkflowApi.saveAlertConfig(browserStore.conn, {
      enabled: alertEnabled.value,
      ...(alertBotToken.value.trim() ? { botToken: alertBotToken.value.trim() } : {}),
      chatId: alertChatId.value.trim(),
    });
    alertBotToken.value = '';
    toast.success('Đã lưu cấu hình báo Telegram');
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    alertSaving.value = false;
  }
}

async function sendTestAlert(): Promise<void> {
  alertTesting.value = true;
  try {
    await pcWorkflowApi.testAlert(browserStore.conn, {
      ...(alertBotToken.value.trim() ? { botToken: alertBotToken.value.trim() } : {}),
      ...(alertChatId.value.trim() ? { chatId: alertChatId.value.trim() } : {}),
    });
    toast.success('Đã gửi tin nhắn thử tới Telegram thành công!');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    alertTesting.value = false;
  }
}

function exportHitsCsv(): void {
  if (!filteredHits.value.length) return;
  downloadCsv(
    `bai-khop-tu-khoa_${new Date().toISOString().slice(0, 10)}.csv`,
    ['STT', 'Thời gian', 'Từ khóa khớp', 'Người đăng', 'Nhóm / Nguồn', 'Nội dung', 'Link bài viết', 'Hồ sơ thấy', 'Kịch bản'],
    filteredHits.value.map((h, i) => [
      String(i + 1),
      formatDateTimeVN(h.foundAt),
      h.matchedKeywords.join(', '),
      h.author,
      h.groupName,
      h.text,
      h.postUrl || h.sourceUrl,
      h.profileName,
      h.workflowName,
    ])
  );
  toast.success(`Đã xuất ${filteredHits.value.length} bài khớp ra tệp CSV`);
}

async function deleteHit(id: string): Promise<void> {
  try {
    await pcWorkflowApi.deleteHit(browserStore.conn, id);
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function clearAllHits(): Promise<void> {
  const res = await confirmModal.askWithChoice({
    title: 'Xóa danh sách bài khớp?',
    message: 'Chọn cách dọn dẹp danh sách các bài viết đã bắt được:',
    confirmText: 'Xóa danh sách',
    variant: 'danger',
    choices: [
      { value: 'keep', label: 'Chỉ xóa hiển thị (giữ lịch sử chống trùng để không báo lại bài cũ)' },
      { value: 'reset', label: 'Xóa sạch cả lịch sử chống trùng (quét lại sẽ báo lại từ đầu)' },
    ],
    defaultChoice: 'keep',
  });
  if (!res.confirmed) return;
  try {
    await pcWorkflowApi.clearHits(browserStore.conn, res.choice === 'reset');
    toast.success('Đã dọn sạch danh sách bài khớp');
    await refresh(true);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function fmtDur(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}p ${String(s).padStart(2, '0')}s` : `${s}s`;
}
</script>

<template>
  <div class="space-y-3.5">
    <!-- Thanh chọn 3 mục con trong tab Kịch bản -->
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="chip"
        :class="subTab === 'builder' && 'is-on'"
        @click="subTab = 'builder'"
      >
        <Sparkles class="h-3.5 w-3.5" />
        Bộ tạo kịch bản ({{ workflows.length }})
      </button>
      <button
        type="button"
        class="chip"
        :class="subTab === 'hits' && 'is-on'"
        @click="subTab = 'hits'"
      >
        <Bell class="h-3.5 w-3.5" />
        Bài khớp từ khóa
        <span
          v-if="hits.length"
          class="ml-1 rounded-full bg-emerald-500/25 px-1.5 py-0.2 text-[11px] font-bold text-emerald-200"
        >
          {{ hits.length }}
        </span>
      </button>
      <button
        type="button"
        class="chip"
        :class="subTab === 'default' && 'is-on'"
        @click="subTab = 'default'"
      >
        <Bot class="h-3.5 w-3.5" />
        Cài đặt lướt nhanh mặc định
      </button>
    </div>

    <!-- Cảnh báo cần restart Trạm PC -->
    <div
      v-if="outdated && subTab !== 'default'"
      class="pcard space-y-2 border border-amber-500/30 bg-amber-500/8"
    >
      <div class="flex items-start gap-2.5">
        <AlertTriangle class="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
        <div class="space-y-1 text-sm">
          <h3 class="font-bold text-white">Cần khởi động lại Trạm PC để dùng Bộ tạo kịch bản & Bắt từ khóa</h3>
          <p class="text-xs text-slate-300">{{ error }}</p>
          <button type="button" class="pbtn mt-2 text-xs" @click="refresh(false)">
            <RefreshCw class="h-3.5 w-3.5" />
            Kiểm tra lại
          </button>
        </div>
      </div>
    </div>

    <!-- ==================== MỤC CON 1: BỘ TẠO KỊCH BẢN ==================== -->
    <template v-else-if="subTab === 'builder'">
      <!-- Các kịch bản đang chạy trực tiếp -->
      <div v-if="activeRuns.length" class="pcard space-y-2.5 border border-sky-500/35 bg-sky-500/6">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="flex items-center gap-2 text-sm font-bold text-sky-200">
            <Loader2 class="h-4 w-4 animate-spin" />
            Đang chạy {{ activeRuns.length }} kịch bản tự động
          </h3>
          <button type="button" class="pbtn is-bad !py-1 text-xs" @click="stopRun()">
            <Square class="h-3.5 w-3.5" />
            Dừng tất cả
          </button>
        </div>
        <div class="space-y-2">
          <div
            v-for="r in activeRuns"
            :key="r.runId"
            class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#0e1621] px-3 py-2 text-xs"
          >
            <div class="min-w-0 flex-1">
              <p class="font-semibold text-white">
                {{ r.workflowName }}
                <span class="font-normal text-[#93a3b4]">· {{ r.targetName }}</span>
              </p>
              <p class="text-sky-300">
                {{ r.currentStep }} · {{ fmtDur(r.elapsedSec) }} · {{ r.stepsDone }} bước
                <strong v-if="r.hitsFound" class="ml-1 text-emerald-300">
                  · 🎯 {{ r.hitsFound }} bài khớp
                </strong>
              </p>
            </div>
            <button
              type="button"
              class="pbtn !py-1 text-xs"
              :disabled="r.status === 'stopping'"
              @click="stopRun(r.runId)"
            >
              <Square class="h-3 w-3" />
              {{ r.status === 'stopping' ? 'Đang dừng...' : 'Dừng' }}
            </button>
          </div>
        </div>
      </div>

      <!-- Thanh công cụ -->
      <div class="pcard flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-[15px] font-bold text-white">Tự tạo kịch bản Automation (Web & Android)</h2>
          <p class="mt-0.5 text-xs text-[#93a3b4]">
            Tự ghép bước lướt, bắt từ khóa bài viết, bấm nút, gõ chữ, vòng lặp có xác suất ngẫu nhiên — không cần viết code.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <label class="pbtn cursor-pointer text-xs">
            <Upload class="h-3.5 w-3.5" />
            Nhập JSON
            <input type="file" accept=".json" class="hidden" @change="onImportJsonFile" />
          </label>
          <button type="button" class="pbtn text-xs" @click="restorePresets">
            <RotateCcw class="h-3.5 w-3.5" />
            Khôi phục mẫu
          </button>
          <button type="button" class="pbtn is-main text-xs" @click="openCreate">
            <Plus class="h-4 w-4" />
            Tạo kịch bản mới
          </button>
        </div>
      </div>

      <div v-if="loading && !workflows.length" class="pcard py-10 text-center text-xs text-[#93a3b4]">
        <Loader2 class="mx-auto mb-2 h-5 w-5 animate-spin text-(--chat-accent)" />
        Đang tải danh sách kịch bản...
      </div>

      <!-- Danh sách kịch bản -->
      <div v-else class="grid grid-cols-1 gap-3">
        <article v-for="wf in workflows" :key="wf.id" class="pcard space-y-2.5">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-[15px] font-bold text-white">{{ wf.name }}</h3>
                <span
                  class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold"
                  :class="
                    wf.target === 'android'
                      ? 'bg-emerald-500/15 text-emerald-200'
                      : 'bg-sky-500/15 text-sky-200'
                  "
                >
                  <Smartphone v-if="wf.target === 'android'" class="h-3 w-3" />
                  <Monitor v-else class="h-3 w-3" />
                  {{ wf.target === 'android' ? 'Giả lập Android' : 'Trình duyệt ảo' }}
                </span>
                <span
                  v-if="wf.builtIn"
                  class="rounded-md bg-white/8 px-2 py-0.5 text-[11px] text-[#93a3b4]"
                >
                  Mẫu sẵn
                </span>
                <span class="text-xs text-[#93a3b4]">{{ countAllSteps(wf.steps) }} bước</span>
              </div>
              <p v-if="wf.description" class="text-xs text-[#b7c4d1]">{{ wf.description }}</p>
              <div
                v-if="Object.keys(wf.variables || {}).length"
                class="flex flex-wrap gap-1.5 pt-0.5 text-[11px]"
              >
                <span
                  v-for="(val, key) in wf.variables"
                  :key="key"
                  class="max-w-full truncate rounded-md bg-[#0e1621] px-2 py-0.5 text-slate-300"
                >
                  <code class="text-sky-300">{{ key }}</code>: {{ val }}
                </span>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2 border-t border-white/6 pt-2.5">
            <button type="button" class="pbtn is-main text-xs" @click="openRunPicker(wf)">
              <Play class="h-3.5 w-3.5" />
              Chạy kịch bản...
            </button>
            <button type="button" class="pbtn text-xs" @click="openEdit(wf)">
              <Pencil class="h-3.5 w-3.5" />
              Sửa bước & Từ khóa
            </button>
            <button type="button" class="pbtn text-xs" @click="cloneWf(wf)">
              <Copy class="h-3.5 w-3.5" />
              Nhân bản
            </button>
            <button type="button" class="pbtn text-xs" @click="exportWfJson(wf)">
              <Download class="h-3.5 w-3.5" />
              Xuất JSON
            </button>
            <button
              type="button"
              class="icon-btn ml-auto text-[#ffb4a8]"
              title="Xóa kịch bản"
              @click="removeWf(wf)"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          </div>
        </article>
      </div>
    </template>

    <!-- ==================== MỤC CON 2: BÀI KHỚP TỪ KHÓA & BÁO TELEGRAM ==================== -->
    <template v-else-if="subTab === 'hits'">
      <!-- Cấu hình báo Telegram Bot -->
      <div class="pcard space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="flex items-center gap-2 text-[14.5px] font-bold text-white">
              <Bell class="h-4 w-4 text-sky-300" />
              Thông báo bài khớp về Telegram Bot
              <span
                class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                :class="
                  wfState?.alertConfig.enabled && wfState.alertConfig.hasToken
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-500/20 text-slate-300'
                "
              >
                {{ wfState?.alertConfig.enabled && wfState.alertConfig.hasToken ? 'Đang bật' : 'Chưa bật' }}
              </span>
            </h3>
            <p class="mt-0.5 text-xs text-[#93a3b4]">
              Bắt được bài viết khớp từ khóa là Trạm PC bắn thẳng về Telegram trên điện thoại anh kèm tên người đăng, trích đoạn và link bài.
            </p>
          </div>
          <button type="button" class="pbtn text-xs" @click="alertPanelOpen = !alertPanelOpen">
            {{ alertPanelOpen ? 'Thu gọn' : 'Cấu hình Telegram' }}
          </button>
        </div>

        <div v-if="alertPanelOpen" class="space-y-3 border-t border-white/6 pt-3">
          <div class="flex items-center justify-between rounded-xl bg-[#0e1621] p-3">
            <span class="text-xs font-semibold text-white">Bật bắn tin nhắn Telegram tự động khi bắt được bài</span>
            <SwitchToggle v-model="alertEnabled" label="Bật báo Telegram" />
          </div>
          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label class="block text-xs text-[#93a3b4]">
                Bot Token
                <span v-if="wfState?.alertConfig.hasToken" class="text-emerald-300">
                  (đã lưu: {{ wfState.alertConfig.tokenPreview }})
                </span>
              </label>
              <input
                v-model="alertBotToken"
                type="password"
                class="field mt-1 font-mono text-xs"
                :placeholder="wfState?.alertConfig.hasToken ? 'Để trống = giữ token cũ' : '123456789:AAH...'"
              />
            </div>
            <div>
              <label class="block text-xs text-[#93a3b4]">Chat ID (cá nhân hoặc nhóm nhận tin)</label>
              <input
                v-model="alertChatId"
                type="text"
                class="field mt-1 font-mono text-xs"
                placeholder="VD: 123456789 hoặc -100..."
              />
            </div>
          </div>
          <div class="flex flex-wrap justify-end gap-2">
            <button type="button" class="pbtn text-xs" :disabled="alertTesting" @click="sendTestAlert">
              <Loader2 v-if="alertTesting" class="h-3.5 w-3.5 animate-spin" />
              <Send v-else class="h-3.5 w-3.5" />
              Gửi thử Telegram
            </button>
            <button type="button" class="pbtn is-main text-xs" :disabled="alertSaving" @click="saveAlert">
              <Loader2 v-if="alertSaving" class="h-3.5 w-3.5 animate-spin" />
              <Check v-else class="h-3.5 w-3.5" />
              Lưu cấu hình
            </button>
          </div>
        </div>
      </div>

      <!-- Thanh lọc & Xuất CSV -->
      <div class="pcard flex flex-wrap items-center gap-2">
        <div class="relative min-w-48 flex-1">
          <Search class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7f8fa0]" />
          <input
            v-model="hitSearch"
            type="search"
            class="field !pl-9 !py-1.5 text-sm"
            placeholder="Tìm trong các bài viết đã bắt được..."
          />
        </div>
        <button
          type="button"
          class="pbtn text-xs"
          :disabled="!filteredHits.length"
          @click="exportHitsCsv"
        >
          <Download class="h-3.5 w-3.5" />
          Xuất Excel ({{ filteredHits.length }})
        </button>
        <button
          v-if="hits.length"
          type="button"
          class="pbtn text-xs text-[#ffb4a8]"
          @click="clearAllHits"
        >
          <Trash2 class="h-3.5 w-3.5" />
          Xóa danh sách
        </button>
      </div>

      <!-- Danh sách Bài khớp -->
      <div v-if="!filteredHits.length" class="pcard py-10 text-center text-xs text-[#93a3b4]">
        <Bell class="mx-auto mb-2 h-8 w-8 opacity-40" />
        <p class="text-sm font-semibold text-white">Chưa có bài viết khớp từ khóa nào</p>
        <p class="mt-1">
          Chạy kịch bản <strong>Bắt từ khóa bài viết</strong> ở tab bên cạnh, mọi bài viết khớp sẽ hiện ngay tại đây và tự chống trùng giữa các nick.
        </p>
      </div>

      <div v-else class="space-y-2.5">
        <article v-for="h in filteredHits" :key="h.id" class="pcard space-y-2">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="space-y-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <strong class="text-sm text-white">{{ h.author }}</strong>
                <span v-if="h.groupName" class="text-xs text-sky-300">· {{ h.groupName }}</span>
                <span class="text-xs text-[#93a3b4]">· {{ formatRelativeTime(h.foundAt) }}</span>
                <span
                  v-if="h.telegramSent"
                  class="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300"
                >
                  Đã báo Telegram
                </span>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span
                  v-for="kw in h.matchedKeywords"
                  :key="kw"
                  class="rounded-md bg-emerald-500/18 px-2 py-0.5 text-[11px] font-semibold text-emerald-200"
                >
                  {{ kw }}
                </span>
                <span class="text-[11px] text-[#93a3b4]">
                  Hồ sơ thấy: {{ h.profileName }} · {{ h.workflowName }}
                </span>
              </div>
            </div>

            <div class="flex items-center gap-1.5">
              <a
                v-if="h.postUrl || h.sourceUrl"
                :href="h.postUrl || h.sourceUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="pbtn is-main !py-1 text-xs"
              >
                <ExternalLink class="h-3.5 w-3.5" />
                Mở bài viết
              </a>
              <button
                type="button"
                class="icon-btn text-[#ffb4a8]"
                title="Xóa mục này"
                @click="deleteHit(h.id)"
              >
                <Trash2 class="h-4 w-4" />
              </button>
            </div>
          </div>

          <p class="whitespace-pre-line rounded-xl bg-[#0e1621] p-3 text-[13px] leading-relaxed text-slate-200">
            {{ h.text.length > 600 ? `${h.text.slice(0, 600)}…` : h.text }}
          </p>
        </article>
      </div>
    </template>

    <!-- ==================== MỤC CON 3: CÀI ĐẶT LƯỚT NHANH MẶC ĐỊNH ==================== -->
    <template v-else>
      <slot name="default-settings" />
    </template>

    <!-- Hộp thoại trình ghép khối kịch bản -->
    <PcWorkflowEditorDialog
      v-if="editorOpen"
      :workflow="editingWorkflow"
      @close="editorOpen = false"
      @saved="refresh(true)"
    />

    <!-- Hộp thoại chọn hồ sơ / máy ảo để chạy kịch bản -->
    <PageDialog
      v-if="runTargetWf"
      :title="`Chạy kịch bản: ${runTargetWf.name}`"
      :sub="
        runTargetWf.target === 'android'
          ? 'Chọn một hoặc nhiều máy ảo Android để chạy kịch bản này'
          : 'Chọn một hoặc nhiều hồ sơ Trình duyệt ảo để chạy kịch bản này'
      "
      @close="!runBusy && (runTargetWf = null)"
    >
      <div class="space-y-3">
        <template v-if="runTargetWf.target === 'browser'">
          <div v-if="!browserStore.profiles.length" class="py-6 text-center text-xs text-[#93a3b4]">
            Chưa có hồ sơ Trình duyệt ảo nào. Hãy tạo hoặc lấy từ nick FB trước.
          </div>
          <div v-else class="max-h-72 space-y-1.5 overflow-y-auto pr-1">
            <button
              v-for="p in browserStore.profiles"
              :key="p.id"
              type="button"
              class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition"
              :class="
                pickedTargets.includes(p.id)
                  ? 'border-(--chat-accent) bg-(--chat-accent)/15'
                  : 'border-white/8 bg-[#0e1621] hover:border-white/20'
              "
              :disabled="p.status === 'checkpoint'"
              @click="togglePickedTarget(p.id)"
            >
              <span
                class="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border"
                :class="
                  pickedTargets.includes(p.id)
                    ? 'border-(--chat-main) bg-(--chat-main) text-white'
                    : 'border-slate-500 text-transparent'
                "
              >
                <Check class="h-3 w-3" />
              </span>
              <span class="min-w-0 flex-1">
                <strong class="block truncate text-xs text-white">{{ p.name }}</strong>
                <span class="block truncate text-[11px] text-[#93a3b4]">
                  {{ p.fbName || p.fbUid || p.group }} · {{ p.proxyEnabled ? p.proxySummary : 'Mạng PC' }}
                </span>
              </span>
            </button>
          </div>
        </template>

        <template v-else>
          <div v-if="!androidList.length" class="py-6 text-center text-xs text-[#93a3b4]">
            Chưa tìm thấy máy ảo Android (LDPlayer) nào.
          </div>
          <div v-else class="max-h-72 space-y-1.5 overflow-y-auto pr-1">
            <button
              v-for="vm in androidList"
              :key="vm.index"
              type="button"
              class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition"
              :class="
                pickedTargets.includes(vm.index)
                  ? 'border-(--chat-accent) bg-(--chat-accent)/15'
                  : 'border-white/8 bg-[#0e1621] hover:border-white/20'
              "
              @click="togglePickedTarget(vm.index)"
            >
              <span
                class="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border"
                :class="
                  pickedTargets.includes(vm.index)
                    ? 'border-(--chat-main) bg-(--chat-main) text-white'
                    : 'border-slate-500 text-transparent'
                "
              >
                <Check class="h-3 w-3" />
              </span>
              <span class="min-w-0 flex-1">
                <strong class="block truncate text-xs text-white">{{ vm.name }} (#{{ vm.index }})</strong>
                <span class="block truncate text-[11px] text-[#93a3b4]">
                  {{ vm.device.manufacturer }} {{ vm.device.model }} · {{ vm.proxyEnabled ? vm.proxySummary : 'Mạng PC' }}
                </span>
              </span>
            </button>
          </div>
        </template>
      </div>

      <template #foot>
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs text-[#93a3b4]">Đã chọn {{ pickedTargets.length }}</span>
          <div class="flex gap-2">
            <button type="button" class="pbtn" :disabled="runBusy" @click="runTargetWf = null">Hủy</button>
            <button
              type="button"
              class="pbtn is-main"
              :disabled="runBusy || !pickedTargets.length"
              @click="executeRun"
            >
              <Loader2 v-if="runBusy" class="h-4 w-4 animate-spin" />
              <Play v-else class="h-4 w-4" />
              Chạy ngay
            </button>
          </div>
        </div>
      </template>
    </PageDialog>
  </div>
</template>
