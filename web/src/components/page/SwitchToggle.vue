<script setup lang="ts">
/** Nút gạt bật tắt. Bấm vào không ảnh hưởng dòng đang chứa nó. */
defineProps<{ label: string; disabled?: boolean; small?: boolean }>();
const on = defineModel<boolean>({ required: true });
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="on"
    :aria-label="label"
    :title="label"
    :disabled="disabled"
    class="relative shrink-0 cursor-pointer rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--chat-tick) disabled:cursor-default disabled:opacity-45"
    :class="[
      small ? 'h-5 w-9' : 'h-6 w-[42px]',
      on ? 'bg-(--chat-main) ring-1 ring-white/15' : 'bg-[#42525f]',
    ]"
    @click.stop="on = !on"
    @keydown.enter.stop
    @keydown.space.stop
  >
    <span
      class="absolute top-[3px] left-[3px] rounded-full bg-white shadow transition-transform"
      :class="[small ? 'h-3.5 w-3.5' : 'h-[18px] w-[18px]', on ? (small ? 'translate-x-4' : 'translate-x-[18px]') : '']"
    />
  </button>
</template>
