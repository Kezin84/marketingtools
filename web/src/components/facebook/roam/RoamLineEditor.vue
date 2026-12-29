<script setup lang="ts">
import { computed, ref } from 'vue';
import { ImagePlus, Loader2, Trash2, Users, X } from 'lucide-vue-next';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import ActorFace from '@/components/facebook/groupposts/ActorFace.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import NickTick from '@/components/page/NickTick.vue';
import PostTools from '@/components/posting/PostTools.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import type { RoamDraftLine } from '@/stores/commentRuns';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment } from '@/types';
import { insertAtCursor } from '@/utils/insertText';
import { extractPlainText } from '@/utils/telegramFormat';

export interface RoamActorOption {
  key: string;
  name: string;
  page: boolean;
}

/** Một câu bình luận xoay vòng: chữ, 0 hoặc 1 ảnh, gắn tài khoản riêng, kèm AI viết lại, đổi chữ, kho. */
const props = defineProps<{
  index: number;
  kho: string[];
  actors: RoamActorOption[];
  uploading: boolean;
  canRemove: boolean;
}>();
const line = defineModel<RoamDraftLine>({ required: true });
const emit = defineEmits<{ upload: [files: File[]]; remove: [] }>();

const auth = useAuthStore();
const toast = useToastStore();
const box = ref<HTMLElement | null>(null);
const textRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);

const imgUrl = computed(() =>
  line.value.file ? buildUploadedMediaUrl(line.value.file.filename, auth.idToken || '') : ''
);
const assigned = computed(() => line.value.actors || []);
const activePicked = computed(() => props.actors.filter((a) => assigned.value.includes(a.key)));
const staleCount = computed(() => {
  const activeSet = new Set(props.actors.map((a) => a.key));
  return assigned.value.filter((k) => !activeSet.has(k)).length;
});
const unused = computed(() => assigned.value.length > 0 && activePicked.value.length === 0);
const showPicker = computed(() => props.actors.length >= 2 || assigned.value.length > 0);
const chipLabel = computed(() => {
  if (!assigned.value.length) return 'Dùng cho: Tất cả';
  if (unused.value) return 'Chưa có tài khoản dùng';
  if (activePicked.value.length === 1) return `Dùng cho: ${activePicked.value[0]!.name}`;
  return `Dùng cho: ${activePicked.value.length} tài khoản`;
});

function set(change: Partial<RoamDraftLine>): void {
  line.value = { ...line.value, ...change };
}
function toggleActor(key: string): void {
  const activeSet = new Set(props.actors.map((a) => a.key));
  const cur = assigned.value.filter((k) => activeSet.has(k));
  const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
  set({ actors: next });
}
function insert(what: string): void {
  insertAtCursor(textRef.value, line.value.text, what, (text) => set({ text }));
}
function pickFile(e: Event): void {
  const el = e.target as HTMLInputElement;
  emit('upload', [...(el.files || [])]);
  el.value = '';
}
function onPaste(e: ClipboardEvent): void {
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  emit('upload', files);
}
function take(html: string, taken: MediaAttachment[]): void {
  const plain = extractPlainText(html).trim();
  const nextText = plain
    ? line.value.text.trim()
      ? `${line.value.text}\n${plain}`
      : plain
    : line.value.text;
  const photo = taken.find((f) => f.mimeType.startsWith('image/'));
  if (taken.length && !photo) toast.info('Bình luận dạo chỉ kèm được ảnh, nên chỉ lấy phần chữ.');
  else if (taken.filter((f) => f.mimeType.startsWith('image/')).length > 1)
    toast.info('Mỗi câu bình luận kèm tối đa 1 ảnh, đã lấy ảnh đầu tiên.');
  set({
    text: nextText,
    ...(photo ? { file: { ...photo } } : {}),
  });
}
</script>

