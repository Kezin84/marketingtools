<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import ReplyEditor from '@/components/autoreply/ReplyEditor.vue';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import PageGate from '@/components/page/PageGate.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import type { AutoReplySettingsDoc } from '@/types';
import type { AutoReplyAccount, AutoReplyStatus } from '@/utils/autoReplyMenu';
import { facebookApi, facebookPagePicture, WorkerOutdatedError } from '@/utils/facebookApi';
import { nickPicture } from '@/utils/nickPicture';

const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const settings = shallowRef<AutoReplySettingsDoc | null>(null);
const problem = ref<'' | 'outdated' | 'error'>('');
const problemText = ref('');

const idOf = (key: string): string => key.slice(5);
const accounts = computed<AutoReplyAccount[]>(() => [
  ...fb.enabledPages.map((p) => ({
    id: `page:${p.id}`,
    name: p.name,
    channel: 'page' as const,
    group: 'Trang',
    src: facebookPagePicture(p.id),
    live: !fb.pageErrors[p.id],
  })),
  ...personal.accounts.map((a) => ({
    id: `nick:${a.id}`,
    name: messenger.nickName(a.id),
    channel: 'nick' as const,
    group: 'Nick cá nhân',
    src: nickPicture('messenger', a.id),
    live: messenger.states[a.id]?.phase === 'connected',
  })),
]);
const inboxOn = (key: string): boolean =>
  Boolean(personal.accounts.find((a) => a.id === idOf(key))?.inboxEnabled);

async function loadStatus(): Promise<AutoReplyStatus> {
  const res = await facebookApi.autoReply();
  if (res.settings) settings.value = res.settings;
  return res;
}

async function open(): Promise<void> {
  problem.value = '';
  try {
    await loadStatus();
  } catch (err) {
    problem.value = err instanceof WorkerOutdatedError ? 'outdated' : 'error';
    problemText.value = (err as Error).message;
  }
}

async function save(next: AutoReplySettingsDoc): Promise<void> {
  settings.value = await facebookApi.saveAutoReply(next);
}

let accepted = false;
async function confirmEnable(key: string): Promise<boolean> {
  if (!key.startsWith('nick:')) return true;
  if (!inboxOn(key)) {
    toast.error('Nick này chưa bật tin nhắn. Vào mục Tin nhắn bật cho nick trước đã.');
    return false;
  }
  accepted ||= await confirmModal.ask({
    title: `Bật tự động trả lời cho ${messenger.nickName(idOf(key))}?`,
    message:
      'Facebook không cho nick cá nhân gửi tin tự động, nên nick có thể bị hạn chế hoặc khóa. Nên thử bằng nick phụ trước.',
    detail:
      'Máy chỉ trả lời người nhắn cho nick trước, không trả lời trong nhóm, tối đa 20 tin một giờ và 100 tin một ngày.',
    confirmText: 'Vẫn bật',
    variant: 'warning',
  });
  return accepted;
}

/** Điều cần làm thêm để tài khoản này chạy đúng */
function noticeOf(key: string): string {
  if (key.startsWith('page:')) {
    return 'Nếu Trang này đang bật tin tự động trong Meta Business Suite thì tắt bên đó đi, không thì khách nhận hai tin.';
  }
  if (!key.startsWith('nick:')) return '';
  if (!inboxOn(key))
    return 'Nick này chưa bật tin nhắn nên chưa tự trả lời được. Bật trong mục Tin nhắn.';
  if (messenger.states[idOf(key)]?.history === false) {
    return 'Nick chưa nhập mã PIN nên máy không biết ai là bạn cũ, và sẽ không gửi tin chào. Menu và câu hỏi hàng vẫn chạy. Nhập PIN trong mục Tin nhắn.';
  }
  return '';
}

onMounted(() => {
  void open();
  void personal.load(personal.loadState === 'ready');
});
</script>

<template>
  <FacebookGate :skip="personal.accounts.length > 0">
    <PageGate
      v-if="problem"
      :title="
        problem === 'outdated'
          ? 'Worker trên điện thoại chưa có phần tự động trả lời Facebook'
          : 'Chưa kết nối được worker'
      "
      :text="problem === 'outdated' ? 'Cài bản worker mới rồi bấm Thử lại.' : problemText"
    >
      <button type="button" class="pbtn is-main" @click="open">Thử lại</button>
    </PageGate>
    <PageGate v-else-if="!settings" loading />
    <ReplyEditor
      v-else
      platform="facebook"
      :accounts="accounts"
      :settings="settings"
      :save="save"
      :load-status="loadStatus"
      :confirm-enable="confirmEnable"
    >
      <template #notice="{ scope }">
        <p v-if="noticeOf(scope)" class="text-xs text-[#ffc857]">
          {{ noticeOf(scope) }}
          <RouterLink
            v-if="scope.startsWith('nick:')"
            to="/facebook"
            class="font-semibold underline"
            >Mở mục Tin nhắn</RouterLink
          >
        </p>
      </template>
    </ReplyEditor>
  </FacebookGate>
</template>
