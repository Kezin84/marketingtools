<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2 } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useToastStore } from '@/stores/toast';
import { aiApi, type AiModel, type AiModelsView, type AiProvider } from '@/utils/aiApi';
import { readCurl } from '@/utils/readCurl';

/** Thêm hoặc sửa một model. Dán lệnh mẫu thì tự điền các ô. */
const props = defineProps<{ model?: AiModel; providers: AiProvider[] }>();
const emit = defineEmits<{ close: []; saved: [view: AiModelsView] }>();

const BYTEPLUS_URL = 'https://ark.ap-southeast.bytepluses.com/api/v3';
const FREE_TOKENS = 500_000;

const toast = useToastStore();
const own = props.providers.find((p) => p.id === props.model?.provider);
const baseUrl = ref(own?.baseUrl || props.providers[0]?.baseUrl || BYTEPLUS_URL);
const apiKey = ref('');
const model = ref(props.model?.model || '');
const limited = ref(props.model ? props.model.quota > 0 : true);
const quota = ref<number | ''>(props.model?.quota || FREE_TOKENS);
const used = ref<number | ''>(props.model?.used || 0);

const curl = ref('');
const curlNote = ref('');
const curlError = ref('');
function read(): void {
  curlNote.value = '';
  curlError.value = '';
  if (curl.value.trim().length < 12) return;
  try {
    const found = readCurl(curl.value);
    baseUrl.value = found.baseUrl;
    if (found.model) model.value = found.model;
    apiKey.value = found.apiKey;
    // Trong lệnh có khóa, lấy xong thì không để nó nằm trên màn hình
    curl.value = '';
    const missing = [
      !found.model && 'tên model',
      !found.apiKey && !savedKey.value && 'khoá API',
    ].filter(Boolean);
    curlNote.value = missing.length
      ? `Đã lấy xong, lệnh mẫu không có ${missing.join(' và ')} nên điền thêm bên dưới.`
      : 'Đã điền xong các ô bên dưới.';
  } catch (err) {
    curlError.value = (err as Error).message;
  }
}

/** Worker bỏ phần đuôi này, bỏ trước ở đây để nhận ra địa chỉ đã có khóa */
const trimUrl = (url: string): string =>
  url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(responses|chat\/completions)$/, '');
const savedKey = computed(() => {
  const url = trimUrl(baseUrl.value);
  return own?.baseUrl === url ? own : props.providers.find((p) => p.baseUrl === url);
});

const problem = computed(() => {
  if (!model.value.trim()) return 'Chưa có tên model';
  if (!baseUrl.value.trim()) return 'Chưa có địa chỉ API';
  if (!apiKey.value.trim() && !savedKey.value) return 'Chưa có khoá API';
  if (limited.value && !(Number(quota.value) > 0)) return 'Chưa có số token được dùng';
  if (used.value === '' || Number(used.value) < 0) return 'Số token đã dùng không đúng';
  return '';
});

const saving = ref(false);
const error = ref('');
async function save(force = false): Promise<void> {
  if (problem.value || saving.value) return;
  saving.value = true;
  error.value = '';
  try {
    const view = await aiApi.saveModel({
      ...(props.model ? { id: props.model.id } : {}),
      baseUrl: baseUrl.value.trim(),
      apiKey: apiKey.value.trim(),
      model: model.value.trim(),
      quota: limited.value ? Number(quota.value) : 0,
      // Không sửa ô này thì giữ số worker đang đếm, vì nó có thể vừa tăng
      ...(props.model && Number(used.value) === props.model.used
        ? {}
        : { used: Number(used.value) }),
      ...(force ? { force } : {}),
    });
    toast.success(props.model ? 'Đã lưu model' : 'Đã thêm model');
    emit('saved', view);
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    saving.value = false;
  }
}

function close(): void {
  if (!saving.value) emit('close');
}
const label = 'block text-[13px] text-[#93a3b4]';
</script>

<template>
  <PageDialog
    :title="props.model ? 'Sửa model' : 'Thêm model'"
    sub="Model là bộ não AI dùng để trả lời khách"
    @close="close"
  >
    <form id="ai-model-form" class="space-y-3.5" @submit.prevent="save()">
      <div>
        <label :class="label">
          Dán lệnh curl của nhà cung cấp để tự điền
          <textarea
            v-model="curl"
            rows="3"
            spellcheck="false"
            autocapitalize="off"
            autocomplete="off"
            placeholder="Không có thì điền tay bên dưới"
            class="field mt-1.5 resize-none"
            @input="read"
          />
        </label>
        <p v-if="curlNote" role="status" class="mt-1 text-[13px] text-[#7ee0a0]">{{ curlNote }}</p>
        <p v-if="curlError" role="alert" class="mt-1 text-[13px] text-[#ffc857]">{{ curlError }}</p>
      </div>
      <label :class="label">
        Tên model
        <input
          v-model="model"
          type="text"
          maxlength="160"
          spellcheck="false"
          autocapitalize="off"
          autocomplete="off"
          placeholder="Chép đúng tên trên trang của nhà cung cấp"
          class="field mt-1.5"
        />
      </label>
      <label :class="label">
        Địa chỉ API
        <input
          v-model="baseUrl"
          type="url"
          spellcheck="false"
          autocapitalize="off"
          class="field mt-1.5"
        />
      </label>
      <label :class="label">
        Khoá API
        <input
          v-model="apiKey"
          type="password"
          autocomplete="new-password"
          :placeholder="
            savedKey
              ? `Bỏ trống thì dùng khoá ...${savedKey.keyTail} đã lưu`
              : 'Dán khoá của bên này'
          "
          class="field mt-1.5"
        />
      </label>
      <div class="border-t border-black/25 pt-3.5">
        <div class="flex items-center gap-3">
          <div class="min-w-0 flex-1">
            <p class="font-semibold text-white">Giới hạn số token</p>
            <p class="text-[13px]" :class="limited ? 'text-[#93a3b4]' : 'text-[#ffc857]'">
              {{
                limited
                  ? 'Dùng tới 95% thì tự chuyển sang model kế'
                  : 'App không tự dừng model này, có thể bị tính tiền'
              }}
            </p>
          </div>
          <SwitchToggle v-model="limited" label="Giới hạn số token" />
        </div>
        <div v-if="limited" class="mt-3 grid grid-cols-2 gap-3">
          <label :class="label">
            Được miễn phí
            <input
              v-model.number="quota"
              type="number"
              min="1"
              inputmode="numeric"
              class="field mt-1.5"
            />
          </label>
          <label :class="label">
            Đã dùng rồi
            <input
              v-model.number="used"
              type="number"
              min="0"
              inputmode="numeric"
              class="field mt-1.5"
            />
          </label>
        </div>
      </div>
      <p
        v-if="error"
        role="alert"
        class="rounded-xl bg-[#a03434]/30 px-3 py-2.5 break-words text-[#ffb4a8]"
      >
        {{ error }}
      </p>
    </form>
    <template #foot>
      <div class="flex items-center gap-2">
        <p class="min-w-0 flex-1 text-[13px] text-[#93a3b4]">{{ problem }}</p>
        <button
          v-if="error && !problem"
          type="button"
          :disabled="saving"
          class="pbtn"
          @click="save(true)"
        >
          Vẫn lưu
        </button>
        <button
          type="submit"
          form="ai-model-form"
          :disabled="Boolean(problem) || saving"
          class="pbtn is-main"
        >
          <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
          {{ saving ? 'Đang gọi thử' : 'Thử rồi lưu' }}
        </button>
      </div>
    </template>
  </PageDialog>
</template>
