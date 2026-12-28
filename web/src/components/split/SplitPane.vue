<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  provide,
  reactive,
  ref,
  toRef,
  watch,
  type Component,
} from 'vue';
import { Loader2 } from 'lucide-vue-next';
import FacebookChat from '@/components/facebook/FacebookChat.vue';
import MessengerChat from '@/components/facebook/MessengerChat.vue';
import ChatWindow from '@/components/inbox/ChatWindow.vue';
import PaneTools from '@/components/split/PaneTools.vue';
import ZaloChatMenu from '@/components/zalo/ZaloChatMenu.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useInboxStore } from '@/stores/inbox';
import { paneKey, useSplitStore, type PaneChat } from '@/stores/split';
import { useChatPlatform, type ChatPlatformId } from '@/utils/chatPlatform';
import type { PersonalChatRow } from '@/utils/personalChat';
import { paneJumps } from '@/utils/openChat';
import { overlayStore, PANE } from '@/utils/splitPane';

/** Khung chat trong một ô, dùng lại đúng khung chat của từng nền tảng. Đổi khách là tạo khung mới. */
const props = defineProps<{
  chat: PaneChat;
  index: number;
  selected: boolean;
  showAuto: boolean;
  justPicked: () => boolean;
}>();
const more = defineModel<boolean>('more', { required: true });

const split = useSplitStore();
const { platform, account, chat, page } = props.chat;
const gone = (): void => split.closeChat(paneKey(props.chat));

interface Opened {
  component: Component;
  attrs: () => Record<string, unknown>;
  base: object;
  view: object;
  /** Rỗng = mở được rồi, không thì là lý do chưa mở được */
  notReady: () => string;
  setReading: (on: boolean) => void;
  close: () => void;
}
const WORKER_OFF = 'Chưa kết nối được điện thoại';
const LOADING = 'Đang mở...';

function openTelegram(): Opened {
  const inbox = useInboxStore();
  const conv = `${account}__${chat}`;
  const pane = inbox.openPane(conv, gone);
  watch(
    () => paneJumps.get(conv) || 0,
    (message) => {
      if (!message) return;
      paneJumps.delete(conv);
      pane.open.pendingJumpMsgId.value = message;
    },
    { immediate: true }
  );
  const view = overlayStore(inbox, reactive(pane.open));
  return {
    component: ChatWindow,
    attrs: () => ({}),
    base: inbox,
    view,
    notReady: () => (view.activeConversation ? '' : LOADING),
    setReading: pane.setReading,
    close: pane.close,
  };
}
function openPage(): Opened {
  const fb = useFacebookStore();
  const pane = fb.openPane(page!, gone);
  return {
    component: FacebookChat,
    attrs: () => ({}),
    base: fb,
    view: overlayStore(fb, reactive(pane.open)),
    notReady: () => {
      if (fb.loadState === 'error' || fb.loadState === 'outdated') return WORKER_OFF;
      if (fb.loadState !== 'ready') return LOADING;
      return fb.enabledPages.some((p) => p.id === account) ? '' : 'Trang này đang tắt';
    },
    setReading: pane.setReading,
    close: pane.close,
  };
}
function openPersonal(id: ChatPlatformId): Opened {
  const { store } = useChatPlatform(id);
  const pane = store.openPane({ account, chat }, gone);
  const view = overlayStore(store, reactive(pane.open));
  return {
    component: MessengerChat,
    attrs: () => ({
      platform: id,
      activity: view.activity.text,
      online: view.activity.on,
      ...(id === 'zalo' ? { onMenu: openZaloMenu } : {}),
    }),
    base: store,
    view,
    notReady: () => {
      if (view.activeRow) return '';
      if (store.loadState === 'error' || store.loadState === 'outdated') return WORKER_OFF;
      if (store.loadState === 'idle' || (store.states[account] && !store.chats[account])) {
        return LOADING;
      }
      return store.states[account]
        ? 'Không còn thấy cuộc trò chuyện này'
        : 'Nick này đang tắt hoặc chưa đăng nhập';
    },
    setReading: pane.setReading,
    close: pane.close,
  };
}

const zaloMenu = ref<InstanceType<typeof ZaloChatMenu> | null>(null);
const openZaloMenu = (row: PersonalChatRow, x: number, y: number): void =>
  zaloMenu.value?.open(row, x, y);

const opened =
  platform === 'telegram'
    ? openTelegram()
    : platform === 'page'
      ? openPage()
      : openPersonal(platform);
onBeforeUnmount(opened.close);
watch(() => props.selected, opened.setReading, { immediate: true });
const problem = computed(opened.notReady);

provide(PANE, {
  platform,
  index: toRef(props, 'index'),
  selected: toRef(props, 'selected'),
  showAuto: toRef(props, 'showAuto'),
  more,
  justPicked: props.justPicked,
  back: () => {
    split.listOpen = true;
  },
  openTelegram: (acc, id, name) =>
    split.open(
      { platform: 'telegram', account: acc, chat: id, name, nick: props.chat.nick },
      props.index
    ),
  base: opened.base,
  view: opened.view,
});
</script>

<template>
  <section v-if="problem" class="flex h-full w-full min-w-0 flex-col bg-[#0e1621]">
    <header
      class="chat-head flex shrink-0 items-center gap-2 border-b border-black/25 bg-[#17212b] px-3 py-2.5"
    >
      <div class="min-w-0 flex-1">
        <h3 class="truncate text-sm font-bold text-white">{{ props.chat.name }}</h3>
        <p class="truncate text-[11px] text-slate-400">{{ props.chat.nick }}</p>
      </div>
      <PaneTools />
    </header>
    <p
      class="tg-chat-bg flex flex-1 items-center justify-center gap-2 p-4 text-center text-sm text-slate-400"
    >
      <Loader2 v-if="problem === LOADING" class="h-4 w-4 animate-spin" />
      {{ problem }}
    </p>
  </section>
  <component :is="opened.component" v-else v-bind="opened.attrs()" />
  <ZaloChatMenu v-if="platform === 'zalo'" ref="zaloMenu" />
</template>