<template>
  <li
    ref="box"
    class="rounded-2xl border bg-[#0e1621] ring-(--chat-accent) focus-within:ring-1"
    :class="unused ? 'border-[#ffd685]/35' : 'border-white/6'"
  >
    <div class="flex flex-wrap items-center gap-2 px-3.5 pt-2.5">
      <span
        class="shrink-0 rounded-full bg-[#1877f2]/18 px-2.5 py-0.5 text-[11.5px] font-bold text-(--chat-tick)"
      >
        Câu {{ index + 1 }}
      </span>
      <ChipPop
        v-if="showPicker"
        :label="chipLabel"
        :icon="activePicked.length ? undefined : Users"
        :on="assigned.length > 0 && !unused"
        class="max-w-full"
      >
        <template v-if="activePicked.length" #lead>
          <span class="flex shrink-0 items-center -space-x-1.5">
            <ActorFace
              v-for="a in activePicked.slice(0, 3)"
              :key="a.key"
              :actor="a.key"
              :name="a.name"
              size="badge"
              class="ring-1 ring-[#0e1621]"
            />
          </span>
        </template>
        <template #default="{ close }">
          <p class="mb-2 font-semibold text-white">Chọn tài khoản dùng câu này</p>
          <div class="space-y-1">
            <div
              role="button"
              tabindex="0"
              class="flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition"
              :class="!assigned.length ? 'bg-(--chat-own) text-white' : 'hover:bg-white/6'"
              @click="
                set({ actors: [] });
                close();
              "
              @keydown.enter.prevent="
                set({ actors: [] });
                close();
              "
              @keydown.space.prevent="
                set({ actors: [] });
                close();
              "
            >
              <span
                class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-(--chat-tick)"
              >
                <Users class="h-4 w-4" />
              </span>
              <span class="min-w-0 flex-1">
                <span class="block text-[13.5px] font-semibold text-white">Tất cả</span>
                <span class="block text-xs text-[#93a3b4]">
                  Mọi tài khoản không có câu riêng đều dùng
                </span>
              </span>
              <NickTick
                :on="!assigned.length"
                label="Dùng cho tất cả"
                @flip="
                  set({ actors: [] });
                  close();
                "
              />
            </div>
            <div
              v-for="a in actors"
              :key="a.key"
              role="button"
              tabindex="0"
              class="flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition"
              :class="assigned.includes(a.key) ? 'bg-(--chat-own) text-white' : 'hover:bg-white/6'"
              @click="toggleActor(a.key)"
              @keydown.enter.prevent="toggleActor(a.key)"
              @keydown.space.prevent="toggleActor(a.key)"
            >
              <ActorFace :actor="a.key" :name="a.name" size="sm" />
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-1.5">
                  <span class="truncate text-[13.5px] font-semibold text-white">{{ a.name }}</span>
                  <span class="shrink-0 rounded bg-white/12 px-1.5 py-0.5 text-[10px] font-bold">
                    {{ a.page ? 'Trang' : 'Nick' }}
                  </span>
                </span>
              </span>
              <NickTick
                :on="assigned.includes(a.key)"
                :label="`Gắn ${a.name}`"
                @flip="toggleActor(a.key)"
              />
            </div>
          </div>
          <p v-if="!actors.length" class="pt-2 text-xs text-[#93a3b4]">
            Chưa có nick hoặc Trang nào đang chọn ở bước trước.
          </p>
          <p class="mt-2.5 text-xs text-[#93a3b4]">
            Tài khoản đã có câu riêng sẽ chỉ dùng các câu riêng của mình, không dùng câu chung.
          </p>
        </template>
      </ChipPop>
      <span class="flex-1" />
      <button
        v-if="canRemove"
        type="button"
        class="icon-btn -mr-1.5 !h-7 !w-7"
        :aria-label="`Xoá câu ${index + 1}`"
        title="Xoá câu này"
        @click="emit('remove')"
      >
        <Trash2 class="h-3.5 w-3.5" />
      </button>
    </div>
    <p v-if="unused" class="px-3.5 pt-1.5 text-xs text-[#ffd685]">
      Tài khoản gắn cho câu này đang bỏ chọn nên câu sẽ không được gửi. Bạn có thể chọn lại tài
      khoản ở nút trên hoặc xoá câu này.
    </p>
    <p v-else-if="staleCount" class="px-3.5 pt-1.5 text-xs text-[#93a3b4]">
      Có {{ staleCount }} tài khoản gắn trước đó đang bỏ chọn ở bước trên.
    </p>
    <textarea
      ref="textRef"
      data-spin="many"
      :value="line.text"
      rows="2"
      maxlength="2000"
      :placeholder="
        index === 0
          ? 'Viết câu bình luận tự nhiên như đang nói chuyện'
          : 'Viết thêm một câu khác để xoay vòng'
      "
      :aria-label="`Câu bình luận ${index + 1}`"
      class="field-sizing-content block max-h-48 min-h-14 w-full resize-none bg-transparent px-3.5 pt-2 pb-1.5 text-base leading-6 text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px] lg:leading-6"
      @input="set({ text: ($event.target as HTMLTextAreaElement).value })"
      @paste="onPaste"
    />
    <div v-if="line.file" class="px-3.5 pt-1 pb-2">
      <div class="relative inline-block">
        <img
          :src="imgUrl"
          :alt="line.file.originalName"
          class="h-20 max-w-44 rounded-lg border border-white/10 object-cover"
        />
        <button
          type="button"
          class="absolute -top-2 -right-2 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-[#42525f] text-white ring-2 ring-[#0e1621] hover:bg-[#dc2f2f]"
          :aria-label="`Bỏ ảnh ở câu ${index + 1}`"
          @click="set({ file: null })"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
    <div class="flex flex-wrap items-center gap-1 border-t border-white/5 px-2 py-1.5">
      <input ref="fileRef" type="file" accept="image/*" class="hidden" @change="pickFile" />
      <button
        type="button"
        class="chip !bg-transparent hover:!bg-white/8"
        :disabled="uploading"
        @click="fileRef?.click()"
      >
        <Loader2 v-if="uploading" class="h-3.5 w-3.5 animate-spin" />
        <ImagePlus v-else class="h-3.5 w-3.5" />
        {{ uploading ? 'Đang tải' : line.file ? 'Đổi ảnh' : 'Thêm ảnh' }}
      </button>
      <FacebookEmojiButton align="left" @pick="insert" />
      <div class="flex min-w-0 flex-1 max-sm:basis-full">
        <PostTools
          :kho="kho"
          :box="box"
          @insert="insert"
          @take="take"
          @template="take($event.html, $event.attachments || [])"
        />
      </div>
    </div>
  </li>
</template>
