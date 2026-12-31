<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Loader2, UserCog } from 'lucide-vue-next';
import FacebookChat from '@/components/facebook/FacebookChat.vue';
import FacebookConversationList from '@/components/facebook/FacebookConversationList.vue';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import FacebookPageRail from '@/components/facebook/FacebookPageRail.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import MessengerAccounts from '@/components/facebook/MessengerAccounts.vue';
import MessengerChat from '@/components/facebook/MessengerChat.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import RailResizer from '@/components/layout/RailResizer.vue';
import { useFacebookStore } from '@/stores/facebook';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMessengerStore } from '@/stores/messenger';
import { useChatStage } from '@/utils/chatStage';
import { useFacebookInbox } from '@/utils/facebookInbox';
import type { RailNick } from '@/utils/facebookRail';
import { PHASE_LABEL } from '@/utils/messengerApi';

const fb = useFacebookStore();
const messenger = useMessengerStore();
const layoutStore = useLayoutStore();
const route = useRoute();
const router = useRouter();

const { scope } = useFacebookInbox();
const managing = ref(false);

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

const railMenu = [
  {
    label: 'Bật hoặc tắt nick cá nhân',
    icon: UserCog,
    title: 'Bật, tắt nick cá nhân và nhập mã PIN',
    run: () => {
      managing.value = true;
    },
  },
];

const { listEl, paneEl, listClass, paneClass } = useChatStage({
  chat: () => fb.activeId || (messenger.active ? `${messenger.active.account}|${messenger.active.chat}` : ''),
  close: () => {
    fb.select(null);
    messenger.select(null);
  },
});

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
        class="pbtn"
        @click="managing = true"
      >
        Bật tin nhắn nick cá nhân
      </button>
    </template>
    <div class="relative flex h-full w-full overflow-hidden">
      <!-- Cột Trang, dùng chung độ rộng với cột nick bên Telegram -->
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
        :menu="railMenu"
        @select="scope = $event"
      />
      <RailResizer v-if="!layoutStore.accountRailHidden" />
      <div
        ref="listEl"
        :style="layoutStore.isDesktop ? { width: `${layoutStore.inboxListWidth}px` } : undefined"
        class="flex min-h-0 w-full shrink-0"
        :class="listClass"
      >
        <FacebookConversationList @manage="managing = true" />
      </div>
      <PaneResizer
        v-model="layoutStore.inboxListWidth"
        :min="240"
        :max="560"
        :default-width="LAYOUT_DEFAULTS.inboxListWidth"
        tooltip="Kéo đổi rộng danh sách tin nhắn · Nhấn đúp để mặc định"
      />
      <div ref="paneEl" class="min-h-0 min-w-0 flex-1" :class="paneClass">
        <MessengerChat
          v-if="messenger.active"
          :activity="messenger.activity.text"
          :online="messenger.activity.on"
        />
        <FacebookChat v-else />
      </div>
    </div>
  </FacebookGate>

  <PageDialog v-if="managing" title="Nick cá nhân nhận tin nhắn" wide @close="closeManage">
    <template v-if="messenger.loadState === 'ready'">
      <MessengerAccounts />
      <RouterLink to="/facebook/personal" class="pbtn mt-3">Thêm nick khác</RouterLink>
    </template>
    <p v-else-if="messenger.loadState === 'idle'" class="flex items-center gap-2 py-4">
      <Loader2 class="h-4 w-4 animate-spin" /> Đang kết nối điện thoại...
    </p>
    <div v-else class="space-y-3 py-2">
      <p>
        {{
          messenger.loadState === 'outdated'
            ? 'Điện thoại chưa có phần tin nhắn cá nhân. Cài gói cập nhật mới rồi bấm Thử lại.'
            : messenger.loadError
        }}
      </p>
      <button type="button" class="pbtn is-main" @click="messenger.nudge()">Thử lại</button>
    </div>
  </PageDialog>
</template>
