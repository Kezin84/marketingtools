<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-vue-next';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import AiTester from '@/components/ai/AiTester.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { AI_GROUP_LABEL, aiApi, aiGroupOf, type AiGroup, type AiScript } from '@/utils/aiApi';

/** Kịch bản dạy AI: gặp tình huống nào thì trả lời ra sao. Mỗi nền tảng một danh sách riêng. */
const props = defineProps<{ group: AiGroup; account: string }>();
const emit = defineEmits<{ exchange: [id: string] }>();

const SAMPLES = [
  {
    name: 'Khách mặc cả',
    when: 'Khách xin bớt giá, chê đắt, hỏi có giảm không',
    steps:
      'Mua 1 món: báo giá đã tốt nhất, mời khách mua 2 món để được bớt 5%.\nMua từ 2 món: đồng ý bớt 5%.\nKhách đòi bớt hơn nữa thì chuyển cho người thật.',
  },
  {
    name: 'Chốt đơn',
    when: 'Khách nói muốn mua, đặt hàng, lấy món nào đó',
    steps:
      'Bước 1: hỏi màu, size, số lượng nếu khách chưa nói.\nBước 2: xin tên, số điện thoại, địa chỉ nhận hàng.\nBước 3: nhắc lại đơn cho khách kiểm tra.\nKhách xác nhận đúng thì chuyển cho người thật.',
  },
  {
    name: 'Hỏi địa chỉ',
    when: 'Khách hỏi shop ở đâu, muốn tới xem trực tiếp',
    steps: 'Báo địa chỉ và giờ mở cửa, rồi hỏi khách định ghé lúc nào.',
  },
];

const ai = useAiReplyStore();
const confirm = useConfirmStore();
const toast = useToastStore();

const all = ref<AiScript[] | null>(null);
const loadError = ref('');
const busy = ref('');
/** Kịch bản đang sửa, id rỗng = đang thêm */
const form = ref<AiScript | null>(null);
const onlySome = ref(false);
let before = '';

const nicks = computed(() => ai.state.accounts.filter((a) => aiGroupOf(a.platform) === props.group));
const nickName = computed(() => nicks.value.find((a) => a.key === props.account)?.name || '');
const shown = computed(() =>
  (all.value || []).filter(
    (s) =>
      s.group === props.group &&
      (!props.account || s.accounts.length === 0 || s.accounts.includes(props.account))
  )
);
const scopeOf = (s: AiScript): string => {
  if (s.accounts.length === 0) return `Mọi nick ${AI_GROUP_LABEL[s.group]}`;
  const names = s.accounts.map((k) => nicks.value.find((a) => a.key === k)?.name || 'nick đã xóa');
  return `Chỉ ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` và ${names.length - 3} nick khác` : ''}`;
};

async function load(): Promise<void> {
  loadError.value = '';
  try {
    all.value = (await aiApi.scripts()).items;
  } catch (err) {
    loadError.value = (err as Error).message;
  }
}
onMounted(load);
watch(
  () => props.group,
  () => {
    form.value = null;
  }
);

const snapshot = (): string => JSON.stringify([form.value, onlySome.value]);
async function open(script: Omit<AiScript, 'id'> & { id?: string }): Promise<void> {
  if (form.value && snapshot() !== before) {
    const ok = await confirm.ask({
      title: 'Bỏ phần đang viết dở?',
      message: 'Kịch bản đang mở chưa lưu.',
      confirmText: 'Bỏ',
      variant: 'warning',
    });
    if (!ok) return;
  }
  form.value = { id: '', ...script, accounts: [...script.accounts] };
  onlySome.value = script.accounts.length > 0;
  before = snapshot();
}
const create = (sample = { name: '', when: '', steps: '' }): Promise<void> =>
  open({
    ...sample,
    group: props.group,
    // Đang xem riêng một nick thì kịch bản mới là của nick đó
    accounts: props.account ? [props.account] : [],
    enabled: true,
  });

