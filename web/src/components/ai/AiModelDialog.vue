<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ClipboardPaste, Loader2, X } from 'lucide-vue-next';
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
      !found.apiKey && !savedKey.value && 'khóa API',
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
  url.trim().replace(/\/+$/, '').replace(/\/(responses|chat\/completions)$/, '');
const savedKey = computed(() => {
  const url = trimUrl(baseUrl.value);
  return own?.baseUrl === url ? own : props.providers.find((p) => p.baseUrl === url);
});

const problem = computed(() => {
  if (!model.value.trim()) return 'Chưa có tên model';
  if (!baseUrl.value.trim()) return 'Chưa có địa chỉ API';
  if (!apiKey.value.trim() && !savedKey.value) return 'Chưa có khóa API';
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
      ...(props.model && Number(used.value) === props.model.used ? {} : { used: Number(used.value) }),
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

const onKey = (e: KeyboardEvent): void => {
  if (e.key === 'Escape' && !saving.value) emit('close');
};
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

const label = 'block text-xs font-semibold text-slate-200';
const field =
  'mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm';
const pillOf = (on: boolean): string =>
  `cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${on ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'}`;
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/65 sm:items-center sm:p-4"
      @click.self="!saving && emit('close')"
    >
      <form
        role="dialog"
        aria-modal="true"
        :aria-label="props.model ? 'Sửa model' : 'Thêm model'"
        class="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl border border-slate-700 bg-slate-900 text-sm text-slate-200 sm:rounded-3xl"
        @submit.prevent="save()"
      >
        <header class="flex items-center gap-2 px-4 pt-4 pb-3">
          <h2 class="flex-1 font-bold text-white">{{ props.model ? 'Sửa model' : 'Thêm model' }}</h2>
          <button
            type="button"
            aria-label="Đóng"
            :disabled="saving"
            class="cursor-pointer rounded-full p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </header>

        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4">
          <div>
            <label :class="[label, 'flex items-center gap-1.5']" for="model-curl">
              <ClipboardPaste class="h-3.5 w-3.5 text-sky-400" /> Dán lệnh curl để tự điền
            </label>
            <textarea
              id="model-curl"
              v-model="curl"
              rows="3"
              spellcheck="false"
              autocapitalize="off"
              autocomplete="off"
              placeholder="curl https://... (không có thì điền tay bên dưới)"
              :class="[field, 'resize-none font-mono text-xs lg:text-xs']"
              @input="read"
            />
            <p v-if="curlNote" role="status" class="mt-1 text-xs text-emerald-300">{{ curlNote }}</p>
            <p v-if="curlError" role="alert" class="mt-1 text-xs text-amber-200">{{ curlError }}</p>
          </div>

          <div>
            <label :class="label" for="model-name">Tên model</label>
            <input
              id="model-name"
              v-model="model"
              type="text"
              maxlength="160"
              spellcheck="false"
              autocapitalize="off"
              autocomplete="off"
              placeholder="Chép đúng tên trên trang của nhà cung cấp"
              :class="field"
            />
          </div>
          <div>
            <label :class="label" for="model-url">Địa chỉ API</label>
            <input
              id="model-url"
              v-model="baseUrl"
              type="url"
              spellcheck="false"
              autocapitalize="off"
              :class="field"
            />
          </div>
          <div>
            <label :class="label" for="model-key">Khóa API</label>
            <input
              id="model-key"
              v-model="apiKey"
              type="password"
              autocomplete="new-password"
              :placeholder="
                savedKey ? `Bỏ trống = dùng khóa ...${savedKey.keyTail} đã lưu` : 'Dán khóa của bên này'
              "
              :class="field"
            />
          </div>

          <div>
            <p :class="label">Số token được dùng</p>
            <div role="group" aria-label="Số token được dùng" class="mt-1.5 flex gap-0.5">
              <button type="button" :aria-pressed="limited" :class="pillOf(limited)" @click="limited = true">
                Có giới hạn
              </button>
              <button type="button" :aria-pressed="!limited" :class="pillOf(!limited)" @click="limited = false">
                Không giới hạn
              </button>
            </div>
            <div v-if="limited" class="mt-1 grid grid-cols-2 gap-3">
              <label class="text-xs text-slate-400">
                Được free
                <input v-model.number="quota" type="number" min="1" inputmode="numeric" :class="field" />
              </label>
              <label class="text-xs text-slate-400">
                Đã dùng rồi
                <input v-model.number="used" type="number" min="0" inputmode="numeric" :class="field" />
              </label>
            </div>
            <p class="mt-1.5 text-xs text-slate-400">
              {{
                limited
                  ? 'Dùng tới 95% là app tự chuyển sang model kế.'
                  : 'App không tự dừng model này, có thể bị tính tiền.'
              }}
            </p>
          </div>
        </div>

        <footer
          class="space-y-3 border-t border-slate-800 p-4"
          style="padding-bottom: max(1rem, env(safe-area-inset-bottom))"
        >
          <p v-if="error" role="alert" class="rounded-xl bg-rose-500/10 p-3 text-xs break-words text-rose-200">
            {{ error }}
          </p>
          <div class="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              :disabled="Boolean(problem) || saving"
              class="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 font-semibold text-white transition hover:bg-blue-500 disabled:cursor-default disabled:opacity-50"
            >
              <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
              {{ saving ? 'Đang gọi thử...' : 'Thử rồi lưu' }}
            </button>
            <button
              v-if="error && !problem"
              type="button"
              :disabled="saving"
              class="cursor-pointer rounded-xl border border-slate-700 px-4 py-2.5 font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
              @click="save(true)"
            >
              Vẫn lưu
            </button>
            <p v-if="problem" class="text-xs text-slate-400">{{ problem }}</p>
          </div>
        </footer>
      </form>
    </div>
  </Teleport>
</template>
