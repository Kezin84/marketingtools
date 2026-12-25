<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Forward, Loader2, X } from 'lucide-vue-next';
import ZaloGroupChooser from '@/components/zalo/ZaloGroupChooser.vue';
import { useToastStore } from '@/stores/toast';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import type { MessengerMessage } from '@/utils/messengerApi';
import { longestSpin } from '@/utils/spintax';
import type { ZaloPostGroup } from '@/utils/zaloApi';

/** Chia sẻ một tin trong khung chat vào nhiều nhóm. Worker gửi lần lượt nên đóng web cũng không sao. */
const props = defineProps<{ account: string; chat: string; message: MessengerMessage }>();
const emit = defineEmits<{ close: [] }>();

const MAX_TEXT = 2000;
const GAPS = [
  { label: '5 - 15 giây', min: 5, max: 15 },
  { label: '30 - 90 giây', min: 30, max: 90 },
  { label: '2 - 5 phút', min: 120, max: 300 },
];
const KIND: Partial<Record<MessengerMessage['kind'], string>> = { image: 'Ảnh', video: 'Video', file: 'Tệp' };

const store = useZaloPostsStore();
const toast = useToastStore();
const router = useRouter();
const text = ref(props.message.text);
const picked = ref<ZaloPostGroup[]>([]);
const gapAt = ref(0);
const sending = ref(false);
const error = ref('');

const isText = computed(() => props.message.kind === 'text');
const problem = computed(() => {
  if (isText.value && !text.value.trim()) return 'Chưa có nội dung';
  const over = longestSpin(text.value).length;
  if (over > MAX_TEXT) return `Nội dung dài ${over}/${MAX_TEXT} ký tự`;
  return picked.value.length ? '' : 'Chọn nhóm để chia sẻ';
});
const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function submit(): Promise<void> {
  if (problem.value || sending.value) return;
  sending.value = true;
  error.value = '';
  try {
    const n = picked.value.length;
    await store.save({
      kind: 'share',
      html: escape(text.value.trim()),
      files: [],
      targets: picked.value,
      minSec: GAPS[gapAt.value].min,
      maxSec: GAPS[gapAt.value].max,
      startAt: 0,
      repeat: { kind: 'none' },
      ...(isText.value ? {} : { from: { id: props.account, chat: props.chat, message: props.message.id } }),
    });
    toast.success(`Đang chia sẻ vào ${n} nhóm, xem tiến độ ở Soạn & Đăng bài`);
    emit('close');
  } catch (err) {
    error.value =
      err instanceof WorkerOutdatedError
        ? 'Worker trên điện thoại chưa có phần này. Cài bản worker mới rồi thử lại.'
        : (err as Error).message;
  } finally {
    sending.value = false;
  }
}
function openPosts(): void {
  emit('close');
  void router.push('/zalo/posts?tab=list');
}
const onKey = (e: KeyboardEvent): void => {
  if (e.key === 'Escape' && !sending.value) emit('close');
};
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/65 sm:items-center sm:p-4"
      @click.self="!sending && emit('close')"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Chia sẻ vào nhiều nhóm"
        class="flex h-[90dvh] w-full max-w-lg flex-col rounded-t-3xl border border-slate-700 bg-slate-900 text-sm text-slate-200 sm:h-[min(760px,90dvh)] sm:rounded-3xl"
      >
        <header class="flex items-center gap-2 px-4 pt-4 pb-3">
          <Forward class="h-4 w-4 text-sky-400" />
          <h2 class="flex-1 font-bold text-white">Chia sẻ vào nhiều nhóm</h2>
          <button
            type="button"
            aria-label="Đóng"
            :disabled="sending"
            class="cursor-pointer rounded-full p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </header>

        <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-3">
          <div class="flex shrink-0 gap-3">
            <img
              v-if="message.kind === 'image' && message.media"
              :src="message.media"
              alt="Ảnh sẽ chia sẻ"
              referrerpolicy="no-referrer"
              class="h-20 w-20 shrink-0 rounded-xl bg-slate-950 object-cover"
            />
            <p
              v-else-if="!isText"
              class="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-slate-950 p-1.5 text-center text-xs break-all text-slate-300"
            >
              <span class="line-clamp-3">{{ message.fileName || KIND[message.kind] }}</span>
            </p>
            <textarea
              v-model="text"
              data-spin="many"
              :data-spin-max="MAX_TEXT"
              rows="3"
              :placeholder="isText ? 'Nội dung' : 'Viết thêm vài chữ, bỏ trống cũng được'"
              aria-label="Nội dung chia sẻ"
              class="h-20 min-w-0 flex-1 resize-none rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm"
            />
          </div>
          <ZaloGroupChooser v-model="picked" :account="account" :except="chat" class="min-h-72 flex-1" />
        </div>

        <footer
          class="space-y-3 border-t border-slate-800 p-4"
          style="padding-bottom: max(1rem, env(safe-area-inset-bottom))"
        >
          <p v-if="error" role="alert" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">{{ error }}</p>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
            <span class="text-slate-400">Mỗi nhóm cách nhau</span>
            <div role="group" aria-label="Giãn cách" class="flex gap-0.5">
              <button
                v-for="(g, i) in GAPS"
                :key="g.label"
                type="button"
                :aria-pressed="gapAt === i"
                class="cursor-pointer rounded-lg px-2.5 py-1.5 font-semibold transition"
                :class="gapAt === i ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'"
                @click="gapAt = i"
              >
                {{ g.label }}
              </button>
            </div>
          </div>
          <div class="flex items-center gap-3">
            <button
              type="button"
              :disabled="Boolean(problem) || sending"
              class="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 font-semibold text-white transition hover:bg-blue-500 disabled:cursor-default disabled:opacity-50"
              @click="submit"
            >
              <Loader2 v-if="sending" class="h-4 w-4 animate-spin" />
              <Forward v-else class="h-4 w-4" />
              {{ picked.length ? `Chia sẻ vào ${picked.length} nhóm` : 'Chia sẻ' }}
            </button>
            <p v-if="problem" class="text-xs text-slate-400">{{ problem }}</p>
            <button
              type="button"
              class="ml-auto cursor-pointer text-xs font-semibold text-sky-300 hover:text-sky-200"
              @click="openPosts"
            >
              Xem tiến độ
            </button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>
