<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import ActorFace from '@/components/facebook/groupposts/ActorFace.vue';
import PostRunScreen from '@/components/posting/PostRunScreen.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useCommentRunsStore } from '@/stores/commentRuns';
import { useConfirmStore } from '@/stores/confirm';
import {
  commentJobUrl,
  commentRunRows,
  commentRunView,
  type CommentRun,
} from '@/utils/commentRunApi';
import type { PostRow, PostRunLabels } from '@/utils/postView';

/** Một đợt bình luận dạo: tiến độ, kết quả từng bài, tạm dừng, chạy tiếp, thử lại, dừng hẳn */
const props = defineProps<{ run: CommentRun }>();
const emit = defineEmits<{ back: []; copy: [] }>();
const store = useCommentRunsStore();
const auth = useAuthStore();
const confirm = useConfirmStore();

const now = ref(Date.now());
let clock = 0;
onMounted(() => (clock = window.setInterval(() => (now.value = Date.now()), 1000)));
onBeforeUnmount(() => window.clearInterval(clock));

const detail = computed(() => (store.detail?.id === props.run.id ? store.detail : null));
const view = computed(() => commentRunView(props.run, now.value));
const rows = computed(() =>
  detail.value ? commentRunRows(detail.value, store.history, store.reactHistory) : []
);
const actorName = (key: string): string =>
  props.run.actors.find((a) => a.key === key)?.name || 'Nick đã gỡ';

const labels = computed<PostRunLabels>(() => {
  const reactOnly = props.run.interact === 'react';
  return {
    sent: reactOnly ? 'Đã thả cảm xúc' : 'Đã bình luận',
    sending: 'Đang gửi',
    resume: 'Chạy tiếp',
    retry: 'Thử lại',
    retryAll: (n) => `Thử lại ${n} lượt lỗi`,
    stop: 'Dừng hẳn, bỏ lượt chưa gửi',
    copy: 'Soạn đợt mới giống vậy',
    aside: reactOnly ? 'Cảm xúc' : 'Câu bình luận',
    panelPost: reactOnly ? 'Cảm xúc' : 'Câu bình luận',
    viewPost: reactOnly ? 'Xem cảm xúc đã chọn' : 'Xem câu đã soạn',
    unit: 'lượt',
    search: 'Tìm bài, nick hoặc lý do lỗi',
    empty: 'Không có lượt nào.',
  };
});

async function act(action: 'pause' | 'resume' | 'stop' | 'delete'): Promise<void> {
  if (action === 'stop' || (action === 'delete' && props.run.state !== 'done')) {
    const ok = await confirm.ask({
      title: action === 'stop' ? 'Dừng hẳn đợt này?' : 'Xoá đợt này?',
      message: `Còn ${props.run.count.waiting} lượt chưa gửi sẽ bị bỏ. Tương tác đã gửi trên Facebook vẫn còn nguyên.`,
      confirmText: action === 'stop' ? 'Dừng hẳn' : 'Xoá',
      variant: 'danger',
    });
    if (!ok) return;
  }
  if ((await store.control(props.run.id, action)) && action === 'delete') emit('back');
}

async function retry(row?: PostRow): Promise<void> {
  await store.control(props.run.id, 'retry', row?.id || '');
}

function openRow(row: PostRow): void {
  const job = detail.value?.jobs.find((j) => j.id === row.id);
  if (job && detail.value) window.open(commentJobUrl(detail.value, job), '_blank', 'noopener');
}

const fileUrl = (filename: string): string => buildUploadedMediaUrl(filename, auth.idToken || '');
</script>

<template>
  <PostRunScreen
    :run="view"
    :rows="rows"
    :loading="!detail"
    :now="now"
    :busy="store.acting"
    :nick-name="actorName"
    :labels="labels"
    @back="emit('back')"
    @act="act"
    @retry="retry"
    @open="openRow"
    @copy="emit('copy')"
  >
    <template #face="{ row }">
      <ActorFace :actor="row.account" :name="actorName(row.account)" size="rail" />
    </template>
    <template #nick="{ id }">
      <ActorFace :actor="id" :name="actorName(id)" size="rail" />
    </template>
    <template #preview>
      <div class="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 pb-4">
        <template v-if="detail?.lines.length">
          <div
            v-for="(ln, i) in detail.lines"
            :key="i"
            class="rounded-xl bg-[#0e1621] p-2.5 text-[13px] text-[#c3cfda]"
          >
            <div class="flex flex-wrap items-center gap-1.5">
              <p class="text-xs font-bold text-(--chat-tick)">Câu {{ i + 1 }}</p>
              <span
                v-if="ln.actors?.length"
                class="rounded-full bg-white/8 px-2 py-0.5 text-[11px] text-[#dbe7f3]"
              >
                {{ ln.actors.map((k) => actorName(k)).join(', ') }}
              </span>
            </div>
            <p v-if="ln.text" class="mt-1 break-words whitespace-pre-wrap">{{ ln.text }}</p>
            <img
              v-if="ln.file"
              :src="fileUrl(ln.file.filename)"
              :alt="ln.file.name"
              class="mt-2 max-h-28 rounded-lg object-cover"
            />
          </div>
        </template>
        <p
          v-else-if="detail && detail.interact === 'react'"
          class="py-6 text-center text-xs text-[#93a3b4]"
        >
          Đợt này chỉ thả cảm xúc, không bình luận chữ.
        </p>
        <p v-else class="py-6 text-center text-xs text-[#93a3b4]">Đang tải nội dung</p>
      </div>
    </template>
  </PostRunScreen>
</template>
