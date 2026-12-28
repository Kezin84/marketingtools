<script setup lang="ts">
import { computed } from 'vue';
import { X } from 'lucide-vue-next';
import type { PostExtras } from '@/utils/facebookApi';
import { feelingOf } from '@/utils/postExtras';

/** Những gì đang gắn vào bài, bấm để bỏ. */
const props = defineProps<{
  /** Trang gắn thẻ ngay trong chữ nên không hiện ở đây */
  hideTags?: boolean;
}>();
const extras = defineModel<PostExtras>({ required: true });

const chips = computed(() => {
  const { feeling, place, tags } = extras.value;
  const f = feelingOf(feeling);
  return [
    ...(f ? [{ key: 'feeling', text: `${f.emoji} ${f.label}`, next: { feeling: '' } }] : []),
    ...(place ? [{ key: 'place', text: `📍 ${place.name}`, next: { place: null } }] : []),
    ...(props.hideTags
      ? []
      : tags.map((t) => ({
          key: t.id,
          text: `👤 ${t.name}`,
          next: { tags: tags.filter((x) => x.id !== t.id) },
        }))),
  ];
});
</script>

<template>
  <div v-if="chips.length" class="flex flex-wrap gap-1.5 pb-2">
    <button
      v-for="c in chips"
      :key="c.key"
      type="button"
      class="chip max-w-full"
      :aria-label="`Bỏ ${c.text}`"
      @click="extras = { ...extras, ...c.next }"
    >
      <span class="truncate">{{ c.text }}</span><X class="h-3.5 w-3.5 shrink-0" />
    </button>
  </div>
</template>
