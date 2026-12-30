<script setup lang="ts">
import { ref } from 'vue';
import { Check, Download, Loader2, Plus, Trash2 } from 'lucide-vue-next';
import PcWorkflowStepList from '@/components/browser/PcWorkflowStepList.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { downloadText } from '@/utils/csv';
import {
  createBlankStep,
  pcWorkflowApi,
  type PcWorkflowDefinition,
  type PcWorkflowStep,
  type PcWorkflowTarget,
} from '@/utils/pcWorkflowApi';

const props = defineProps<{
  workflow?: PcWorkflowDefinition | null;
}>();

const emit = defineEmits<{
  close: [];
  saved: [];
}>();

const browserStore = usePcBrowserStore();
const toast = useToastStore();

const isEdit = Boolean(props.workflow);
const name = ref(props.workflow?.name || 'Kịch bản tự tạo mới');
const target = ref<PcWorkflowTarget>(props.workflow?.target || 'browser');
const description = ref(props.workflow?.description || '');

interface VarRow {
  key: string;
  value: string;
}
const varRows = ref<VarRow[]>(
  props.workflow
    ? Object.entries(props.workflow.variables || {}).map(([key, value]) => ({ key, value }))
    : [{ key: 'keywords', value: 'cần tìm, cần mua, báo giá' }]
);

const steps = ref<PcWorkflowStep[]>(
  props.workflow
    ? (JSON.parse(JSON.stringify(props.workflow.steps)) as PcWorkflowStep[])
    : [createBlankStep('open_url'), createBlankStep('wait'), createBlankStep('scroll')]
);

const saving = ref(false);
const error = ref('');

function addVarRow(): void {
  varRows.value.push({ key: '', value: '' });
}

function removeVarRow(i: number): void {
  varRows.value.splice(i, 1);
}

function buildVariables(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of varRows.value) {
    const k = row.key.trim().replace(/[^a-zA-Z0-9_]/g, '_');
    if (k) out[k] = row.value;
  }
  return out;
}

function exportJson(): void {
  const payload = {
    name: name.value.trim() || 'kich-ban',
    target: target.value,
    description: description.value.trim(),
    variables: buildVariables(),
    steps: steps.value,
  };
  const slug = payload.name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'kich-ban';
  downloadText(`workflow_${slug}.json`, JSON.stringify(payload, null, 2));
  toast.success('Đã tải tệp kịch bản .json');
}

async function submit(): Promise<void> {
  if (saving.value) return;
  if (!name.value.trim()) {
    error.value = 'Hãy đặt tên cho kịch bản.';
    return;
  }
  if (!steps.value.length) {
    error.value = 'Kịch bản cần có ít nhất 1 bước hành động.';
    return;
  }

  saving.value = true;
  error.value = '';
  try {
    const payload = {
      name: name.value.trim(),
      target: target.value,
      description: description.value.trim(),
      variables: buildVariables(),
      steps: steps.value,
    };
    if (isEdit && props.workflow) {
      await pcWorkflowApi.update(browserStore.conn, props.workflow.id, payload);
      toast.success(`Đã lưu kịch bản "${payload.name}"`);
    } else {
      await pcWorkflowApi.create(browserStore.conn, payload);
      toast.success(`Đã tạo kịch bản "${payload.name}"`);
    }
    emit('saved');
    emit('close');
  } catch (err) {
    error.value = (err as Error).message || 'Không lưu được kịch bản.';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <PageDialog
    :title="isEdit ? `Chỉnh sửa: ${workflow?.name}` : 'Tạo kịch bản tự động mới'"
    sub="Ghép các khối hành động theo thứ tự — dùng biến dạng {{ten_bien}} để sửa nhanh từ khóa hoặc danh sách link"
    wide
    @close="!saving && emit('close')"
  >
    <form class="space-y-4" @submit.prevent="submit">
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label class="block text-xs font-semibold text-[#93a3b4]">Tên kịch bản</label>
          <input v-model="name" type="text" class="field mt-1 text-sm" placeholder="VD: Săn khách nhóm BĐS" />
        </div>
        <div>
          <label class="block text-xs font-semibold text-[#93a3b4]">Chạy trên môi trường</label>
          <select v-model="target" class="field mt-1 text-sm" :disabled="isEdit">
            <option value="browser">Trình duyệt ảo (Camoufox Web)</option>
            <option value="android">Giả lập Android (LDPlayer / ADB)</option>
          </select>
        </div>
      </div>

      <div>
        <label class="block text-xs font-semibold text-[#93a3b4]">Mô tả ngắn</label>
        <input
          v-model="description"
          type="text"
          class="field mt-1 text-xs"
          placeholder="Ghi chú mục đích kịch bản..."
        />
      </div>

      <!-- Biến dùng nhanh -->
      <section class="space-y-2 rounded-xl bg-[#0e1621] p-3">
        <div class="flex items-center justify-between gap-2">
          <div>
            <p class="text-xs font-bold text-white">Biến dữ liệu nhanh (Variables)</p>
            <p class="text-[11px] text-[#93a3b4]">
              Đặt từ khóa hoặc link nhóm ở đây rồi gọi lại trong các bước bằng cú pháp
              <code>&#123;&#123;ten_bien&#125;&#125;</code>.
            </p>
          </div>
          <button type="button" class="chip" @click="addVarRow">
            <Plus class="h-3.5 w-3.5" />
            Thêm biến
          </button>
        </div>

        <div v-if="varRows.length" class="space-y-2">
          <div
            v-for="(row, i) in varRows"
            :key="i"
            class="grid grid-cols-1 gap-2 sm:grid-cols-[150px_1fr_auto]"
          >
            <input
              v-model="row.key"
              type="text"
              class="field !py-1.5 font-mono text-xs"
              placeholder="vd: keywords"
            />
            <textarea
              v-model="row.value"
              rows="2"
              class="field !py-1.5 text-xs"
              placeholder="Giá trị (nhiều từ khóa hoặc nhiều dòng link...)"
            />
            <button
              type="button"
              class="icon-btn self-start text-[#ffb4a8]"
              title="Xóa biến"
              @click="removeVarRow(i)"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      <!-- Danh sách khối hành động -->
      <section class="space-y-2">
        <p class="text-xs font-bold tracking-wide text-[#93a3b4] uppercase">
          Các bước thực hiện ({{ steps.length }})
        </p>
        <PcWorkflowStepList v-model:steps="steps" :target="target" />
      </section>

      <p v-if="error" role="alert" class="rounded-xl bg-rose-500/12 p-3 text-xs text-rose-200">
        {{ error }}
      </p>

      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-white/8 pt-3">
        <button type="button" class="pbtn text-xs" @click="exportJson">
          <Download class="h-3.5 w-3.5" />
          Xuất tệp .json
        </button>
        <div class="flex items-center gap-2">
          <button type="button" class="pbtn" :disabled="saving" @click="emit('close')">Hủy</button>
          <button type="submit" class="pbtn is-main" :disabled="saving">
            <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
            <Check v-else class="h-4 w-4" />
            {{ saving ? 'Đang lưu...' : 'Lưu kịch bản' }}
          </button>
        </div>
      </div>
    </form>
  </PageDialog>
</template>
