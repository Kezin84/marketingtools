<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { Info, Loader2, TriangleAlert, UserPlus } from 'lucide-vue-next';
import AutoReplyEditor from '@/components/autoreply/AutoReplyEditor.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import ZaloNickPicker from '@/components/zalo/ZaloNickPicker.vue';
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

const nicks = computed(() =>
  zalo.accounts.map((a) => ({ id: a.id, name: a.note || a.name, avatar: a.avatarUrl }))
);
const accounts = computed<AutoReplyAccount[]>(() =>
  nicks.value.map((n) => ({ id: n.id, name: n.name, channel: 'zalo' }))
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
    title: `Bật tự động trả lời cho ${nicks.value.find((n) => n.id === id)?.name || 'nick này'}?`,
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
  <div class="h-full w-full overflow-hidden bg-slate-950 text-sm text-slate-200">
    <div
      v-if="problem"
      class="mx-auto mt-10 max-w-md rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center"
    >
      <p class="font-semibold text-white">
        {{
          problem === 'outdated'
            ? 'Worker trên điện thoại chưa có phần tự động trả lời Zalo'
            : 'Chưa tải được'
        }}
      </p>
      <p class="mt-1 text-xs text-slate-400">
        {{ problem === 'outdated' ? 'Cài gói cập nhật mới rồi bấm Thử lại.' : problemText }}
      </p>
      <button
        type="button"
        class="mt-3 rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold hover:bg-slate-800"
        @click="open"
      >
        Thử lại
      </button>
    </div>
    <p v-else-if="!settings" class="flex justify-center p-8 text-slate-400">
      <Loader2 class="h-5 w-5 animate-spin" />
    </p>
    <div
      v-else-if="zalo.loadState === 'ready' && accounts.length === 0"
      class="mx-auto mt-10 max-w-md rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center"
    >
      <p class="font-semibold text-white">Chưa có nick Zalo nào</p>
      <p class="mt-1 text-xs text-slate-400">Đăng nhập nick Zalo trước rồi quay lại đây.</p>
      <RouterLink
        to="/zalo"
        class="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-400"
      >
        <UserPlus class="h-3.5 w-3.5" /> Thêm nick Zalo
      </RouterLink>
    </div>
    <AutoReplyEditor
      v-else
      platform="zalo"
      :accounts="accounts"
      :settings="settings"
      :save="save"
      :load-status="loadStatus"
      :confirm-enable="confirmEnable"
    >
      <template #avatar="{ account }">
        <FacebookAvatar
          :src="accountOf(account.id)?.avatarUrl || ''"
          :name="account.name"
          size="sm"
        />
      </template>
      <template #picker="{ scope, select, status }">
        <ZaloNickPicker
          :model-value="scope"
          :nicks="nicks"
          :status="status"
          @update:model-value="select"
        />
      </template>
      <template #notice="{ scope }">
        <p
          v-if="accountOf(scope)?.status === 'expired'"
          class="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-amber-200"
        >
          <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Nick này đã bị đăng xuất nên chưa tự trả lời được.
            <RouterLink to="/zalo" class="font-semibold underline">Đăng nhập lại</RouterLink>
          </span>
        </p>
        <p
          v-else-if="scope !== 'default'"
          class="flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-xs text-slate-300"
        >
          <Info class="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
          <span>
            Zalo không cho đọc tin cũ. Bạn bè có từ trước mà chưa nhắn qua SUPER SONAI lần nào thì máy
            không chào, để khỏi chào nhầm khách quen. Menu và câu hỏi hàng vẫn chạy.
          </span>
        </p>
      </template>
    </AutoReplyEditor>
  </div>
</template>
