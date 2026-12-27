<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import ReplyEditor from '@/components/autoreply/ReplyEditor.vue';
import PageGate from '@/components/page/PageGate.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useSocialStore } from '@/stores/social';
import type { AutoReplySettingsDoc } from '@/types';
import type { AutoReplyAccount, AutoReplyStatus } from '@/utils/autoReplyMenu';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import { useChatPlatform } from '@/utils/chatPlatform';
import { createSocialApi, SOCIALS, type SocialId } from '@/utils/socialApi';

const props = defineProps<{ platform: SocialId }>();

const info = SOCIALS[props.platform];
const api = createSocialApi(props.platform);
const store = useSocialStore(props.platform);
const platform = useChatPlatform(props.platform);
const confirmModal = useConfirmStore();

const settings = shallowRef<AutoReplySettingsDoc | null>(null);
const problem = ref<'' | 'outdated' | 'error'>('');
const problemText = ref('');

const accounts = computed<AutoReplyAccount[]>(() =>
  store.accounts.map((a) => ({
    id: a.id,
    name: a.note || a.name,
    channel: props.platform,
    src: platform.nickAvatar(a.id),
    live: store.states[a.id]?.phase === 'connected',
  }))
);

async function loadStatus(): Promise<AutoReplyStatus> {
  const res = await api.autoReply();
  if (res.settings) settings.value = res.settings;
  return res;
}

async function open(): Promise<void> {
  problem.value = '';
  try {
    await Promise.all([loadStatus(), store.loadAccounts()]);
  } catch (err) {
    problem.value = err instanceof WorkerOutdatedError ? 'outdated' : 'error';
    problemText.value = (err as Error).message;
  }
}

async function save(next: AutoReplySettingsDoc): Promise<void> {
  settings.value = await api.saveAutoReply(next);
}

let accepted = false;
async function confirmEnable(id: string): Promise<boolean> {
  accepted ||= await confirmModal.ask({
    title: `Bật tự động trả lời cho ${accounts.value.find((n) => n.id === id)?.name || 'nick này'}?`,
    message: `${info.name} không cho nick cá nhân gửi tin tự động, nên nick có thể bị hạn chế hoặc khóa. Nên thử bằng nick phụ trước.`,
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
        ? `Worker trên điện thoại chưa có phần tự động trả lời ${info.name}`
        : 'Chưa kết nối được worker'
    "
    :text="problem === 'outdated' ? 'Cài bản worker mới rồi bấm Thử lại.' : problemText"
  >
    <button type="button" class="pbtn is-main" @click="open">Thử lại</button>
  </PageGate>
  <PageGate v-else-if="!settings" loading />
  <PageGate
    v-else-if="store.accountsState === 'ready' && accounts.length === 0"
    :title="`Chưa có nick ${info.name} nào`"
    :text="`Đăng nhập nick ${info.name} trước rồi quay lại đây.`"
  >
    <RouterLink :to="`/${props.platform}`" class="pbtn is-main"
      >Thêm nick {{ info.name }}</RouterLink
    >
  </PageGate>
  <ReplyEditor
    v-else
    :platform="props.platform"
    :accounts="accounts"
    :settings="settings"
    :save="save"
    :load-status="loadStatus"
    :confirm-enable="confirmEnable"
  >
    <template #notice="{ scope }">
      <p v-if="store.states[scope]?.phase === 'logged_out'" class="text-[#ffc857]">
        Nick này đã bị đăng xuất nên chưa tự trả lời được.
        <RouterLink :to="`/${props.platform}`" class="font-semibold underline"
          >Đăng nhập lại</RouterLink
        >
      </p>
    </template>
  </ReplyEditor>
</template>
