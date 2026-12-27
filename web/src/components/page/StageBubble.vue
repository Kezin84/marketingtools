<script setup lang="ts">
/** Bong bóng tin nhắn để xem trước. Bên phải là tin của mình. */
withDefaults(
  defineProps<{
    side?: 'own' | 'other';
    /** Đang được chọn để sửa */
    on?: boolean;
    time?: string;
    tag?: string;
    name?: string;
    press?: boolean;
    warn?: boolean;
  }>(),
  { side: 'own', time: '', tag: '', name: '' }
);
defineSlots<{ default(): unknown; media?(): unknown; avatar?(): unknown }>();
const click = (e: KeyboardEvent): void => (e.currentTarget as HTMLElement).click();
</script>

<template>
  <div class="flex items-end gap-2" :class="side === 'own' ? 'justify-end' : 'justify-start'">
    <span v-if="$slots.avatar && side === 'other'" class="shrink-0" style="--av: 32px"
      ><slot name="avatar"
    /></span>
    <div
      :role="press ? 'button' : undefined"
      :tabindex="press ? 0 : undefined"
      class="max-w-[min(430px,86%)] min-w-20 overflow-hidden rounded-2xl text-[14.5px] leading-snug shadow-sm outline-offset-2 transition"
      :class="[
        side === 'own'
          ? 'tg-out rounded-br-md bg-(--chat-own) text-white'
          : 'rounded-bl-md bg-[#1c2a37] text-slate-100',
        press ? 'cursor-pointer hover:brightness-110 focus-visible:outline-2 focus-visible:outline-(--chat-tick)' : '',
        on ? 'outline-2 outline-(--chat-tick)' : warn ? 'outline-2 outline-[#ffc857]' : '',
      ]"
      @keydown.enter.self.prevent="press && click($event)"
      @keydown.space.self.prevent="press && click($event)"
    >
      <slot name="media" />
      <div class="px-3.5 pt-2 pb-1.5">
        <p v-if="name" class="text-[13px] font-bold text-(--chat-tick)">{{ name }}</p>
        <slot />
        <p v-if="time || tag" class="mt-0.5 text-right text-[11px] opacity-75">
          {{ [time, tag].filter(Boolean).join(' · ') }}
        </p>
      </div>
    </div>
    <span v-if="$slots.avatar && side === 'own'" class="shrink-0" style="--av: 32px"
      ><slot name="avatar"
    /></span>
  </div>
</template>
