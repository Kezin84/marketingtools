<script setup lang="ts">
import { computed } from 'vue';
import TelegramMediaGrid, { type MediaGridItem } from '@/components/common/TelegramMediaGrid.vue';
import StageBubble from '@/components/page/StageBubble.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import type { MediaAttachment } from '@/types';
import { expandSpin } from '@/utils/spintax';
import { renderTelegramHtmlSafe } from '@/utils/telegramFormat';

/** Bài viết hoặc tin nhắn của mình, vẽ đúng như bong bóng trong khung chat. */
const props = withDefaults(
  defineProps<{
    html: string;
    files?: MediaAttachment[];
    /** Ảnh nằm dưới chữ */
    invert?: boolean;
    time?: string;
    tag?: string;
    name?: string;
    on?: boolean;
    press?: boolean;
    /** Nhóm nhận bài, thay cho {group_name} */
    group?: string;
  }>(),
  { files: () => [], time: '', tag: '', name: '', group: 'Tên nhóm' }
);
defineSlots<{ avatar?(): unknown; default?(): unknown }>();
const auth = useAuthStore();
const media = computed<MediaGridItem[]>(() =>
  props.files
    .filter((f) => f.kind !== 'document')
    .map((f) => ({
      id: f.id,
      src: buildUploadedMediaUrl(f.filename, auth.idToken),
      kind: f.kind,
      alt: f.originalName,
      spoiler: f.spoiler,
    }))
);
const docs = computed(() => props.files.filter((f) => f.kind === 'document'));
const today = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const safe = computed(() =>
  renderTelegramHtmlSafe(
    expandSpin(props.html || '', { html: true, pick: () => 0 })
      .replace(/\{group_name\}/gi, props.group)
      .replace(/\{date\}/gi, today.format(new Date()))
  )
);
function onClick(e: MouseEvent): void {
  (e.target as HTMLElement | null)?.closest('.tg-spoiler')?.classList.toggle('revealed');
}
</script>

<template>
  <StageBubble :time="time" :tag="tag" :name="name" :on="on" :press="press">
    <template v-if="$slots.avatar" #avatar><slot name="avatar" /></template>
    <template v-if="media.length && !invert" #media>
      <TelegramMediaGrid :items="media" :inline-single-video="false" class="min-w-64" />
    </template>
    <p v-for="d in docs" :key="d.id" class="mb-1 truncate font-semibold">📎 {{ d.originalName }}</p>
    <!-- eslint-disable-next-line vue/no-v-html -->
    <div v-if="safe" class="tg-html" @click="onClick" v-html="safe" />
    <TelegramMediaGrid
      v-if="media.length && invert"
      :items="media"
      :inline-single-video="false"
      class="mt-2 min-w-64"
    />
    <slot />
  </StageBubble>
</template>
