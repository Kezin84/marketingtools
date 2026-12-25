<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ImagePlus, Loader2, Send, X } from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import PostExtrasBar from '@/components/facebook/PostExtrasBar.vue';
import PostExtrasChips from '@/components/facebook/PostExtrasChips.vue';
import PostMediaStrip from '@/components/facebook/PostMediaStrip.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import { useToastStore } from '@/stores/toast';
import type { PersonalPost } from '@/utils/facebookApi';
import { insertAtCursor } from '@/utils/insertText';
import { toLocalDateTimeInput } from '@/utils/time';

const props = defineProps<{ accountId: string }>();
const emit = defineEmits<{ created: [post: PersonalPost] }>();

const RISK_KEY = 'telehub_personal_autopost_ok';
const AUDIENCES: Array<{ id: PersonalPost['audience']; label: string }> = [
  { id: 'SELF', label: 'Chỉ mình tôi' },
  { id: 'FRIENDS', label: 'Bạn bè' },
  { id: 'EVERYONE', label: 'Công khai' },
];

const store = usePersonalPostsStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const textRef = ref<HTMLTextAreaElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);

const draft = computed(() => store.draft);
const account = computed(() => personal.accounts.find((a) => a.id === props.accountId));
const auto = computed(() => draft.value.mode === 'auto');
const scheduleMs = computed(() =>
  draft.value.scheduleAt ? new Date(draft.value.scheduleAt).getTime() : 0
);

// Bạn của nick này không gắn được bằng nick khác
watch(
  () => props.accountId,
  (id) => {
    if (store.tagsFor && store.tagsFor !== id) draft.value.extras.tags = [];
    store.tagsFor = id;
  },
  { immediate: true }
);

const missing = computed(() => {
  if (!draft.value.text.trim() && draft.value.files.length === 0) return 'Viết nội dung hoặc thêm ảnh.';
  if (!account.value) return 'Nick này không còn trong SUPER SONAI.';
  if (auto.value && !account.value.hasCookie) return 'Nick này chưa có cookie nên không tự đăng được.';
  if (auto.value && draft.value.files.some((f) => f.mimeType.startsWith('video/'))) {
    return 'Tự đăng chỉ kèm được ảnh. Bài có video hãy chọn "Nhắc tôi đăng".';
  }
  if (auto.value && draft.value.extras.feeling) return 'Tự đăng chưa gắn được cảm xúc. Bỏ cảm xúc ra trước.';
  if (draft.value.scheduleOn && !scheduleMs.value) return 'Chọn ngày và giờ đăng.';
  if (draft.value.scheduleOn && scheduleMs.value < Date.now()) return 'Giờ hẹn đã qua.';
  return '';
});
const submitLabel = computed(() => {
  if (auto.value) return draft.value.scheduleOn ? 'Hẹn giờ tự đăng' : 'Tự đăng ngay';
  return draft.value.scheduleOn ? 'Hẹn giờ nhắc' : 'Soạn xong, sang Facebook đăng';
});

function setSchedule(on: boolean): void {
  draft.value.scheduleOn = on;
  if (on && !draft.value.scheduleAt) {
    draft.value.scheduleAt = toLocalDateTimeInput(new Date(Date.now() + 60 * 60_000));
  }
}
function addEmoji(emoji: string): void {
  insertAtCursor(textRef.value, draft.value.text, emoji, (v) => (draft.value.text = v));
}
function pickFiles(e: Event): void {
  const el = e.target as HTMLInputElement;
  void store.addFiles([...(el.files || [])]);
  el.value = '';
}
function onPaste(e: ClipboardEvent): void {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length === 0) return;
  e.preventDefault();
  void store.addFiles(files);
}

async function submit(): Promise<void> {
  if (missing.value || !account.value) return;
  const id = account.value.id;
  const accepted = (localStorage.getItem(RISK_KEY) || '').split(',');
  if (auto.value && !accepted.includes(id)) {
    const ok = await confirm.ask({
      title: `Tự đăng bằng nick ${messenger.nickName(id)}?`,
      message:
        'Facebook không cho phép công cụ tự đăng lên nick cá nhân. Nick có thể bị checkpoint hoặc khóa, và mất luôn tin nhắn cùng quyền trên các Trang của nick đó.',
      detail: 'Lần đầu nên đăng thử một bài chữ ở chế độ Chỉ mình tôi.',
      confirmText: 'Tôi hiểu, cứ đăng',
      variant: 'danger',
    });
    if (!ok) return;
    localStorage.setItem(RISK_KEY, [...accepted, id].filter(Boolean).join(','));
  }
  const scheduled = draft.value.scheduleOn;
  const post = await store.submit(id);
  if (!post) return;
  if (scheduled) toast.success('Đã hẹn giờ');
  emit('created', post);
}
</script>

