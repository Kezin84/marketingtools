<script setup lang="ts">
import { computed } from 'vue';
import { X } from 'lucide-vue-next';
import type { PostExtras } from '@/utils/facebookApi';
import { feelingOf } from '@/utils/postExtras';

/** Những gì đang gắn vào bài, bấm để bỏ. Trang được gắn thẻ nằm ngay trong chữ nên không có ở đây. */
const props = defineProps<{ nicks: Array<{ id: string; name: string }> }>();
const extras = defineModel<PostExtras>({ required: true });
const friends = defineModel<Record<string, PostExtras['tags']>>('friends', { required: true });

const chips = computed(() => {
  const { feeling, place } = extras.value;
  const f = feelingOf(feeling);
  const set = (next: Partial<PostExtras>) => () => (extras.value = { ...extras.value, ...next });
  return [
    ...(f ? [{ key: 'feeling', text: `${f.emoji} ${f.label}`, off: set({ feeling: '' }) }] : []),
    ...(place ? [{ key: 'place', text: `📍 ${place.name}`, off: set({ place: null }) }] : []),
    ...props.nicks.flatMap((n) =>
      (friends.value[n.id] || []).map((t) => ({
        key: `${n.id}|${t.id}`,
        text: `👤 ${t.name}${props.nicks.length > 1 ? `, bạn của ${n.name}` : ''}`,
        off: () =>
          (friends.value = {
            ...friends.value,
            [n.id]: friends.value[n.id]!.filter((x) => x.id !== t.id),
          }),
      }))
    ),
  ];
});
</script>

<template>
  <div v-if="chips.length" class="flex flex-wrap gap-1.5">
    <button
      v-for="c in chips"
      :key="c.key"
      type="button"
      class="chip max-w-full"
      :aria-label="`Bỏ ${c.text}`"
      @click="c.off()"
    >
      <span class="truncate">{{ c.text }}</span><X class="h-3.5 w-3.5 shrink-0" />
    </button>
  </div>
</template>
