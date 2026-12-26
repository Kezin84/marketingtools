<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { Loader2, TriangleAlert } from 'lucide-vue-next';
import AutoReplyEditor from '@/components/autoreply/AutoReplyEditor.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import PageNickPicker from '@/components/facebook/PageNickPicker.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import type { AutoReplySettingsDoc } from '@/types';
import type { AutoReplyAccount, AutoReplyStatus } from '@/utils/autoReplyMenu';
import { facebookApi, facebookPagePicture, WorkerOutdatedError } from '@/utils/facebookApi';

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
  })),
  ...personal.accounts.map((a) => ({
    id: `nick:${a.id}`,
    name: messenger.nickName(a.id),
    channel: 'nick' as const,
    group: 'Nick cá nhân',
  })),
]);
const pickerNicks = computed(() =>
  personal.accounts.map((a) => ({ id: a.id, name: messenger.nickName(a.id), count: 0 }))
);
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
  if (!inboxOn(key)) return 'Nick này chưa bật tin nhắn nên chưa tự trả lời được. Bật trong mục Tin nhắn.';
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
  <div class="h-full w-full overflow-hidden bg-slate-950 text-sm text-slate-200">
    <FacebookGate :skip="personal.accounts.length > 0">
      <div
        v-if="problem"
        class="mx-auto mt-10 max-w-md rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center"
      >
        <p class="font-semibold text-white">
          {{ problem === 'outdated' ? 'Worker trên điện thoại chưa có phần tự động trả lời Facebook' : 'Chưa tải được' }}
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
      <AutoReplyEditor
        v-else
        platform="facebook"
        :accounts="accounts"
        :settings="settings"
        :save="save"
        :load-status="loadStatus"
        :confirm-enable="confirmEnable"
      >
        <template #avatar="{ account }">
          <FacebookAvatar
            v-if="account.channel === 'page'"
            :src="facebookPagePicture(idOf(account.id))"
            :name="account.name"
            size="sm"
          />
          <MessengerNickAvatar v-else :id="idOf(account.id)" size="sm" />
        </template>
        <template #picker="{ scope, select, status }">
          <PageNickPicker
            :scope="scope === 'default' ? 'all' : scope"
            :total="0"
            :counts="{}"
            :nicks="pickerNicks"
            all-name="Mẫu chung"
            :status="status"
            @select="select($event === 'all' ? 'default' : $event)"
          />
        </template>
        <template #notice="{ scope }">
          <p
            v-if="noticeOf(scope)"
            class="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-amber-200"
          >
            <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {{ noticeOf(scope) }}
              <RouterLink v-if="scope.startsWith('nick:')" to="/facebook" class="font-semibold underline">Mở mục Tin nhắn</RouterLink>
            </span>
          </p>
        </template>
      </AutoReplyEditor>
    </FacebookGate>
  </div>
</template>
