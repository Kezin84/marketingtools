<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Loader2, UserCog, X } from 'lucide-vue-next';
import FacebookChat from '@/components/facebook/FacebookChat.vue';
import FacebookConversationList from '@/components/facebook/FacebookConversationList.vue';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import FacebookPageRail from '@/components/facebook/FacebookPageRail.vue';
import MessengerAccounts from '@/components/facebook/MessengerAccounts.vue';
import MessengerChat from '@/components/facebook/MessengerChat.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import { useFacebookStore } from '@/stores/facebook';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMessengerStore } from '@/stores/messenger';
import { useFacebookInbox } from '@/utils/facebookInbox';
import type { RailNick } from '@/utils/facebookRail';
import type { MessengerPhase } from '@/utils/messengerApi';

const fb = useFacebookStore();
const messenger = useMessengerStore();
const layoutStore = useLayoutStore();
const route = useRoute();
const router = useRouter();

const { scope } = useFacebookInbox();
const managing = ref(false);

const PHASE_LABEL: Record<MessengerPhase, string> = {
  starting: 'Đang khởi động',
  connecting: 'Đang kết nối',
  connected: 'Đang nhận tin',
  logged_out: 'Mất đăng nhập',
  error: 'Đang lỗi',
};
const railNicks = computed<RailNick[]>(() =>
  messenger.enabledIds.map((id) => {
    const { phase } = messenger.states[id];
    return {
      id,
      name: messenger.nickName(id),
      count: messenger.unreadByAccount[id] || 0,
      label: PHASE_LABEL[phase],
      bad: phase === 'logged_out' || phase === 'error',
      busy: phase === 'starting' || phase === 'connecting',
    };
  })
);

const chatOpen = computed(() => Boolean(fb.activeId || messenger.active));

// Chỉ mở một cuộc trò chuyện một lúc: mở bên này thì đóng bên kia
watch(
  () => fb.activeId,
  (id) => {
    if (id) messenger.select(null);
  }
);
watch(
  () => messenger.active,
  (target) => {
    if (target) fb.select(null);
  }
);

// Vừa bật nick xong thì mở khung này để nhập mã PIN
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

// Bấm vào thông báo: mở đúng khách, chờ danh sách tải xong nếu vừa mở web
watch(
  () => [route.query.conv, fb.allConversations] as const,
  ([conv]) => {
    if (typeof conv !== 'string' || !fb.allConversations.some((c) => c.id === conv)) return;
    fb.select(conv);
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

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
  if (e.key === 'Escape' && managing.value) closeManage();
}
onMounted(() => {
  fb.setViewing(true);
  messenger.setViewing(true);
  window.addEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
  fb.setViewing(false);
  messenger.setViewing(false);
  window.removeEventListener('keydown', onKey);
});
</script>

<template>
  <FacebookGate :skip="messenger.enabledIds.length > 0">
    <template #extra>
      <button
        type="button"
        class="rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-slate-800"
        @click="managing = true"
      >
        Bật tin nhắn nick cá nhân
      </button>
    </template>
    <div class="flex h-full w-full overflow-hidden">
      <!-- Cột Trang, dùng chung độ rộng với cột tài khoản bên Telegram -->
      <FacebookPageRail
        v-if="!layoutStore.accountRailHidden"
        class="hidden lg:flex"
        :scope="scope"
        all-name="Tất cả tin nhắn"
        :total="fb.waitingCount + messenger.unreadCount"
        :counts="fb.waitingByPage"
        count-title="Cuộc trò chuyện chưa trả lời hoặc chưa đọc"
        :errors="fb.pageErrors"
        :nicks="railNicks"
        @select="scope = $event"
      >
        <template #default="{ compact }">
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-xl py-2 text-xs font-semibold text-violet-300 transition hover:bg-slate-800/50"
            :class="compact ? 'justify-center px-1.5' : 'px-3'"
            title="Bật, tắt nick cá nhân và nhập mã PIN"
            @click="managing = true"
          >
            <UserCog class="h-4 w-4 shrink-0" />
            <span v-if="!compact">Bật hoặc tắt nick cá nhân</span>
          </button>
        </template>
      </FacebookPageRail>
      <PaneResizer
        v-if="!layoutStore.accountRailHidden"
        v-model="layoutStore.accountRailWidth"
        :min="172"
        :max="340"
        :default-width="LAYOUT_DEFAULTS.accountRailWidth"
        :collapsed="layoutStore.accountRailCompact"
        :collapsed-width="72"
        :collapse-threshold="125"
        :expand-threshold="140"
        tooltip="Kéo đổi rộng cột này · Kéo sát trái để thu gọn · Nhấn đúp để mặc định"
        @collapse="layoutStore.accountRailCompact = true"
        @expand="layoutStore.accountRailCompact = false"
      />
      <div
        :style="layoutStore.isDesktop ? { width: `${layoutStore.inboxListWidth}px` } : undefined"
        class="min-h-0 w-full shrink-0 lg:flex"
        :class="chatOpen ? 'hidden' : 'flex'"
      >
        <FacebookConversationList @manage="managing = true" />
      </div>
      <PaneResizer
        v-model="layoutStore.inboxListWidth"
        :min="240"
        :max="560"
        :default-width="LAYOUT_DEFAULTS.inboxListWidth"
        tooltip="Kéo đổi rộng danh sách hội thoại · Nhấn đúp để mặc định"
      />
      <div class="chat-pane min-h-0 min-w-0 flex-1 lg:flex" :class="chatOpen ? 'flex' : 'hidden'">
        <MessengerChat
          v-if="messenger.active"
          :activity="messenger.activity.text"
          :online="messenger.activity.on"
        />
        <FacebookChat v-else />
      </div>
    </div>
  </FacebookGate>

  <Teleport to="body">
    <div
      v-if="managing"
      class="fixed inset-0 z-40 flex items-end justify-center bg-black/65 sm:items-center sm:p-4"
      @click.self="closeManage"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Nick cá nhân nhận tin nhắn"
        class="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-slate-700 bg-slate-950 p-4 sm:rounded-3xl"
        style="padding-bottom: max(1rem, env(safe-area-inset-bottom))"
      >
        <div class="mb-3 flex items-center justify-between">
          <h2 class="text-sm font-bold text-white">Nick cá nhân nhận tin nhắn</h2>
          <button
            type="button"
            class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Đóng"
            @click="closeManage"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
        <template v-if="messenger.loadState === 'ready'">
          <MessengerAccounts />
          <RouterLink
            to="/facebook/personal"
            class="mt-3 inline-block text-xs font-semibold text-blue-300 hover:underline"
          >
            Thêm nick khác
          </RouterLink>
        </template>
        <p
          v-else-if="messenger.loadState === 'idle'"
          class="flex items-center gap-2 py-4 text-sm text-slate-300"
        >
          <Loader2 class="h-4 w-4 animate-spin text-sky-400" /> Đang hỏi worker...
        </p>
        <div v-else class="space-y-3 py-2 text-sm text-slate-300">
          <p>
            {{
              messenger.loadState === 'outdated'
                ? 'Worker trên điện thoại chưa có phần tin nhắn cá nhân. Cài gói cập nhật mới rồi bấm Thử lại.'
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
        </div>
      </div>
    </div>
  </Teleport>
</template>
