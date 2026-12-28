<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { Check, ChevronDown, Flag, Layers, Loader2, Plus, Trash2, X } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import TodoKindTag from '@/components/todo/TodoKindTag.vue';
import TodoNickPick from '@/components/todo/TodoNickPick.vue';
import TodoWhen from '@/components/todo/TodoWhen.vue';
import { useChatNamesStore } from '@/stores/chatNames';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import {
  useTodosStore,
  type TodoColumn,
  type TodoDoc,
  type TodoInput,
  type TodoWho,
} from '@/stores/todos';
import { CRM_PLATFORM_NAMES, platformTabOf } from '@/utils/crmTarget';
import { khoKey, type KhoNick } from '@/utils/kho';
import { timeOnDay, dayStart } from '@/utils/orderCalendar';
import { TODO_COLUMNS } from '@/utils/todoLook';

/** Thêm việc mới, hoặc xem và sửa một việc. Việc có sẵn thì sửa ô nào lưu ngay ô đó. */
const props = defineProps<{ todo?: TodoDoc; preset?: TodoInput }>();
const emit = defineEmits<{ chat: [who: TodoWho] }>();
const store = useTodosStore();
const confirm = useConfirmStore();
const names = useChatNamesStore();
const toast = useToastStore();

type Form = Omit<TodoDoc, 'id' | 'doneAt' | 'createdAt' | 'updatedAt'>;
const BLANK: Form = {
  title: '',
  note: '',
  platform: '',
  accountId: '',
  accountNick: '',
  who: null,
  dueAt: 0,
  alertMinutes: 0,
  urgent: false,
  repeat: '',
  steps: [],
  status: 'todo',
};
const toPlain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
/** Bản chép riêng, sửa trên bảng không đụng vào danh sách đang hiện */
const pick = (from: TodoInput): Form =>
  Object.fromEntries(
    Object.entries(BLANK).map(([k, v]) => [k, toPlain(from[k as keyof Form] ?? v)])
  ) as unknown as Form;
const form = reactive<Form>(pick(props.todo || props.preset || {}));
const titleBox = ref<HTMLTextAreaElement | null>(null);

// Danh sách tải lại đều đặn: cập nhật ô nào mình không gõ dở
const typing = ref<'title' | 'note' | ''>('');
watch(
  () => props.todo,
  (t) => {
    if (!t || busy.value) return;
    const { title, note } = form;
    Object.assign(form, pick(t));
    if (typing.value === 'title') form.title = title;
    if (typing.value === 'note') form.note = note;
    void nextTick(grow);
  }
);

function grow(): void {
  const box = titleBox.value;
  if (!box) return;
  box.style.height = 'auto';
  box.style.height = `${box.scrollHeight}px`;
}
onMounted(() => {
  grow();
  if (!props.todo) titleBox.value?.focus();
});

const busy = ref(false);
/** Việc mới thì để tới lúc bấm Thêm việc mới lưu */
async function keep(patch: TodoInput): Promise<void> {
  Object.assign(form, patch);
  if (!props.todo) return;
  try {
    await store.save({ id: props.todo.id, ...patch });
  } catch (err) {
    toast.error((err as Error).message);
    if (props.todo) Object.assign(form, pick(props.todo));
  }
}
function keepText(key: 'title' | 'note'): void {
  typing.value = '';
  const now = form[key].trim();
  if (!props.todo || now === props.todo[key]) return;
  if (key === 'title' && !now) {
    form.title = props.todo.title;
    void nextTick(grow);
    return;
  }
  void keep({ [key]: now });
}
// Đóng bảng bằng phím Esc thì ô đang gõ chưa kịp báo là đã sửa
onBeforeUnmount(() => {
  if (!props.todo || !typing.value) return;
  const key = typing.value;
  const now = form[key].trim();
  if (now !== props.todo[key] && (now || key === 'note')) {
    store
      .save({ id: props.todo.id, [key]: now })
      .catch((err) => toast.error((err as Error).message));
  }
});

