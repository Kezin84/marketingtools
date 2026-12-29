<script setup lang="ts">
import { computed } from 'vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import ActorFace from '@/components/facebook/groupposts/ActorFace.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { timeAgo } from '@/utils/clock';
import { APP_REACTIONS, type InteractMode, type ReactionKind } from '@/utils/commentRunApi';
import { expandSpin } from '@/utils/spintax';

/** Khung xem trước bình luận và cảm xúc dưới một bài viết Facebook ở cột phải */
const props = withDefaults(
  defineProps<{
    placeName: string;
    authorName: string;
    createdAt: number;
    snippet: string;
    actorKey: string;
    actorName: string;
    interact?: InteractMode;
    reactions?: ReactionKind[];
    commentText: string;
    photoFilename?: string;
  }>(),
  { interact: 'comment', reactions: () => ['like', 'love'] }
);

const auth = useAuthStore();
const shownText = computed(() => expandSpin(props.commentText, { pick: () => 0 }).trim());
const photoUrl = computed(() =>
  props.photoFilename ? buildUploadedMediaUrl(props.photoFilename, auth.idToken || '') : ''
);
const postMeta = computed(() => {
  const parts = [props.authorName, props.createdAt ? timeAgo(props.createdAt) : ''].filter(Boolean);
  return parts.join(', ');
});
const showReact = computed(() => props.interact === 'react' || props.interact === 'both');
const showComment = computed(() => props.interact === 'comment' || props.interact === 'both');
const reactObj = computed(
  () => APP_REACTIONS.find((r) => r.id === props.reactions[0]) || APP_REACTIONS[0]!
);
</script>

<template>
  <article class="space-y-2.5 rounded-2xl border border-white/8 bg-[#17212b] p-3">
    <div class="flex items-center gap-2.5">
      <FacebookAvatar :name="authorName || placeName || 'F'" size="sm" />
      <div class="min-w-0 flex-1">
        <p class="truncate text-[13px] font-bold text-white">
          {{ placeName || 'Bài trên Facebook' }}
        </p>
        <p v-if="postMeta" class="truncate text-[11.5px] text-[#93a3b4]">{{ postMeta }}</p>
      </div>
    </div>
    <p class="line-clamp-3 text-[13px] leading-relaxed break-words text-[#c3cfda]">
      {{ snippet || 'Bài viết không có chữ mở đầu.' }}
    </p>
    <div
      class="flex items-center justify-between border-y border-white/8 py-1.5 text-xs text-[#93a3b4]"
    >
      <span
        v-if="showReact"
        class="inline-flex items-center gap-1 font-semibold text-(--chat-tick)"
      >
        {{ reactObj.icon }} {{ reactObj.label }}
      </span>
      <span v-else>Thích</span>
      <span :class="showComment ? 'font-semibold text-(--chat-tick)' : ''">Bình luận</span>
      <span>Chia sẻ</span>
    </div>
    <div v-if="showComment" class="flex items-start gap-2">
      <ActorFace v-if="actorKey" :actor="actorKey" :name="actorName" size="sm" />
      <FacebookAvatar v-else :name="actorName || 'N'" size="sm" />
      <div class="min-w-0 flex-1 rounded-2xl bg-[#1f2c3a] px-3 py-2">
        <p class="truncate text-[12.5px] font-bold text-white">
          {{ actorName || 'Chưa chọn nick' }}
        </p>
        <p class="mt-0.5 text-[13px] leading-snug break-words whitespace-pre-wrap text-[#eef3f7]">
          {{ shownText || (photoUrl ? '(Chỉ gửi ảnh)' : 'Chưa nhập câu bình luận') }}
        </p>
        <img
          v-if="photoUrl"
          :src="photoUrl"
          alt="Ảnh bình luận"
          class="mt-2 max-h-36 max-w-full rounded-xl object-cover"
        />
      </div>
    </div>
    <p v-else class="py-1 text-center text-xs text-[#93a3b4]">
      Đợt này chỉ thả cảm xúc, không bình luận chữ.
    </p>
  </article>
</template>
