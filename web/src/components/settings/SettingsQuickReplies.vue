<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2, PenLine, Plus, Search, Trash2, Zap } from 'lucide-vue-next';
import AccountSelectDropdown from '@/components/common/AccountSelectDropdown.vue';
import TelegramMediaGrid, { type MediaGridItem } from '@/components/common/TelegramMediaGrid.vue';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useAuthStore } from '@/stores/auth';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment, QuickReplyDoc } from '@/types';
import { extractPlainText, renderTelegramHtmlSafe } from '@/utils/telegramFormat';

/** Câu trả lời soạn sẵn, gõ / trong khung chat là chèn được. */
const accounts = useAccountsStore();
const auth = useAuthStore();
const confirm = useConfirmStore();
const inbox = useInboxStore();
const toast = useToastStore();

const whose = (qr: QuickReplyDoc): string =>
  qr.accountId === 'all' ? 'Mọi nick' : accounts.getAccountById(qr.accountId)?.nick || qr.accountId;
const search = ref('');
const shown = computed(() => {
  const q = search.value.trim().toLowerCase();
  return q
    ? inbox.quickReplies.filter((qr) =>
        `${qr.shortcut} ${qr.title} ${qr.content} ${whose(qr)}`.toLowerCase().includes(q)
      )
    : inbox.quickReplies;
});
const pictures = (qr: QuickReplyDoc): MediaGridItem[] =>
  (qr.attachments || []).map((att) => ({
    id: att.id,
    src: buildUploadedMediaUrl(att.filename, auth.idToken),
    kind: att.kind,
    alt: att.originalName,
    spoiler: att.spoiler,
  }));

interface Draft {
  id: string;
  shortcut: string;
  title: string;
  accountId: string;
  content: string;
  attachments: MediaAttachment[];
}
const draft = ref<Draft | null>(null);
const saving = ref(false);
function edit(qr?: QuickReplyDoc): void {
  draft.value = {
    id: qr?.id || '',
    shortcut: qr?.shortcut || '',
    title: qr?.title || '',
    accountId: qr?.accountId || 'all',
    content: qr?.content || '',
    attachments: (qr?.attachments || []).map((a) => ({ ...a })),
  };
}
defineExpose({ add: () => edit() });

