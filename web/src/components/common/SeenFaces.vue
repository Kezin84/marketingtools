<script setup lang="ts">
import { computed } from 'vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { seenText, type Viewer } from '@/utils/viewers';

/** Ảnh những người đã xem tin của mình, xếp chồng nhẹ lên nhau */
const props = withDefaults(defineProps<{ viewers: Viewer[]; count?: number; max?: number }>(), {
  count: 0,
  max: 3,
});

const total = computed(() => Math.max(props.count, props.viewers.length));
const shown = computed(() => props.viewers.slice(0, props.max));
const text = computed(() => seenText(props.viewers, total.value));
</script>

<template>
  <span
    role="img"
    class="seen-faces flex shrink-0 items-center"
    :title="text"
    :aria-label="text"
  >
    <span class="flex items-center -space-x-1">
      <template v-for="v in shown" :key="v.id">
        <TelegramAvatar
          v-if="v.telegram"
          :account-id="v.telegram.account"
          :entity-id="v.id"
          :has-photo="v.telegram.hasPhoto"
          :name="v.name"
          fallback-color="#475569"
          size="xxs"
          class="!h-[18px] !w-[18px] ring-1 ring-(--row-bg,#0e1621)"
        />
        <FacebookAvatar
          v-else
          :src="v.src"
          :name="v.name"
          size="badge"
          class="ring-1 ring-(--row-bg,#0e1621)"
        />
      </template>
    </span>
    <span v-if="total > shown.length" class="pl-1 text-[11px] font-semibold">
      +{{ total - shown.length }}
    </span>
  </span>
</template>
