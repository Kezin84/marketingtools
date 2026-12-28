<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Forward, Loader2, RefreshCw } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import ZaloGroupRows from '@/components/zalo/ZaloGroupRows.vue';
import { useToastStore } from '@/stores/toast';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import type { MessengerMessage } from '@/utils/messengerApi';
import { longestSpin } from '@/utils/spintax';
import type { ZaloPostGroup } from '@/utils/zaloApi';
import { useZaloGroupPick } from '@/utils/zaloGroupPick';

/** Chia sẻ một tin trong khung chat vào nhiều nhóm. Worker gửi lần lượt nên đóng web cũng không sao. */
const props = defineProps<{ account: string; chat: string; message: MessengerMessage }>();
const emit = defineEmits<{ close: [] }>();

const MAX_TEXT = 2000;
const GAPS = [
  { label: '5 đến 15 giây', min: 5, max: 15 },
  { label: '30 đến 90 giây', min: 30, max: 90 },
  { label: '2 đến 5 phút', min: 120, max: 300 },
];
const KIND: Partial<Record<MessengerMessage['kind'], string>> = {
  image: 'Ảnh',
  video: 'Video',
  file: 'Tệp',
};

const store = useZaloPostsStore();
const toast = useToastStore();
const router = useRouter();
const text = ref(props.message.text);
const picked = ref<ZaloPostGroup[]>([]);
const groups = useZaloGroupPick(
  () => props.account,
  picked,
  () => props.chat
);
const { search, adminOnly, shown, allOn, source } = groups;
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
const escape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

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
      ...(isText.value
        ? {}
        : { from: { id: props.account, chat: props.chat, message: props.message.id } }),
    });
    toast.success(`Đang chia sẻ vào ${n} nhóm, xem tiến độ ở Đăng bài`);
    emit('close');
  } catch (err) {
    error.value =
      err instanceof WorkerOutdatedError
        ? 'Điện thoại chưa có phần này. Cài bản mới trên điện thoại rồi thử lại.'
        : (err as Error).message;
  } finally {
    sending.value = false;
  }
}
function openPosts(): void {
  emit('close');
  void router.push('/zalo/posts?tab=live');
}
</script>

<template>
  <PageDialog
    title="Chia sẻ vào nhiều nhóm"
    :sub="picked.length ? `Đã chọn ${picked.length} nhóm` : 'Chọn nhóm bên dưới'"
    wide
    @close="!sending && emit('close')"
  >
    <template #actions>
      <button type="button" class="chip" @click="openPosts">Xem tiến độ</button>
    </template>
    <div class="space-y-3">
      <div class="flex gap-3">
        <img
          v-if="message.kind === 'image' && message.media"
          :src="message.media"
          alt="Ảnh sẽ chia sẻ"
          referrerpolicy="no-referrer"
          class="h-20 w-20 shrink-0 rounded-xl bg-[#0e1621] object-cover"
        />
        <p
          v-else-if="!isText"
          class="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-[#0e1621] p-1.5 text-center text-xs break-all text-slate-300"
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
          class="field h-20 min-w-0 flex-1 resize-none"
        />
      </div>
      <input
        v-model="search"
        type="search"
        placeholder="Tìm nhóm"
        aria-label="Tìm nhóm"
        class="field"
      />
      <div class="flex flex-wrap gap-1.5">
        <button type="button" class="chip" :disabled="!shown.length" @click="groups.toggleAll">
          {{ allOn ? 'Bỏ chọn hết' : shown.length ? `Chọn hết ${shown.length} nhóm` : 'Chọn hết' }}
        </button>
        <button
          type="button"
          class="chip"
          :class="adminOnly ? 'is-on' : ''"
          :aria-pressed="adminOnly"
          @click="adminOnly = !adminOnly"
        >
          Mình quản lý
        </button>
        <button type="button" class="chip" :disabled="source?.loading" @click="groups.reload">
          <RefreshCw class="h-3.5 w-3.5" :class="source?.loading ? 'animate-spin' : ''" /> Tải lại
        </button>
      </div>
      <div class="-mx-2 h-[38dvh] space-y-0.5 overflow-y-auto px-2">
        <ZaloGroupRows :pick="groups" />
      </div>
    </div>
    <template #foot>
      <p
        v-if="error"
        role="alert"
        class="mb-3 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[13px] text-[#ffb4a8]"
      >
        {{ error }}
      </p>
      <div
        role="group"
        aria-label="Nghỉ giữa hai nhóm"
        class="mb-3 flex flex-wrap items-center gap-1.5"
      >
        <span class="mr-1 text-[13px] text-[#93a3b4]">Nghỉ giữa hai nhóm</span>
        <button
          v-for="(g, i) in GAPS"
          :key="g.label"
          type="button"
          class="chip"
          :class="gapAt === i ? 'is-on' : ''"
          :aria-pressed="gapAt === i"
          @click="gapAt = i"
        >
          {{ g.label }}
        </button>
      </div>
      <button
        type="button"
        class="pbtn is-main w-full"
        :disabled="Boolean(problem) || sending"
        @click="submit"
      >
        <Loader2 v-if="sending" class="h-4 w-4 animate-spin" />
        <Forward v-else class="h-4 w-4" />
        {{ sending ? 'Đang chia sẻ' : problem || `Chia sẻ vào ${picked.length} nhóm` }}
      </button>
    </template>
  </PageDialog>
</template>