<template>
  <section class="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5 lg:p-4">
    <fieldset :disabled="store.sending" class="space-y-3.5 disabled:opacity-60">
      <div class="flex items-center gap-2.5">
        <MessengerNickAvatar :id="accountId" size="sm" />
        <div class="min-w-0">
          <h2 class="truncate font-bold text-white">{{ messenger.nickName(accountId) }}</h2>
          <p class="text-[11px] text-slate-400">Đăng lên tường nick</p>
        </div>
      </div>

      <div class="rounded-2xl border border-slate-700 bg-slate-950 transition focus-within:border-blue-500">
        <textarea
          ref="textRef"
          data-spin="many"
          v-model="draft.text"
          rows="6"
          placeholder="Nội dung bài đăng..."
          aria-label="Nội dung bài đăng"
          class="block max-h-[50dvh] min-h-32 w-full resize-y bg-transparent px-3.5 py-3 text-base leading-6 text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm lg:leading-6"
          @paste="onPaste"
        />
        <PostExtrasChips v-model="draft.extras" />
        <PostMediaStrip v-model="draft.files" v-model:uploading="store.uploading" />
        <div class="flex items-center gap-1 border-t border-slate-800 px-1.5 py-1">
          <input ref="fileRef" type="file" multiple accept="image/*,video/*" class="hidden" @change="pickFiles" />
          <button
            type="button"
            :disabled="store.uploading"
            class="flex h-9 items-center gap-2 rounded-full px-3 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-sky-300"
            @click="fileRef?.click()"
          >
            <Loader2 v-if="store.uploading" class="h-4 w-4 animate-spin" />
            <ImagePlus v-else class="h-4 w-4" />
            <span class="max-sm:sr-only">{{ store.uploading ? 'Đang tải lên...' : 'Ảnh / video' }}</span>
          </button>
          <PostExtrasBar
            v-model="draft.extras"
            :account-id="accountId"
            :feeling-blocked="auto ? 'Tự đăng chưa gắn được cảm xúc. Chọn &quot;Nhắc tôi đăng&quot; thì SUPER SONAI ghi lại để bạn tự chọn trên Facebook.' : ''"
          />
          <span class="flex-1" />
          <FacebookEmojiButton @pick="addEmoji" />
        </div>
      </div>

      <div class="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Cách đăng">
        <button
          v-for="m in [
            { id: 'remind', label: 'Nhắc tôi đăng', text: 'Tới giờ điện thoại báo, mình bấm Đăng trên Facebook. An toàn.' },
            { id: 'auto', label: 'Tự đăng', text: 'Worker tự đăng bằng cookie. Nick có thể bị khóa.' },
          ] as const"
          :key="m.id"
          type="button"
          role="radio"
          :aria-checked="draft.mode === m.id"
          class="rounded-xl border p-3 text-left transition"
          :class="
            draft.mode === m.id
              ? m.id === 'auto'
                ? 'border-amber-500/60 bg-amber-500/10'
                : 'border-emerald-500/60 bg-emerald-500/10'
              : 'border-slate-700 hover:bg-slate-800/60'
          "
          @click="draft.mode = m.id"
        >
          <span class="block text-xs font-bold text-white">{{ m.label }}</span>
          <span class="mt-0.5 block text-[11px] leading-relaxed text-slate-400">{{ m.text }}</span>
        </button>
      </div>

      <label v-if="auto" class="block text-xs font-medium text-slate-300">
        Ai xem được bài
        <select
          v-model="draft.audience"
          class="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm"
        >
          <option v-for="a in AUDIENCES" :key="a.id" :value="a.id">{{ a.label }}</option>
        </select>
      </label>

      <div>
        <div class="grid grid-cols-2 gap-1 rounded-xl bg-slate-950/80 p-1 text-xs font-semibold" role="group" aria-label="Thời điểm đăng">
          <button
            v-for="o in [
              { on: false, label: 'Ngay bây giờ' },
              { on: true, label: 'Hẹn giờ' },
            ]"
            :key="o.label"
            type="button"
            class="rounded-lg py-2 transition"
            :class="draft.scheduleOn === o.on ? 'bg-slate-800 text-white shadow' : 'text-slate-400 hover:text-slate-200'"
            :aria-pressed="draft.scheduleOn === o.on"
            @click="setSchedule(o.on)"
          >
            {{ o.label }}
          </button>
        </div>
        <DateTimeInput24
          v-if="draft.scheduleOn"
          v-model="draft.scheduleAt"
          class="mt-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 lg:text-sm"
        />
      </div>
    </fieldset>

    <button
      type="button"
      :disabled="Boolean(missing) || store.sending || store.uploading"
      class="mt-3.5 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
      @click="submit"
    >
      <Loader2 v-if="store.sending" class="h-4 w-4 animate-spin" />
      <Send v-else class="h-4 w-4" />
      {{ submitLabel }}
    </button>
    <p class="mt-2 text-center text-xs text-slate-400">
      {{
        missing ||
        (auto
          ? 'Mỗi nick tối đa 5 bài trong 24 giờ, cách nhau ít nhất 30 phút.'
          : '') ||
        (draft.scheduleOn ? 'Điện thoại chạy worker phải bật lúc tới giờ.' : '')
      }}
    </p>
  </section>
</template>
