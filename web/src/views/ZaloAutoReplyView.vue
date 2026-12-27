<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import ReplyEditor from '@/components/autoreply/ReplyEditor.vue';
import PageGate from '@/components/page/PageGate.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useZaloStore } from '@/stores/zalo';
import type { AutoReplySettingsDoc } from '@/types';
import type { AutoReplyAccount, AutoReplyStatus } from '@/utils/autoReplyMenu';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { zaloApi } from '@/utils/zaloApi';

const zalo = useZaloStore();
const confirmModal = useConfirmStore();

const settings = shallowRef<AutoReplySettingsDoc | null>(null);
const problem = ref<'' | 'outdated' | 'error'>('');
const problemText = ref('');

const accounts = computed<AutoReplyAccount[]>(() =>
  zalo.accounts.map((a) => ({
    id: a.id,
    name: a.note || a.name,
    channel: 'zalo',
    src: a.avatarUrl,
    live: a.status !== 'expired',
  }))
);
const accountOf = (id: string) => zalo.accounts.find((a) => a.id === id);

async function loadStatus(): Promise<AutoReplyStatus> {
  const res = await zaloApi.autoReply();
  if (res.settings) settings.value = res.settings;
  return res;
}

async function open(): Promise<void> {
  problem.value = '';
  try {
    await Promise.all([loadStatus(), zalo.load()]);
  } catch (err) {
    problem.value = err instanceof WorkerOutdatedError ? 'outdated' : 'error';
    problemText.value = (err as Error).message;
  }
}

async function save(next: AutoReplySettingsDoc): Promise<void> {
  settings.value = await zaloApi.saveAutoReply(next);
}

let accepted = false;
async function confirmEnable(id: string): Promise<boolean> {
  accepted ||= await confirmModal.ask({
    title: `Bật tự động trả lời cho ${accounts.value.find((n) => n.id === id)?.name || 'nick này'}?`,
    message:
      'Zalo không cho nick cá nhân gửi tin tự động, nên nick có thể bị hạn chế hoặc khóa. Nên thử bằng nick phụ trước.',
    detail:
      'Máy chỉ trả lời người nhắn cho nick trước, không trả lời trong nhóm, tối đa 20 tin một giờ và 100 tin một ngày.',
    confirmText: 'Vẫn bật',
    variant: 'warning',
  });
  return accepted;
}

onMounted(open);
</script>

<template>
  <PageGate
    v-if="problem"
    :title="
      problem === 'outdated'
        ? 'Worker trên điện thoại chưa có phần tự động trả lời Zalo'
        : 'Chưa kết nối được worker'
    "
    :text="problem === 'outdated' ? 'Cài bản worker mới rồi bấm Thử lại.' : problemText"
  >
    <button type="button" class="pbtn is-main" @click="open">Thử lại</button>
  </PageGate>
  <PageGate v-else-if="!settings" loading />
  <PageGate
    v-else-if="zalo.loadState === 'ready' && accounts.length === 0"
    title="Chưa có nick Zalo nào"
    text="Đăng nhập nick Zalo trước rồi quay lại đây."
  >
    <RouterLink to="/zalo" class="pbtn is-main">Thêm nick Zalo</RouterLink>
  </PageGate>
  <ReplyEditor
    v-else
    platform="zalo"
    :accounts="accounts"
    :settings="settings"
    :save="save"
    :load-status="loadStatus"
    :confirm-enable="confirmEnable"
  >
    <template #notice="{ scope }">
      <p v-if="accountOf(scope)?.status === 'expired'" class="text-[#ffc857]">
        Nick này đã bị đăng xuất nên chưa tự trả lời được.
        <RouterLink to="/zalo" class="font-semibold underline">Đăng nhập lại</RouterLink>
      </p>
      <p v-else-if="scope !== 'default'" class="text-xs text-slate-400">
        Zalo không cho đọc tin cũ, nên bạn bè chưa nhắn qua SUPER SONAI lần nào thì máy không chào,
        để khỏi chào nhầm khách quen. Menu và câu hỏi hàng vẫn chạy.
      </p>
    </template>
  </ReplyEditor>
</template>
