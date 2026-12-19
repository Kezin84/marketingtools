<script setup lang="ts">
import { Megaphone, MessagesSquare, User, Users } from 'lucide-vue-next';

withDefaults(
  defineProps<{
    type?: 'private' | 'group' | 'supergroup' | 'channel' | string;
    isForum?: boolean;
    size?: 'xs' | 'sm';
  }>(),
  {
    type: 'group',
    isForum: false,
    size: 'xs',
  }
);
</script>

<template>
  <MessagesSquare
    v-if="isForum"
    class="shrink-0 text-sky-400"
    :class="size === 'sm' ? 'h-3.5 w-3.5' : 'h-3 w-3'"
    title="Forum (nhiều chủ đề)"
  />
  <Megaphone
    v-else-if="type === 'channel'"
    class="shrink-0 text-amber-400"
    :class="size === 'sm' ? 'h-3.5 w-3.5' : 'h-3 w-3'"
    title="Kênh (Channel)"
  />
  <User
    v-else-if="type === 'private'"
    class="shrink-0 text-indigo-300"
    :class="size === 'sm' ? 'h-3.5 w-3.5' : 'h-3 w-3'"
    title="Tin nhắn riêng (DM)"
  />
  <Users
    v-else
    class="shrink-0 text-emerald-400"
    :class="size === 'sm' ? 'h-3.5 w-3.5' : 'h-3 w-3'"
    title="Nhóm (Group)"
  />
</template>