async function run(key: string, fn: () => Promise<{ items: AiScript[] }>): Promise<boolean> {
  if (busy.value) return false;
  busy.value = key;
  try {
    all.value = (await fn()).items;
    return true;
  } catch (err) {
    toast.error((err as Error).message);
    return false;
  } finally {
    busy.value = '';
  }
}
async function save(): Promise<void> {
  const f = form.value;
  if (!f) return;
  if (onlySome.value && f.accounts.length === 0) {
    toast.error('Chọn ít nhất một nick, hoặc để dùng cho mọi nick');
    return;
  }
  const script = { ...f, accounts: onlySome.value ? f.accounts : [] };
  if (!(await run('save', () => aiApi.saveScript(script)))) return;
  form.value = null;
  toast.success('Đã lưu kịch bản');
}
async function remove(s: AiScript): Promise<void> {
  const ok = await confirm.ask({
    title: `Xóa kịch bản "${s.name}"?`,
    message: `Đang dùng cho: ${scopeOf(s)}.`,
    confirmText: 'Xóa',
    variant: 'danger',
  });
  if (!ok || !(await run(s.id, () => aiApi.deleteScript(s.id)))) return;
  if (form.value?.id === s.id) form.value = null;
}

const label = 'block text-sm font-semibold text-slate-200';
const inputCls =
  'mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm';
const chip = 'cursor-pointer rounded-full border px-3 py-1.5 text-xs font-semibold transition';
const chipCls = (on: boolean): string =>
  on
    ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
    : 'border-slate-700 text-slate-300 hover:bg-slate-800';
</script>

