<script setup lang="ts">
import { reactive } from 'vue';
import { useRouter } from 'vue-router';
import { X } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { useInboxStore } from '@/stores/inbox';
import { useMessagePopupStore, type MessagePopupItem } from '@/stores/messagePopup';

const router = useRouter();
const inboxStore = useInboxStore();
const popupStore = useMessagePopupStore();

interface DragState {
  startY: number;
  startTime: number;
  offsetY: number;
  dragging: boolean;
  moved: boolean;
}

const dragStates = reactive<Record<string, DragState>>({});

function handleOpen(item: MessagePopupItem) {
  const st = dragStates[item.id];
  if (st?.moved) {
    delete dragStates[item.id];
    return;
  }
  popupStore.dismiss(item.id);
  if (item.facebook) {
    void router.push(item.facebook.url);
    return;
  }
  if (!item.conversationId) return;
  inboxStore.selectConversation(item.conversationId);
  void router.push({ path: '/inbox', query: { conv: item.conversationId } });
}

function handleTouchStart(id: string, ev: TouchEvent) {
  const touch = ev.touches[0];
  if (!touch) return;
  popupStore.pauseDismiss(id);
  dragStates[id] = {
    startY: touch.clientY,
    startTime: Date.now(),
    offsetY: 0,
    dragging: true,
    moved: false,
  };
}

function handleTouchMove(id: string, ev: TouchEvent) {
  const st = dragStates[id];
  const touch = ev.touches[0];
  if (!st || !touch) return;

  const deltaY = touch.clientY - st.startY;
  if (Math.abs(deltaY) > 6) {
    st.moved = true;
  }

  // Native iOS feel: 1:1 follow when swiping up, subtle rubber-band when pulling down
  st.offsetY = deltaY < 0 ? deltaY : Math.min(14, deltaY * 0.22);
}

function handleTouchEnd(id: string) {
  const st = dragStates[id];
  if (!st) return;

  const elapsed = Math.max(1, Date.now() - st.startTime);
  const velocityUp = -st.offsetY / elapsed; // px per ms
  const shouldDismiss = st.offsetY < -26 || (st.offsetY < -12 && velocityUp > 0.35);

  if (shouldDismiss) {
    delete dragStates[id];
    popupStore.dismiss(id);
    return;
  }

  st.dragging = false;
  st.offsetY = 0;
  popupStore.resumeDismiss(id, 3500);
  window.setTimeout(() => {
    if (dragStates[id] && !dragStates[id].dragging) {
      delete dragStates[id];
    }
  }, 240);
}

function getCardStyle(id: string): Record<string, string> | undefined {
  const st = dragStates[id];
  if (!st) return undefined;
  const opacity = st.offsetY < -20 ? Math.max(0.2, 1 + (st.offsetY + 20) / 80) : 1;
  return {
    transform: `translate3d(0, ${st.offsetY}px, 0)`,
    opacity: String(opacity),
    transition: st.dragging ? 'none' : 'transform 0.28s cubic-bezier(0.22, 1.15, 0.36, 1), opacity 0.2s ease',
  };
}

function showSenderPrefix(item: MessagePopupItem): boolean {
  if (item.chatType === 'private' || !item.senderName) return false;
  return item.senderName.trim().toLowerCase() !== item.chatTitle.trim().toLowerCase();
}
</script>

