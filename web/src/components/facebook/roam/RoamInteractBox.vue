<script setup lang="ts">
import { computed } from 'vue';
import { Plus } from 'lucide-vue-next';
import ActorFace from '@/components/facebook/groupposts/ActorFace.vue';
import RoamLineEditor, {
  type RoamActorOption,
} from '@/components/facebook/roam/RoamLineEditor.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import type { RoamDraftLine } from '@/stores/commentRuns';
import {
  APP_REACTIONS,
  lineIndicesForActor,
  prepareLinesForSend,
  ROAM_LIMITS,
  type InteractMode,
  type ReactionKind,
} from '@/utils/commentRunApi';

/** Bước 3 dùng chung cho cả Dán link và Chọn nhóm: chọn việc làm, loại cảm xúc và câu xoay vòng. */
const props = defineProps<{
  step?: number;
  width: number;
  kho: string[];
  actors: RoamActorOption[];
  uploadingLine: string;
}>();
const interact = defineModel<InteractMode>('interact', { required: true });
const reactions = defineModel<ReactionKind[]>('reactions', { required: true });
const lines = defineModel<RoamDraftLine[]>('lines', { required: true });
const emit = defineEmits<{
  addLine: [];
  removeLine: [id: string];
  uploadLine: [id: string, files: File[]];
}>();

const MODES = [
  { id: 'comment', label: 'Chỉ bình luận' },
  { id: 'react', label: 'Chỉ thả cảm xúc' },
  { id: 'both', label: 'Cả hai' },
];

const modeVal = computed({
  get: () => interact.value as string,
  set: (v: string) => (interact.value = v as InteractMode),
});

const showReact = computed(() => interact.value === 'react' || interact.value === 'both');
const showComment = computed(() => interact.value === 'comment' || interact.value === 'both');

const hasCustomActors = computed(() => lines.value.some((l) => (l.actors?.length || 0) > 0));
const actorSummary = computed(() => {
  if (!hasCustomActors.value || !props.actors.length) return [];
  const filled = lines.value.filter((l) => Boolean(l.text.trim() || l.file));
  const usable = prepareLinesForSend(
    filled,
    props.actors.map((a) => a.key)
  );
  return props.actors.map((a) => ({
    ...a,
    count: lineIndicesForActor(usable, a.key).length,
  }));
});

function toggleReaction(id: ReactionKind): void {
  const cur = reactions.value;
  if (cur.includes(id)) {
    if (cur.length <= 1) return; // Luôn giữ ít nhất một loại cảm xúc
    reactions.value = cur.filter((x) => x !== id);
  } else {
    reactions.value = [...cur, id];
  }
}

function updateLine(idx: number, val: RoamDraftLine): void {
  lines.value = lines.value.map((item, i) => (i === idx ? val : item));
}
</script>

<template>
  <BulkStep
    :n="step ?? 3"
    title="Nội dung và tương tác"
    sub="Chọn bình luận, thả cảm xúc hoặc cả hai; điện thoại xoay vòng câu bạn viết sẵn"
  >
    <template #end>
      <SegTabs
        v-model="modeVal"
        fit
        scroll
        label="Kiểu tương tác"
        :tabs="MODES"
        :class="width >= 480 ? '' : 'w-full'"
      />
    </template>

    <div v-if="showReact" class="space-y-2 rounded-[13px] bg-[#0e1621] p-3">
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="mr-1 text-xs font-semibold text-[#93a3b4]">Chọn ngẫu nhiên từ:</span>
        <button
          v-for="r in APP_REACTIONS"
          :key="r.id"
          type="button"
          class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold transition"
          :class="
            reactions.includes(r.id)
              ? 'border-(--chat-tick)/35 bg-(--chat-own) text-white'
              : 'border-transparent bg-[#17212b] text-[#c3cfda] hover:bg-[#1f2c3a] hover:text-white'
          "
          :aria-pressed="reactions.includes(r.id)"
          @click="toggleReaction(r.id)"
        >
          <span>{{ r.icon }}</span> {{ r.label }}
        </button>
      </div>
      <p class="text-xs text-[#93a3b4]">
        Cảm xúc tính giới hạn riêng (tối đa 20 lượt mỗi nick một ngày). Nếu chọn Cả hai, điện thoại
        thả cảm xúc trước, nghỉ vài giây rồi mới bình luận.
      </p>
    </div>

    <template v-if="showComment">
      <ul class="space-y-2.5">
        <RoamLineEditor
          v-for="(ln, idx) in lines"
          :key="ln.id"
          :model-value="ln"
          :index="idx"
          :kho="kho"
          :actors="actors"
          :uploading="uploadingLine === ln.id"
          :can-remove="lines.length > 1"
          @update:model-value="updateLine(idx, $event)"
          @upload="emit('uploadLine', ln.id, $event)"
          @remove="emit('removeLine', ln.id)"
        />
      </ul>
      <div
        v-if="actorSummary.length"
        class="flex flex-wrap items-center gap-1.5 rounded-xl bg-[#0e1621] px-3 py-2 text-xs"
      >
        <span class="font-semibold text-[#93a3b4]">Mỗi tài khoản:</span>
        <span
          v-for="item in actorSummary"
          :key="item.key"
          class="inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 font-semibold"
          :class="
            item.count === 0
              ? 'border-[#ffd685]/40 bg-[#8a5d10]/30 text-[#ffd685]'
              : 'border-white/8 bg-[#17212b] text-[#dbe7f3]'
          "
        >
          <ActorFace :actor="item.key" :name="item.name" size="badge" />
          <span class="truncate">{{ item.name }}:</span>
          <span class="shrink-0">{{ item.count ? `${item.count} câu` : 'chưa có câu' }}</span>
        </span>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <button
          v-if="lines.length < ROAM_LIMITS.maxLines"
          type="button"
          class="pbtn !min-h-8 !rounded-[10px] !px-3 !text-[12.5px]"
          @click="emit('addLine')"
        >
          <Plus class="h-3.5 w-3.5" /> Thêm câu xoay vòng
        </button>
        <span class="text-xs text-[#93a3b4]">
          AI chỉ viết lại câu bạn nhập cho khác chữ, không tự nghĩ câu theo bài.
        </span>
      </div>
    </template>
  </BulkStep>
</template>
