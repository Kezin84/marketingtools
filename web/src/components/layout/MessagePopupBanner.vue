<script setup lang="ts">
import { useRouter } from 'vue-router';
import { BellRing, X } from 'lucide-vue-next';
import ChatTypeIcon from '@/components/common/ChatTypeIcon.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useInboxStore } from '@/stores/inbox';
import { useMessagePopupStore, type MessagePopupItem } from '@/stores/messagePopup';

const router = useRouter();
const inboxStore = useInboxStore();
const popupStore = useMessagePopupStore();

const touchStartY = new Map<string, number>();

function handleOpen(item: MessagePopupItem) {
  popupStore.dismiss(item.id);
  if (!item.conversationId) return;
  inboxStore.selectConversation(item.conversationId);
  void router.push({ path: '/inbox', query: { conv: item.conversationId } });
}

function handleTouchStart(id: string, ev: TouchEvent) {
  const touch = ev.touches[0];
  if (touch) {
    touchStartY.set(id, touch.clientY);
  }
}

function handleTouchEnd(id: string, ev: TouchEvent) {
  const startY = touchStartY.get(id);
  touchStartY.delete(id);
  const touch = ev.changedTouches[0];
  if (startY !== undefined && touch && startY - touch.clientY > 28) {
    popupStore.dismiss(id);
  }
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
      class="pointer-events-none fixed inset-x-2.5 top-[max(0.625rem,env(safe-area-inset-top))] z-[70] flex flex-col gap-2 lg:inset-x-auto lg:top-4 lg:right-4 lg:w-[23.5rem]"
    >
      <TransitionGroup name="msg-popup">
        <div
          v-for="item in popupStore.items"
          :key="item.id"
          role="button"
          tabindex="0"
          class="pointer-events-auto relative flex w-full cursor-pointer items-start gap-2.5 overflow-hidden rounded-2xl border border-sky-500/35 bg-slate-900/95 p-3 text-left shadow-2xl shadow-black/65 ring-1 ring-white/5 backdrop-blur-md transition active:scale-[0.985]"
          @click="handleOpen(item)"
          @keydown.enter.prevent="handleOpen(item)"
          @touchstart.passive="handleTouchStart(item.id, $event)"
          @touchend.passive="handleTouchEnd(item.id, $event)"
        >
          <!-- Account color left accent bar -->
          <span
            class="absolute inset-y-0 left-0 w-1"
            :style="{ backgroundColor: item.accountColor || '#0ea5e9' }"
          />

          <!-- Avatar -->
          <div class="relative ml-0.5 shrink-0 pt-0.5">
            <div
              v-if="item.isTest"
              class="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow"
            >
              <BellRing class="h-5 w-5" />
            </div>
            <TelegramAvatar
              v-else
              :account-id="item.accountId"
              :entity-id="item.chatId"
              :has-photo="item.hasPhoto !== false"
              :name="item.chatTitle"
              :fallback-color="item.accountColor"
              size="md"
            />
            <span
              v-if="item.unreadCount > 1"
              class="absolute -top-1 -right-1 flex min-w-[18px] items-center justify-center rounded-full bg-red-500 px-1 py-[1px] text-[9px] font-bold leading-none text-white ring-2 ring-slate-900"
            >
              {{ item.unreadCount > 99 ? '99+' : item.unreadCount }}
            </span>
          </div>

          <!-- Content -->
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <span
                class="inline-flex max-w-[110px] shrink-0 items-center gap-1 rounded-md border border-slate-700/80 bg-slate-800/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200"
              >
                <span
                  class="h-1.5 w-1.5 shrink-0 rounded-full"
                  :style="{ backgroundColor: item.accountColor || '#0ea5e9' }"
                />
                <span class="truncate">{{ item.accountNick }}</span>
              </span>
              <ChatTypeIcon v-if="!item.isTest" :type="item.chatType" size="xs" />
              <p class="min-w-0 flex-1 truncate text-xs font-bold text-white">
                {{ item.chatTitle }}
              </p>
            </div>

            <p class="mt-1 line-clamp-2 text-xs leading-snug text-slate-200">
              <span v-if="showSenderPrefix(item)" class="font-semibold text-sky-300">
                {{ item.senderName }}:
              </span>
              <span>{{ item.messageText }}</span>
            </p>
          </div>

          <!-- Dismiss Button -->
          <button
            type="button"
            aria-label="Đóng thông báo"
            class="-mt-0.5 -mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-white active:bg-slate-700"
            @click.stop="popupStore.dismiss(item.id)"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.msg-popup-enter-active,
.msg-popup-leave-active {
  transition: all 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}
.msg-popup-enter-from,
.msg-popup-leave-to {
  opacity: 0;
  transform: translateY(-16px) scale(0.96);
}
.msg-popup-move {
  transition: transform 0.22s ease;
}
</style>
