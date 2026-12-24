<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { Facebook, MessageCircle, Send } from 'lucide-vue-next';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useInboxStore } from '@/stores/inbox';
import { useMessengerStore } from '@/stores/messenger';
import { useZaloChatStore } from '@/stores/zaloChat';
import { isFacebookPath, isZaloPath, lastPlatformPath } from '@/utils/platform';

defineProps<{ collapsed?: boolean }>();

const route = useRoute();
const fb = useFacebookStore();
const fbComments = useFacebookCommentsStore();
const inboxStore = useInboxStore();
const messengerStore = useMessengerStore();
const zaloChat = useZaloChatStore();

const tabs = computed(() => {
  const onFacebook = isFacebookPath(route.path);
  const onZalo = isZaloPath(route.path);
  return [
    {
      id: 'telegram',
      label: 'Telegram',
      icon: Send,
      to: lastPlatformPath.telegram,
      active: !onFacebook && !onZalo,
      activeClass: 'bg-sky-500/20 text-sky-200',
      badge: inboxStore.totalUnread,
    },
    {
      id: 'facebook',
      label: 'Facebook',
      icon: Facebook,
      to: lastPlatformPath.facebook,
      active: onFacebook,
      activeClass: 'bg-blue-600/30 text-blue-100',
      badge: fb.waitingCount + fbComments.waitingCount + messengerStore.unreadCount,
    },
    {
      id: 'zalo',
      label: 'Zalo',
      icon: MessageCircle,
      to: lastPlatformPath.zalo,
      active: onZalo,
      activeClass: 'bg-cyan-500/20 text-cyan-100',
      badge: zaloChat.unreadCount,
    },
  ];
});
</script>

<template>
  <div
    aria-label="Chọn nền tảng"
    role="group"
    class="@container flex gap-1 rounded-xl bg-slate-950/70 p-1"
    :class="collapsed ? 'flex-col' : ''"
  >
    <RouterLink
      v-for="t in tabs"
      :key="t.id"
      :to="t.to"
      :title="t.label"
      :aria-current="t.active ? 'true' : undefined"
      class="relative flex min-w-0 flex-auto items-center justify-center gap-1.5 rounded-lg px-1.5 py-2 text-xs font-semibold transition-colors"
      :class="t.active ? t.activeClass : 'text-slate-400 hover:bg-slate-800/70 hover:text-white'"
    >
      <!-- Menu kéo hẹp thì bỏ icon để không cắt chữ -->
      <component
        :is="t.icon"
        class="h-4 w-4 shrink-0"
        :class="collapsed ? '' : 'hidden @[270px]:block'"
      />
      <span v-if="!collapsed" class="truncate">{{ t.label }}</span>
      <span
        v-if="!t.active && t.badge"
        class="absolute -top-1 -right-0.5 rounded-full bg-red-500 px-1 text-[9px] leading-4 font-bold text-white"
      >
        {{ t.badge > 99 ? '99+' : t.badge }}
      </span>
    </RouterLink>
  </div>
</template>