async function create(): Promise<void> {
  if (busy.value) return;
  if (!form.title.trim()) {
    toast.error('Ghi tên việc trước đã.');
    titleBox.value?.focus();
    return;
  }
  addStep();
  busy.value = true;
  try {
    await store.save(toPlain(form) as TodoInput);
    toast.success('Đã thêm vào Việc cần làm');
    store.close();
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
async function remove(): Promise<void> {
  const t = props.todo;
  if (!t) return;
  const sure = await confirm.ask({
    title: 'Xoá việc này?',
    message: t.title,
    detail: t.repeat && t.status !== 'done' ? 'Việc này đang lặp lại, xoá là thôi lặp.' : '',
    confirmText: 'Xoá việc',
    variant: 'danger',
  });
  if (!sure) return;
  try {
    await store.remove(t.id);
    store.close();
  } catch (err) {
    toast.error((err as Error).message);
  }
}

/* Cột */
const column = computed({
  get: () => form.status as string,
  set: (id) => void keep({ status: id as TodoColumn }),
});

/* Của nick nào */
const choosing = ref(false);
const ownerKey = computed(() =>
  form.platform && form.accountId ? khoKey(form.platform, form.accountId) : ''
);
const ownerName = computed(() =>
  !form.platform
    ? 'Việc chung'
    : form.accountId
      ? form.accountNick || CRM_PLATFORM_NAMES[form.platform]
      : `Mọi nick ${CRM_PLATFORM_NAMES[form.platform]}`
);
function own(n: KhoNick | null): void {
  choosing.value = false;
  void keep({
    platform: n?.platform || '',
    accountId: n?.id || '',
    accountNick: n?.name || '',
  });
}

/* Hẹn giờ, lặp, báo */
const due = computed({
  get: () => form.dueAt,
  set: (dueAt) => void keep(dueAt ? { dueAt } : { dueAt, repeat: '' }),
});
const REPEATS = [
  { id: '', label: 'Không lặp' },
  { id: 'daily', label: 'Hằng ngày' },
  { id: 'weekly', label: 'Hằng tuần' },
] as const;
const setRepeat = (repeat: Form['repeat']): void => {
  // Lặp lại thì phải có giờ hẹn
  void keep({
    repeat,
    ...(repeat && !form.dueAt ? { dueAt: timeOnDay(dayStart(Date.now())) } : {}),
  });
};
const ALERTS = [
  { v: 0, label: 'Đúng giờ hẹn' },
  { v: 10, label: 'Trước 10 phút' },
  { v: 30, label: 'Trước 30 phút' },
  { v: 60, label: 'Trước 1 tiếng' },
  { v: 1440, label: 'Trước 1 ngày' },
  { v: -1, label: 'Không báo' },
];

/* Các bước */
const newStep = ref('');
const ticked = computed(() => form.steps.filter((s) => s.done).length);
function addStep(): void {
  const text = newStep.value.trim();
  newStep.value = '';
  if (!text) return;
  const id = `buoc_${Date.now()}_${form.steps.length}`;
  void keep({ steps: [...form.steps, { id, text, done: false }] });
}
const tick = (id: string): void =>
  void keep({ steps: form.steps.map((s) => (s.id === id ? { ...s, done: !s.done } : s)) });
const dropStep = (id: string): void => void keep({ steps: form.steps.filter((s) => s.id !== id) });
const renameStep = (id: string, raw: string): void => {
  const text = raw.trim();
  if (!text) return dropStep(id);
  void keep({ steps: form.steps.map((s) => (s.id === id ? { ...s, text } : s)) });
};
</script>

<template>
  <SidePanel
    :title="todo ? 'Chi tiết việc' : 'Thêm việc'"
    :sub="todo ? 'Sửa xong là tự lưu' : 'Chỉ cần tên, các phần khác tuỳ anh'"
    @close="store.close()"
  >
    <template #actions>
      <button
        v-if="todo"
        type="button"
        class="icon-btn hover:!text-[#ffb4a8]"
        title="Xoá việc"
        aria-label="Xoá việc"
        @click="remove"
      >
        <Trash2 class="h-4.5 w-4.5" />
      </button>
    </template>

    <div class="space-y-5">
      <div class="space-y-3">
        <TodoKindTag kind="viec" />
        <textarea
          ref="titleBox"
          v-model="form.title"
          rows="1"
          maxlength="300"
          placeholder="Việc gì cần làm?"
          aria-label="Tên việc"
          class="block w-full resize-none overflow-hidden rounded-lg bg-transparent text-[19px] leading-[26px] font-bold text-white outline-none placeholder:text-[#7f8fa0]"
          @input="
            typing = 'title';
            grow();
          "
          @change="keepText('title')"
          @keydown.enter.prevent="todo ? titleBox?.blur() : create()"
        />
        <SegTabs
          v-model="column"
          :tabs="todo ? TODO_COLUMNS : TODO_COLUMNS.slice(0, 2)"
          label="Đang ở cột nào"
        />
      </div>

      <div v-if="form.who" class="flex items-center gap-3 rounded-2xl bg-[#0e1621] p-3">
        <span class="shrink-0" style="--av: 40px">
          <FacebookAvatar :name="names.of(form.who.convId, form.who.chatTitle)" size="rail" />
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate font-semibold text-white">{{
            names.of(form.who.convId, form.who.chatTitle)
          }}</span>
          <span class="block truncate text-[13px] text-[#93a3b4]">Nhắn với {{ ownerName }}</span>
        </span>
        <button v-if="todo" type="button" class="pbtn" @click="emit('chat', form.who)">
          Mở tin nhắn
        </button>
      </div>

      <section class="space-y-2">
        <h4 class="text-[13px] text-[#93a3b4]">Hẹn lúc</h4>
        <TodoWhen v-model="due" can-clear />
      </section>

      <section class="space-y-2">
        <h4 class="text-[13px] text-[#93a3b4]">Của nick nào</h4>
        <button
          type="button"
          class="field flex cursor-pointer items-center gap-2.5 text-left disabled:cursor-default"
          :aria-expanded="choosing"
          :disabled="Boolean(form.who)"
          :title="form.who ? 'Việc này gắn với khách nên theo nick đang nhắn khách' : undefined"
          @click="choosing = !choosing"
        >
          <PlatformIcon
            v-if="form.platform"
            :name="platformTabOf(form.platform)"
            class="h-5 w-5 shrink-0"
          />
          <Layers v-else class="h-5 w-5 shrink-0 text-[#93a3b4]" />
          <span class="min-w-0 flex-1 truncate">{{ ownerName }}</span>
          <ChevronDown
            v-if="!form.who"
            class="h-4 w-4 shrink-0 text-[#93a3b4] transition"
            :class="choosing ? 'rotate-180' : ''"
          />
        </button>
        <div v-if="choosing" class="rounded-2xl bg-white/4 p-2">
          <button
            type="button"
            class="mb-1.5 flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-2 text-left hover:bg-white/6"
            @click="own(null)"
          >
            <Layers class="h-5 w-5 shrink-0 text-[#93a3b4]" />
            <span class="flex-1 text-[13.5px] font-semibold text-white">Việc chung</span>
            <Check v-if="!form.platform" class="h-4 w-4 text-(--chat-tick)" />
          </button>
          <TodoNickPick :picked="ownerKey" @pick="own" />
        </div>
      </section>

      <section class="flex flex-wrap gap-2">
        <button
          type="button"
          class="chip"
          :class="form.urgent ? '!bg-[#a03434]/55 !text-[#ffd3cb]' : ''"
          :aria-pressed="form.urgent"
          @click="keep({ urgent: !form.urgent })"
        >
          <Flag class="h-4 w-4" /> Gấp
        </button>
        <button
          v-for="r in REPEATS"
          :key="r.id"
          type="button"
          class="chip"
          :class="form.repeat === r.id ? 'is-on' : ''"
          :aria-pressed="form.repeat === r.id"
          @click="setRepeat(r.id)"
        >
          {{ r.label }}
        </button>
      </section>

      <label v-if="form.dueAt" class="block space-y-2">
        <span class="text-[13px] text-[#93a3b4]">Báo trên điện thoại</span>
        <select
          class="field"
          :value="form.alertMinutes"
          @change="keep({ alertMinutes: Number(($event.target as HTMLSelectElement).value) })"
        >
          <option v-for="a in ALERTS" :key="a.v" :value="a.v">{{ a.label }}</option>
        </select>
      </label>

      <section class="space-y-1.5">
        <h4 class="flex items-baseline justify-between text-[13px] text-[#93a3b4]">
          Các bước
          <span v-if="form.steps.length" class="tabular-nums"
            >Xong {{ ticked }}/{{ form.steps.length }}</span
          >
        </h4>
        <div v-for="s in form.steps" :key="s.id" class="group flex min-h-9 items-center gap-3">
          <button
            type="button"
            role="checkbox"
            :aria-checked="s.done"
            :aria-label="`Xong bước: ${s.text}`"
            class="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-2 transition"
            :class="
              s.done
                ? 'border-[#23784a] bg-[#23784a] text-white'
                : 'border-[#7088a0] hover:border-white'
            "
            @click="tick(s.id)"
          >
            <Check v-if="s.done" class="h-3.5 w-3.5" />
          </button>
          <input
            :value="s.text"
            maxlength="200"
            :aria-label="`Sửa bước: ${s.text}`"
            class="min-w-0 flex-1 bg-transparent text-base outline-none lg:text-sm"
            :class="s.done ? 'text-[#93a3b4] line-through' : 'text-white'"
            @change="renameStep(s.id, ($event.target as HTMLInputElement).value)"
            @keydown.enter="($event.target as HTMLInputElement).blur()"
          />
          <button
            type="button"
            class="icon-btn !h-8 !w-8 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
            :aria-label="`Bỏ bước: ${s.text}`"
            @click="dropStep(s.id)"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
        <label v-if="form.steps.length < 50" class="flex min-h-9 items-center gap-3">
          <span class="flex w-6 shrink-0 justify-center text-[#93a3b4]"
            ><Plus class="h-4.5 w-4.5"
          /></span>
          <input
            v-model="newStep"
            maxlength="200"
            placeholder="Thêm bước rồi bấm Enter"
            aria-label="Thêm bước"
            class="min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-[#7f8fa0] lg:text-sm"
            @keydown.enter.prevent="addStep"
            @blur="addStep"
          />
        </label>
      </section>

      <label class="block space-y-2">
        <span class="text-[13px] text-[#93a3b4]">Ghi chú</span>
        <textarea
          v-model="form.note"
          rows="4"
          maxlength="2000"
          class="field resize-y"
          @input="typing = 'note'"
          @change="keepText('note')"
        />
      </label>
    </div>

    <template #foot>
      <button
        v-if="!todo"
        type="button"
        class="pbtn is-main w-full"
        :disabled="busy"
        @click="create"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        <Plus v-else class="h-4 w-4" /> Thêm việc
      </button>
      <button
        v-else-if="form.status !== 'done'"
        type="button"
        class="pbtn w-full !bg-[#1f7a45] !text-white"
        @click="keep({ status: 'done' })"
      >
        <Check class="h-4 w-4" /> Đã xong
      </button>
      <button v-else type="button" class="pbtn w-full" @click="keep({ status: 'todo' })">
        Làm lại việc này
      </button>
    </template>
  </SidePanel>
</template>
