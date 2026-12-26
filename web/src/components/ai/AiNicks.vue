<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Loader2, NotebookPen, X } from 'lucide-vue-next';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import {
  AI_PLATFORM_LABEL,
  aiApi,
  aiGroupOf,
  type AiAccount,
  type AiGroup,
  type AiMode,
  type AiPlatform,
} from '@/utils/aiApi';

/** Nick nào dùng AI và dùng kiểu nào. account rỗng = mọi nick của nền tảng */
const props = defineProps<{ group: AiGroup; account: string }>();

const MODES: Array<{ id: AiMode; label: string; on: string }> = [
  { id: 'off', label: 'Tắt', on: 'bg-slate-700 text-white' },
  { id: 'draft', label: 'Soạn sẵn', on: 'bg-sky-600 text-white' },
  { id: 'auto', label: 'Tự gửi', on: 'bg-emerald-600 text-white' },
];

const ai = useAiReplyStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const picked = ref<string[]>([]);
const saving = ref(false);
const noteFor = ref('');
const note = ref('');

const shown = computed(() =>
  ai.state.accounts.filter((a) =>
    props.account ? a.key === props.account : aiGroupOf(a.platform) === props.group
  )
);
const sections = computed(() =>
  (Object.keys(AI_PLATFORM_LABEL) as AiPlatform[])
    .map((platform) => ({
      platform,
      accounts: shown.value.filter((a) => a.platform === platform),
    }))
    .filter((s) => s.accounts.length > 0)
);
// Đổi bộ lọc thì nick bị ẩn không còn được tính là đang chọn
const selected = computed(() =>
  shown.value.filter((a) => picked.value.includes(a.key)).map((a) => a.key)
);
const allPicked = computed(
  () => shown.value.length > 0 && selected.value.length === shown.value.length
);
const muted = computed(() =>
  ai.state.muted.filter((m) =>
    props.account
      ? `${m.platform}:${m.account}` === props.account
      : aiGroupOf(m.platform) === props.group
  )
);

// Xem riêng một nick thì mở sẵn lời dặn của nó
watch(
  () => props.account,
  (key) => {
    noteFor.value = key;
    note.value = shown.value[0]?.note || '';
  },
  { immediate: true }
);

function toggleAll(): void {
  picked.value = allPicked.value ? [] : shown.value.map((a) => a.key);
}