<template>
  <p v-if="loadError" class="rounded-xl bg-rose-500/10 p-3 text-sm text-rose-200">
    {{ loadError }}
    <button type="button" class="ml-1 font-semibold underline" @click="load">Thử lại</button>
  </p>
  <p v-else-if="!all" class="flex items-center justify-center gap-2 py-12 text-sm text-slate-400">
    <Loader2 class="h-4 w-4 animate-spin text-sky-400" /> Đang tải...
  </p>
  <div v-else class="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1fr_320px]">
    <div class="min-w-0 space-y-3">
      <div class="flex items-start gap-3">
        <p class="min-w-0 flex-1 text-sm text-slate-400">
          Dặn AI gặp tình huống nào thì trả lời ra sao. Danh sách này chỉ dùng cho
          {{ nickName ? `nick ${nickName}` : AI_GROUP_LABEL[group] }}.
        </p>
        <button
          type="button"
          class="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-blue-500"
          @click="create()"
        >
          <Plus class="h-4 w-4" /> Thêm kịch bản
        </button>
      </div>

      <form
        v-if="form"
        class="space-y-4 rounded-2xl border border-sky-500/40 bg-slate-900/70 p-4"
        @submit.prevent="save"
      >
        <h2 class="text-sm font-bold text-white">
          {{ form.id ? 'Sửa kịch bản' : 'Kịch bản mới' }}
        </h2>
        <div>
          <label :class="label" for="script-name">Tên</label>
          <input
            id="script-name"
            v-model="form.name"
            type="text"
            maxlength="80"
            required
            placeholder="Khách mặc cả"
            :class="inputCls"
          />
        </div>
        <div>
          <label :class="label" for="script-when">Khi nào dùng</label>
          <textarea
            id="script-when"
            v-model="form.when"
            rows="2"
            maxlength="500"
            required
            placeholder="Khách xin bớt giá, chê đắt, hỏi có giảm không"
            :class="[inputCls, 'resize-y']"
          />
        </div>
        <div>
          <label :class="label" for="script-steps">AI làm gì</label>
          <p class="mt-1 text-xs text-slate-400">
            Viết như dặn nhân viên. Nhiều bước thì ghi Bước 1, Bước 2, AI tự xem đã tới bước nào.
            Muốn tự tay trả lời ở đoạn nào thì ghi "chuyển cho người thật".
          </p>
          <textarea
            id="script-steps"
            v-model="form.steps"
            rows="6"
            maxlength="4000"
            required
            :placeholder="SAMPLES[1].steps"
            :class="[inputCls, 'resize-y']"
          />
        </div>
        <div role="group" aria-label="Dùng cho nick nào">
          <p :class="label">Dùng cho</p>
          <div class="mt-1.5 flex flex-wrap gap-1.5">
            <button
              type="button"
              :aria-pressed="!onlySome"
              :class="[chip, chipCls(!onlySome)]"
              @click="onlySome = false"
            >
              Mọi nick {{ AI_GROUP_LABEL[group] }}
            </button>
            <button
              type="button"
              :aria-pressed="onlySome"
              :class="[chip, chipCls(onlySome)]"
              @click="onlySome = true"
            >
              Chọn từng nick
            </button>
          </div>
          <div
            v-if="onlySome"
            class="mt-2 grid max-h-64 grid-cols-1 gap-1 overflow-y-auto rounded-xl border border-slate-800 p-1.5 sm:grid-cols-2"
          >
            <label
              v-for="a in nicks"
              :key="a.key"
              class="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-slate-800/60"
            >
              <input
                v-model="form.accounts"
                type="checkbox"
                :value="a.key"
                class="h-4.5 w-4.5 shrink-0 accent-blue-500"
              />
              <AiNickAvatar :id="a.id" :platform="a.platform" :name="a.name" />
              <span class="truncate text-sm">{{ a.name }}</span>
            </label>
          </div>
        </div>
        <div class="flex justify-end gap-2">
          <button
            type="button"
            class="rounded-xl px-4 py-2 text-sm font-semibold text-slate-300 hover:bg-slate-800"
            @click="form = null"
          >
            Hủy
          </button>
          <button
            type="submit"
            :disabled="busy !== ''"
            class="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50"
          >
            <Loader2 v-if="busy === 'save'" class="h-4 w-4 animate-spin" /> Lưu kịch bản
          </button>
        </div>
      </form>

      <ul v-if="shown.length" class="space-y-2.5">
        <li
          v-for="s in shown"
          :key="s.id"
          class="rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
        >
          <div class="flex items-center gap-1">
            <h3
              class="min-w-0 flex-1 truncate text-sm font-bold"
              :class="s.enabled ? 'text-white' : 'text-slate-400'"
            >
              {{ s.name }}
            </h3>
            <button
              type="button"
              class="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              :aria-label="`Sửa ${s.name}`"
              title="Sửa"
              @click="open(s)"
            >
              <Pencil class="h-4 w-4" />
            </button>
            <button
              type="button"
              :disabled="busy !== ''"
              class="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-rose-300 disabled:opacity-50"
              :aria-label="`Xóa ${s.name}`"
              title="Xóa"
              @click="remove(s)"
            >
              <Trash2 class="h-4 w-4" />
            </button>
            <button
              type="button"
              role="switch"
              :aria-checked="s.enabled"
              :aria-label="`Dùng kịch bản ${s.name}`"
              :disabled="busy !== ''"
              class="relative ml-1 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-60"
              :class="s.enabled ? 'bg-emerald-500' : 'bg-slate-700'"
              @click="run(s.id, () => aiApi.saveScript({ ...s, enabled: !s.enabled }))"
            >
              <span
                class="inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform"
                :class="s.enabled ? 'translate-x-[19px]' : 'translate-x-[3px]'"
              />
            </button>
          </div>
          <div :class="s.enabled ? '' : 'opacity-60'">
            <p class="text-xs text-violet-300">{{ scopeOf(s) }}</p>
            <p class="mt-2 text-sm break-words whitespace-pre-line text-slate-300">
              <b class="text-slate-400">Khi:</b> {{ s.when }}
            </p>
            <p class="mt-1 line-clamp-4 text-sm break-words whitespace-pre-line text-slate-100">
              <b class="text-slate-400">Làm:</b> {{ s.steps }}
            </p>
          </div>
        </li>
      </ul>
      <div
        v-else-if="!form"
        class="rounded-2xl border border-slate-800 bg-slate-900/70 px-5 py-8 text-center"
      >
        <p class="text-sm text-slate-400">
          Chưa có kịch bản nào. Bấm Thêm kịch bản, hoặc bắt đầu từ mẫu rồi sửa lại:
        </p>
        <div class="mt-3 flex flex-wrap justify-center gap-2">
          <button
            v-for="x in SAMPLES"
            :key="x.name"
            type="button"
            :class="[chip, chipCls(false)]"
            @click="create(x)"
          >
            {{ x.name }}
          </button>
        </div>
      </div>
    </div>
    <AiTester
      :group="group"
      :account="account"
      :block="ai.state.hasKey ? (form ? 'Lưu kịch bản rồi mới thử được' : '') : 'Thêm model ở trang Cài đặt AI trước'"
      class="xl:sticky xl:top-0"
      @exchange="emit('exchange', $event)"
    />
  </div>
</template>