<template>
  <Teleport to="body">
    <div
      aria-live="polite"
      class="pointer-events-none fixed inset-x-2.5 top-[calc(env(safe-area-inset-top)+0.5rem)] z-[70] mx-auto flex max-w-[420px] flex-col gap-2 lg:inset-x-auto lg:top-3.5 lg:right-4 lg:mx-0 lg:w-[368px]"
    >
      <TransitionGroup name="ios-banner">
        <div
          v-for="item in popupStore.items"
          :key="item.id"
          role="button"
          tabindex="0"
          :style="getCardStyle(item.id)"
          class="group pointer-events-auto relative w-full touch-none select-none cursor-pointer overflow-hidden rounded-[22px] border border-white/[0.12] bg-[#1c1c1e]/88 px-3.5 pt-2.5 pb-1.5 text-left shadow-[0_14px_38px_-6px_rgba(0,0,0,0.8),0_2px_10px_rgba(0,0,0,0.45)] ring-1 ring-inset ring-white/[0.06] backdrop-blur-2xl backdrop-saturate-150 transition-transform duration-150 active:scale-[0.985]"
          @click="handleOpen(item)"
          @keydown.enter.prevent="handleOpen(item)"
          @mouseenter="popupStore.pauseDismiss(item.id)"
          @mouseleave="popupStore.resumeDismiss(item.id, 3200)"
          @touchstart.passive="handleTouchStart(item.id, $event)"
          @touchmove.passive="handleTouchMove(item.id, $event)"
          @touchend.passive="handleTouchEnd(item.id)"
          @touchcancel.passive="handleTouchEnd(item.id)"
        >
          <div class="flex items-center gap-3">
            <!-- Native iOS Communication Notification Avatar + Mini App Badge -->
            <div class="relative shrink-0">
              <img
                v-if="item.isTest || item.showAvatar === false"
                src="/icon-192.png?v=3"
                alt="SUPER SONAI"
                class="h-10 w-10 rounded-[11px] bg-white object-cover shadow-sm"
              />
              <FacebookAvatar
                v-else-if="item.facebook"
                :src="item.facebook.avatarUrl"
                :name="item.chatTitle"
              />
              <TelegramAvatar
                v-else
                :account-id="item.accountId"
                :entity-id="item.chatId"
                :has-photo="item.hasPhoto !== false"
                :name="item.chatTitle"
                :fallback-color="item.accountColor"
                size="md"
              />
              <!-- Bottom-right mini SUPER SONAI app badge overlay -->
              <img
                v-if="!item.isTest && item.showAvatar !== false && item.showAccountBadge !== false"
                src="/icon-192.png?v=3"
                alt=""
                class="absolute -right-0.5 -bottom-0.5 h-[17px] w-[17px] rounded-full bg-white object-cover shadow ring-[2px] ring-[#1c1c1e]"
              />
            </div>

            <!-- Message Body -->
            <div class="min-w-0 flex-1 py-0.5">
              <!-- Top row: Account pill pinned FIRST (never hidden by long group names) + Chat Title + "bây giờ" -->
              <div class="flex items-center justify-between gap-2">
                <div class="flex min-w-0 flex-1 items-center gap-1.5">
                  <span
                    v-if="item.accountNick"
                    class="inline-flex max-w-[116px] shrink-0 items-center truncate rounded-full border border-white/15 bg-white/[0.11] px-1.5 py-[1px] text-[10.5px] font-semibold text-white"
                  >
                    <span class="truncate">{{ item.accountNick }}</span>
                  </span>
                  <p class="min-w-0 flex-1 truncate text-[14px] font-semibold leading-[1.2] tracking-[-0.01em] text-white">
                    {{ item.chatTitle }}
                  </p>
                </div>

                <div class="flex shrink-0 items-center gap-1.5">
                  <span
                    v-if="item.unreadCount > 1"
                    class="rounded-full bg-white/14 px-1.5 py-[1px] text-[10px] font-semibold leading-none text-white/85"
                  >
                    {{ item.unreadCount > 99 ? '99+' : item.unreadCount }}
                  </span>
                  <span class="text-[11px] font-normal text-white/45 lg:group-hover:hidden">
                    bây giờ
                  </span>
                  <button
                    type="button"
                    aria-label="Đóng thông báo"
                    class="hidden h-5 w-5 items-center justify-center rounded-full bg-white/15 text-white/80 transition hover:bg-white/25 hover:text-white lg:group-hover:flex"
                    @click.stop="popupStore.dismiss(item.id)"
                  >
                    <X class="h-3 w-3" />
                  </button>
                </div>
              </div>

              <!-- Second row: Sender (if group) + message text -->
              <p class="mt-0.5 line-clamp-2 text-[13px] leading-[1.35] text-white/85">
                <span v-if="showSenderPrefix(item)" class="font-medium text-white">
                  {{ item.senderName }}:
                </span>
                <span>{{ item.messageText }}</span>
              </p>
            </div>
          </div>

          <!-- Signature iOS Notification Bottom Grabber Pill -->
          <div class="mx-auto mt-1.5 h-[3.5px] w-9 rounded-full bg-white/22" />
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.ios-banner-enter-active {
  transition:
    transform 0.36s cubic-bezier(0.22, 1.14, 0.36, 1),
    opacity 0.24s ease;
}
.ios-banner-leave-active {
  transition:
    transform 0.22s cubic-bezier(0.4, 0, 1, 1),
    opacity 0.18s ease;
}
.ios-banner-enter-from,
.ios-banner-leave-to {
  opacity: 0;
  transform: translate3d(0, -115%, 0) scale(0.94);
}
.ios-banner-move {
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
}
</style>