async function setMode(accounts: AiAccount[], mode: AiMode): Promise<void> {
  const change = accounts.filter((a) => a.mode !== mode);
  if (saving.value || change.length === 0) return;
  if (mode === 'auto') {
    const ok = await confirm.ask({
      title:
        change.length === 1
          ? `Cho AI tự gửi bằng nick ${change[0].name}?`
          : `Cho AI tự gửi bằng ${change.length} nick?`,
      message: change.some((a) => a.noReview)
        ? 'AI trả lời khách ngay, bạn không xem trước. Có nick đang bật "Không cần duyệt" nên câu AI không chắc cũng được gửi luôn.'
        : 'AI trả lời khách ngay, bạn không xem trước. Câu nào nó không chắc sẽ báo bạn.',
      detail: 'Nên dùng Soạn sẵn vài ngày, thấy trả lời đúng rồi hãy cho tự gửi.',
      confirmText: 'Cho tự gửi',
      variant: 'warning',
    });
    if (!ok) return;
  }
  saving.value = true;
  try {
    await ai.setMode(
      change.map((a) => a.key),
      mode
    );
    if (accounts.length > 1) picked.value = [];
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

async function setNoReview(a: AiAccount): Promise<void> {
  if (saving.value) return;
  if (!ai.hasNoReview) {
    toast.error('Cài bản worker mới trên điện thoại mới dùng được phần này');
    return;
  }
  saving.value = true;
  try {
    await ai.act(() => aiApi.setAccounts([a.key], { noReview: !a.noReview }));
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

function openNote(a: AiAccount): void {
  noteFor.value = noteFor.value === a.key ? '' : a.key;
  note.value = a.note;
}
async function saveNote(): Promise<void> {
  saving.value = true;
  try {
    await ai.act(() => aiApi.setAccounts([noteFor.value], { note: note.value }));
    noteFor.value = props.account;
    toast.success('Đã lưu');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}
async function unmute(m: (typeof muted.value)[number]): Promise<void> {
  try {
    await ai.act(() => aiApi.mute(m, false));
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <div class="space-y-5">
    <p class="text-sm text-slate-400">
      <b class="text-sky-300">Soạn sẵn</b>: AI viết câu trả lời, bạn duyệt rồi mới gửi.
      <b class="text-emerald-300">Tự gửi</b>: AI trả lời khách luôn, câu không chắc thì báo bạn. Chỉ
      áp dụng cho tin nhắn riêng, không trả lời trong nhóm.
    </p>

    <div
      v-if="shown.length > 1"
      class="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-slate-900 px-3.5 py-2.5"
    >
      <label class="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-slate-200">
        <input
          type="checkbox"
          class="h-4.5 w-4.5 accent-blue-500"
          :checked="allPicked"
          :indeterminate="selected.length > 0 && !allPicked"
          @change="toggleAll"
        />
        {{ selected.length ? `Đã chọn ${selected.length} nick` : 'Chọn tất cả' }}
      </label>
      <div v-if="selected.length" class="ml-auto flex gap-1.5">
        <button
          v-for="m in MODES"
          :key="m.id"
          type="button"
          :disabled="saving"
          class="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
          @click="
            setMode(
              shown.filter((a) => selected.includes(a.key)),
              m.id
            )
          "
        >
          {{ m.label }}
        </button>
      </div>
    </div>

    <section v-for="s in sections" :key="s.platform">
      <h2
        v-if="sections.length > 1"
        class="mb-2 text-xs font-bold tracking-wide text-slate-400 uppercase"
      >
        {{ AI_PLATFORM_LABEL[s.platform] }}
      </h2>
      <ul
        class="divide-y divide-slate-800/80 overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70"
      >
        <li v-for="a in s.accounts" :key="a.key" class="px-3.5 py-3">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2.5">
            <label class="flex min-w-0 flex-1 basis-52 cursor-pointer items-center gap-3">
              <input
                v-if="shown.length > 1"
                v-model="picked"
                type="checkbox"
                :value="a.key"
                :aria-label="`Chọn ${a.name}`"
                class="h-4.5 w-4.5 shrink-0 accent-blue-500"
              />
              <AiNickAvatar :id="a.id" :platform="a.platform" :name="a.name" />
              <span class="min-w-0">
                <span class="block truncate text-sm font-semibold text-white">{{ a.name }}</span>
                <span
                  class="block truncate text-xs"
                  :class="a.ready ? 'text-slate-400' : 'text-amber-300'"
                >
                  {{ a.ready ? 'Đang kết nối' : 'Mất kết nối'
                  }}{{ a.sentToday ? `, AI gửi ${a.sentToday} tin trong 24 giờ` : '' }}
                </span>
              </span>
            </label>
            <div class="flex items-center gap-2">
              <div
                role="group"
                :aria-label="`Chế độ AI của ${a.name}`"
                class="flex rounded-xl bg-slate-950 p-1 text-xs font-semibold"
              >
                <button
                  v-for="m in MODES"
                  :key="m.id"
                  type="button"
                  :aria-pressed="a.mode === m.id"
                  :disabled="saving"
                  class="rounded-lg px-2.5 py-1.5 whitespace-nowrap transition"
                  :class="a.mode === m.id ? m.on : 'text-slate-400 hover:text-white'"
                  @click="setMode([a], m.id)"
                >
                  {{ m.label }}
                </button>
              </div>
              <button
                type="button"
                class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition hover:bg-slate-800"
                :class="a.note ? 'text-sky-300' : 'text-slate-400'"
                :title="a.note ? 'Sửa lời dặn riêng cho nick này' : 'Dặn riêng cho nick này'"
                :aria-label="`Dặn riêng cho ${a.name}`"
                :aria-expanded="noteFor === a.key"
                @click="openNote(a)"
              >
                <NotebookPen class="h-4 w-4" />
              </button>
            </div>
          </div>
          <div
            v-if="a.mode === 'auto'"
            class="mt-3 flex items-start gap-3 rounded-xl bg-slate-950/60 px-3 py-2.5"
          >
            <div class="min-w-0 flex-1">
              <p class="text-sm font-semibold text-slate-200">Không cần duyệt</p>
              <p class="mt-0.5 text-xs text-slate-400">
                {{
                  a.noReview
                    ? 'AI gửi luôn cả câu nó không chắc, lúc đó nó nhắn khách chờ rồi báo bạn. Khách bạn vừa tự trả lời thì AI vẫn chỉ soạn sẵn.'
                    : 'Đang tắt: câu AI không chắc sẽ nằm ở mục Chờ duyệt.'
                }}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              :aria-checked="a.noReview === true"
              :aria-label="`Không cần duyệt với ${a.name}`"
              :disabled="saving"
              class="relative mt-0.5 h-6 w-11 shrink-0 cursor-pointer rounded-full transition disabled:cursor-default disabled:opacity-60"
              :class="a.noReview ? 'bg-emerald-600' : 'bg-slate-700'"
              @click="setNoReview(a)"
            >
              <span
                class="absolute top-1 left-1 h-4 w-4 rounded-full bg-white transition"
                :class="a.noReview ? 'translate-x-5' : ''"
              />
            </button>
          </div>
          <form v-if="noteFor === a.key" class="mt-3" @submit.prevent="saveNote">
            <textarea
              v-model="note"
              rows="4"
              maxlength="5000"
              :aria-label="`Lời dặn riêng cho ${a.name}`"
              placeholder="Ví dụ: nick này chỉ bán giày. Khách hỏi áo thì mời sang Trang Áo Đẹp."
              class="w-full resize-y rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm"
            />
            <div class="mt-2 flex justify-end">
              <button
                type="submit"
                :disabled="saving"
                class="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                <Loader2 v-if="saving" class="h-4 w-4 animate-spin" /> Lưu lời dặn
              </button>
            </div>
          </form>
        </li>
      </ul>
    </section>

    <p
      v-if="shown.length === 0"
      class="rounded-2xl border border-slate-800 bg-slate-900/70 px-4 py-8 text-center text-sm text-slate-400"
    >
      Chưa có nick nào ở đây.
    </p>
    <p v-if="group === 'facebook' && !account" class="text-xs text-slate-500">
      Nick Facebook cá nhân phải bật tin nhắn trong mục Tin nhắn Facebook trước thì mới hiện ở đây.
    </p>

    <section v-if="muted.length">
      <h2 class="mb-2 text-xs font-bold tracking-wide text-slate-400 uppercase">
        Người AI không trả lời
      </h2>
      <div class="flex flex-wrap gap-2">
        <button
          v-for="m in muted"
          :key="`${m.platform}|${m.account}|${m.chat}`"
          type="button"
          class="inline-flex max-w-60 items-center gap-1.5 rounded-full border border-slate-700 py-1.5 pr-2 pl-3 text-xs text-slate-200 hover:bg-slate-800"
          :title="`Cho AI trả lời ${m.name} lại`"
          @click="unmute(m)"
        >
          <span class="truncate">{{ m.name }}</span> <X class="h-3.5 w-3.5 shrink-0" />
        </button>
      </div>
    </section>
  </div>
</template>
