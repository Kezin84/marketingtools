<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Loader2, X } from 'lucide-vue-next';
import MessengerAccounts from '@/components/facebook/MessengerAccounts.vue';
import MessengerChat from '@/components/facebook/MessengerChat.vue';
import MessengerChatList from '@/components/facebook/MessengerChatList.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMessengerStore } from '@/stores/messenger';

const messenger = useMessengerStore();
const layoutStore = useLayoutStore();
const route = useRoute();
const router = useRouter();
const managing = ref(false);

// Vừa bật xong thì trang này chuyển sang danh sách, nên mở lại khung nick để nhập mã PIN
watch(
  () => messenger.pinFor,
  (id) => {
    if (id) managing.value = true;
  }
);
function closeManage(): void {
  managing.value = false;
  messenger.pinFor = '';
}

// Bấm vào thông báo: mở đúng người, chờ danh sách tải xong nếu vừa mở web
watch(
  () => [route.query.acc, route.query.chat, messenger.rows] as const,
  ([acc, chat]) => {
    if (typeof acc !== 'string' || typeof chat !== 'string') return;
    if (!messenger.rows.some((r) => r.account === acc && r.id === chat)) return;
    messenger.select({ account: acc, chat });
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') closeManage();
}
onMounted(() => {
  messenger.setViewing(true);
  window.addEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
  messenger.setViewing(false);
  window.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div
    v-if="messenger.loadState !== 'ready'"
    class="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-center text-sm text-slate-300"
  >
    <template v-if="messenger.loadState === 'idle'">
      <Loader2 class="h-6 w-6 animate-spin text-sky-400" />
      <p>Đang mở tin nhắn cá nhân...</p>
    </template>
    <template v-else>
      <p class="font-semibold text-white">
        {{
          messenger.loadState === 'outdated'
            ? 'Worker trên điện thoại chưa có phần tin nhắn cá nhân'
            : 'Chưa kết nối được worker'
        }}
      </p>
      <p class="max-w-sm text-xs text-slate-400">
        {{
          messenger.loadState === 'outdated'
            ? 'Cài gói cập nhật mới lên điện thoại rồi bấm Thử lại.'
            : messenger.loadError
        }}
      </p>
      <button
        type="button"
        class="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold hover:bg-slate-800"
        @click="messenger.nudge()"
      >
        Thử lại
      </button>
    </template>
  </div>

  <div
    v-else-if="messenger.enabledIds.length === 0"
    class="h-full overflow-y-auto bg-slate-950 p-4 lg:p-6"
  >
    <div class="mx-auto max-w-xl space-y-4">
      <header>
        <h1 class="text-lg font-bold text-white">Tin nhắn cá nhân</h1>
        <p class="mt-1 text-sm text-slate-400">
          Đọc và trả lời Messenger của nick cá nhân ngay trong TeleHub. Chọn nick muốn bật:
        </p>
      </header>
      <MessengerAccounts />
    </div>
  </div>

  <div v-else class="flex h-full w-full overflow-hidden">
    <div
      :style="layoutStore.isDesktop ? { width: `${layoutStore.inboxListWidth}px` } : undefined"
      class="min-h-0 w-full shrink-0 lg:flex"
      :class="messenger.active ? 'hidden' : 'flex'"
    >
      <MessengerChatList @manage="managing = true" />
    </div>
    <PaneResizer
      v-model="layoutStore.inboxListWidth"
      :min="240"
      :max="560"
      :default-width="LAYOUT_DEFAULTS.inboxListWidth"
      tooltip="Kéo đổi rộng danh sách hội thoại · Nhấn đúp để mặc định"
    />
    <div class="min-h-0 min-w-0 flex-1 lg:flex" :class="messenger.active ? 'flex' : 'hidden'">
      <MessengerChat />
    </div>
  </div>

  <Teleport to="body">
    <div
      v-if="managing && messenger.enabledIds.length > 0"
      class="fixed inset-0 z-40 flex items-end justify-center bg-black/65 sm:items-center sm:p-4"
      @click.self="closeManage"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Nick nhận tin nhắn"
        class="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-slate-700 bg-slate-950 p-4 sm:rounded-3xl"
        style="padding-bottom: max(1rem, env(safe-area-inset-bottom))"
      >
        <div class="mb-3 flex items-center justify-between">
          <h2 class="text-sm font-bold text-white">Nick nhận tin nhắn</h2>
          <button
            type="button"
            class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Đóng"
            @click="closeManage"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
        <MessengerAccounts />
      </div>
    </div>
  </Teleport>
</template>
