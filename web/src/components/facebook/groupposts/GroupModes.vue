<script setup lang="ts">
import { computed } from 'vue';
import { ArrowRight, House } from 'lucide-vue-next';
import { GROUP_MODES, POST_COLORS, type GroupMode } from '@/utils/groupPlan';

/** Bốn cách chia bài vào nhóm, mỗi cách có hình minh hoạ bằng màu của từng bài */
const props = defineProps<{ posts: number; width: number }>();
const mode = defineModel<GroupMode>({ required: true });
const color = (i: number): string => POST_COLORS[i % Math.max(1, props.posts)]!;
/** Số hàng vẽ trong hình, nhiều bài quá thì vẽ ba hàng cho gọn */
const rows = computed(() => Math.min(3, props.posts));
</script>

<template>
  <div
    role="radiogroup"
    aria-label="Chia bài vào nhóm thế nào"
    class="grid gap-2.5"
    :class="width >= 560 ? 'grid-cols-4' : 'grid-cols-2'"
  >
    <button
      v-for="m in GROUP_MODES"
      :key="m.id"
      type="button"
      role="radio"
      :aria-checked="mode === m.id"
      class="min-w-0 cursor-pointer rounded-xl px-3 pt-3 pb-2.5 text-left ring-inset focus-visible:outline-2 focus-visible:outline-(--chat-tick)"
      :class="
        mode === m.id
          ? 'bg-(--chat-own) ring-[1.5px] ring-(--chat-tick)'
          : 'bg-[#0e1621] hover:bg-[#121d2a]'
      "
      @click="mode = m.id"
    >
      <span aria-hidden="true" class="flex h-9 flex-col justify-center gap-1 overflow-hidden">
        <template v-if="m.id === 'each'">
          <span v-for="r in rows" :key="r" class="flex gap-2">
            <i v-for="n in 5" :key="n" class="dot" :style="{ backgroundColor: color(r - 1) }" />
          </span>
        </template>
        <span v-else-if="m.id === 'split'" class="flex gap-1.5">
          <i
            v-for="n in 6"
            :key="n"
            class="dot is-big"
            :style="{ backgroundColor: color(n - 1) }"
          />
        </span>
        <template v-else-if="m.id === 'cross'">
          <span v-for="r in 2" :key="r" class="flex items-center gap-1">
            <i class="dot is-big" :style="{ backgroundColor: color(r - 1) }" />
            <i
              v-for="n in 9"
              :key="n"
              class="dot is-small"
              :style="{ backgroundColor: color(r - 1) }"
            />
          </span>
        </template>
        <span v-else class="flex items-center gap-1.5 text-white">
          <House class="h-4.5 w-4.5 shrink-0" />
          <ArrowRight class="h-3.5 w-3.5 shrink-0 text-[#93a3b4]" />
          <i
            v-for="n in 4"
            :key="n"
            class="dot is-big"
            :style="{ backgroundColor: color(n - 1) }"
          />
        </span>
      </span>
      <b class="mt-1.5 block text-white">{{ m.name }}</b>
      <span
        class="mt-0.5 block text-[12.5px] leading-snug"
        :class="mode === m.id ? 'text-[#dbe7f3]' : 'text-[#93a3b4]'"
        >{{ m.sub }}</span
      >
    </button>
  </div>
</template>

<style scoped>
.dot {
  width: 9px;
  height: 9px;
  flex: none;
  border-radius: 9999px;
}
.dot.is-big {
  width: 12px;
  height: 12px;
}
.dot.is-small {
  width: 6px;
  height: 6px;
}
</style>