const hasText = computed(() => Boolean(extractPlainText(draft.value?.content || '').trim()));
const problem = computed(() => {
  if (!draft.value?.shortcut.trim()) return 'Chưa có chữ gõ tắt';
  return hasText.value || draft.value.attachments.length ? '' : 'Chưa có nội dung hoặc ảnh';
});
async function close(): Promise<void> {
  const d = draft.value;
  if (!d || saving.value) return;
  const old = inbox.quickReplies.find((q) => q.id === d.id);
  const same = old
    ? d.shortcut === old.shortcut &&
      d.title === old.title &&
      d.content === (old.content || '') &&
      d.attachments.length === (old.attachments?.length || 0)
    : !d.shortcut.trim() && !hasText.value && !d.attachments.length;
  if (
    !same &&
    !(await confirm.ask({
      title: 'Bỏ phần đang soạn?',
      message: 'Mẫu này chưa lưu.',
      confirmText: 'Bỏ',
      variant: 'warning',
    }))
  )
    return;
  draft.value = null;
}
async function save(): Promise<void> {
  const d = draft.value;
  if (!d || problem.value || saving.value) return;
  saving.value = true;
  try {
    await inbox.saveQuickReply(
      {
        shortcut: d.shortcut,
        title: d.title.trim() || d.shortcut.trim(),
        accountId: d.accountId,
        content: hasText.value ? d.content : '',
        attachments: d.attachments,
      },
      d.id || undefined
    );
    draft.value = null;
    toast.success('Đã lưu mẫu');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}
async function remove(qr: QuickReplyDoc): Promise<void> {
  const ok = await confirm.ask({
    title: `Xoá mẫu /${qr.shortcut}?`,
    message: qr.title,
    confirmText: 'Xoá',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await inbox.deleteQuickReply(qr.id);
    toast.success(`Đã xoá /${qr.shortcut}`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <label
    v-if="inbox.quickReplies.length > 5"
    class="flex h-[42px] items-center gap-2.5 rounded-full bg-[#17212b] px-3.5 ring-(--chat-accent) focus-within:ring-1"
  >
    <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
    <input
      v-model="search"
      type="search"
      placeholder="Tìm mẫu"
      aria-label="Tìm mẫu"
      class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
    />
  </label>

  <div v-if="!inbox.quickReplies.length" class="pcard py-12 text-center">
    <Zap class="mx-auto h-8 w-8 text-[#7f8fa0]" />
    <p class="mt-3 font-semibold text-white">Chưa có mẫu nào</p>
    <p class="mt-1 text-[13px] text-[#93a3b4]">
      Soạn sẵn số tài khoản, bảng giá. Lúc chat gõ / là chọn được.
    </p>
    <button type="button" class="pbtn is-main mt-4" @click="edit()">
      <Plus class="h-4 w-4" /> Thêm mẫu
    </button>
  </div>
  <p v-else-if="!shown.length" class="py-10 text-center text-[#93a3b4]">Không có mẫu nào khớp.</p>

  <article v-for="qr in shown" :key="qr.id" class="pcard">
    <header class="flex items-center gap-2">
      <div class="min-w-0 flex-1">
        <h3 class="truncate font-semibold text-white">
          <span class="text-(--chat-tick)">/{{ qr.shortcut }}</span>
          <template v-if="qr.title && qr.title !== qr.shortcut"> {{ qr.title }}</template>
        </h3>
        <p class="truncate text-[13px] text-[#93a3b4]">{{ whose(qr) }}</p>
      </div>
      <button
        type="button"
        class="icon-btn"
        :aria-label="`Sửa /${qr.shortcut}`"
        title="Sửa"
        @click="edit(qr)"
      >
        <PenLine class="h-4.5 w-4.5" />
      </button>
      <button
        type="button"
        class="icon-btn"
        :aria-label="`Xoá /${qr.shortcut}`"
        title="Xoá"
        @click="remove(qr)"
      >
        <Trash2 class="h-4.5 w-4.5" />
      </button>
    </header>
    <div
      v-if="qr.attachments?.length || qr.content"
      class="mt-2.5 w-fit max-w-[min(420px,100%)] overflow-hidden rounded-2xl rounded-br-md bg-(--chat-own)"
    >
      <TelegramMediaGrid
        v-if="qr.attachments?.length"
        :items="pictures(qr)"
        :compact="true"
        :inline-single-video="false"
      />
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div
        v-if="qr.content"
        class="tg-html px-3 py-2 break-words text-white"
        v-html="renderTelegramHtmlSafe(qr.content)"
      />
    </div>
  </article>

  <PageDialog v-if="draft" :title="draft.id ? 'Sửa mẫu' : 'Thêm mẫu'" wide @close="close">
    <form id="quick-form" class="space-y-3.5" @submit.prevent="save">
      <div class="grid gap-3.5 sm:grid-cols-2">
        <label class="text-[13px] text-[#93a3b4]">
          Chữ gõ tắt
          <input v-model="draft.shortcut" type="text" placeholder="stk" class="field mt-1.5" />
        </label>
        <label class="text-[13px] text-[#93a3b4]">
          Tên cho dễ nhớ
          <input
            v-model="draft.title"
            type="text"
            placeholder="Số tài khoản"
            class="field mt-1.5"
          />
        </label>
      </div>
      <div class="text-[13px] text-[#93a3b4]">
        <p class="mb-1.5">Dùng cho nick</p>
        <AccountSelectDropdown
          v-model="draft.accountId"
          :top-option="{ value: 'all', label: 'Mọi nick', subtitle: 'Nick nào cũng dùng được' }"
        />
      </div>
      <TelegramEditor
        v-model="draft.content"
        v-model:attachments="draft.attachments"
        spin="one"
        :compact="true"
        placeholder="Nội dung mẫu"
      />
    </form>
    <template #foot>
      <div class="flex items-center gap-3">
        <p class="min-w-0 flex-1 text-[13px] text-[#93a3b4]">{{ problem }}</p>
        <button
          type="submit"
          form="quick-form"
          class="pbtn is-main"
          :disabled="Boolean(problem) || saving"
        >
          <Loader2 v-if="saving" class="h-4 w-4 animate-spin" /> Lưu mẫu
        </button>
      </div>
    </template>
  </PageDialog>
</template>
