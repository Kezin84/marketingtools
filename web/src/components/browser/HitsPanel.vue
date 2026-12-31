<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  BellRing,
  Bookmark,
  Download,
  ExternalLink,
  Loader2,
  Search,
  Send,
  Trash2,
} from 'lucide-vue-next';
import SidePanel from '@/components/page/SidePanel.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcScriptsStore } from '@/stores/pcScripts';
import { useToastStore } from '@/stores/toast';
import { downloadCsv } from '@/utils/csv';
import { foldText } from '@/utils/listChips';
import { pcWorkflowApi } from '@/utils/pcWorkflowApi';
import { formatDateTimeVN, formatRelativeTime } from '@/utils/time';

/** Các bài viết kịch bản đã bắt được, và phần báo qua Telegram. */
const emit = defineEmits<{ close: [] }>();
const browser = usePcBrowserStore();
const scripts = usePcScriptsStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const search = ref('');
const rows = computed(() => {
  const q = foldText(search.value.trim());
  return scripts.hits.filter(
    (h) =>
      !q ||
      foldText(
        `${h.author} ${h.groupName} ${h.text} ${h.matchedKeywords.join(' ')} ${h.profileName}`
      ).includes(q)
  );
});
async function safe(job: () => Promise<unknown>, done?: string): Promise<void> {
  try {
    await job();
    if (done) toast.success(done);
  } catch (err) {
    toast.error((err as Error).message);
  }
}
const remove = (id: string) =>
  safe(() => scripts.act(() => pcWorkflowApi.deleteHit(browser.conn, id)));
async function clearAll(): Promise<void> {
  const res = await confirmModal.askWithChoice({
    title: 'Xoá danh sách bài?',
    message: 'Chọn cách xoá:',
    confirmText: 'Xoá danh sách',
    variant: 'danger',
    choices: [
      { value: 'keep', label: 'Chỉ xoá danh sách, bài cũ không báo lại' },
      { value: 'reset', label: 'Quên hết, gặp lại bài cũ thì báo lại từ đầu' },
    ],
    defaultChoice: 'keep',
  });
  if (!res.confirmed) return;
  await safe(
    () => scripts.act(() => pcWorkflowApi.clearHits(browser.conn, res.choice === 'reset')),
    'Đã xoá danh sách'
  );
}
function exportCsv(): void {
  downloadCsv(
    `bai-bat-duoc_${new Date().toISOString().slice(0, 10)}.csv`,
    ['Thời gian', 'Từ khóa', 'Người đăng', 'Nhóm', 'Nội dung', 'Link', 'Hồ sơ', 'Kịch bản'],
    rows.value.map((h) => [
      formatDateTimeVN(h.foundAt),
      h.matchedKeywords.join(', '),
      h.author,
      h.groupName,
      h.text,
      h.postUrl || h.sourceUrl,
      h.profileName,
      h.workflowName,
    ])
  );
}

// ---- Báo qua Telegram ----
const open = ref(false);
const enabled = ref(false);
const token = ref('');
const chatId = ref('');
const busy = ref<'' | 'save' | 'test'>('');
function toggle(): void {
  open.value = !open.value;
  enabled.value = scripts.alert?.enabled || false;
  chatId.value = scripts.alert?.chatId || '';
  token.value = '';
}
async function saveAlert(): Promise<void> {
  busy.value = 'save';
  await safe(async () => {
    await scripts.act(() =>
      pcWorkflowApi.saveAlertConfig(browser.conn, {
        enabled: enabled.value,
        chatId: chatId.value.trim(),
        ...(token.value.trim() ? { botToken: token.value.trim() } : {}),
      })
    );
    open.value = false;
  }, 'Đã lưu');
  busy.value = '';
}
async function test(): Promise<void> {
  busy.value = 'test';
  await safe(
    () =>
      pcWorkflowApi.testAlert(browser.conn, {
        ...(token.value.trim() ? { botToken: token.value.trim() } : {}),
        ...(chatId.value.trim() ? { chatId: chatId.value.trim() } : {}),
      }),
    'Đã gửi, xem Telegram của bạn'
  );
  busy.value = '';
}
const alertOn = computed(() => Boolean(scripts.alert?.enabled && scripts.alert.hasToken));
</script>

<template>
  <SidePanel
    title="Bài đã bắt được"
    :sub="`${scripts.hitsToday} bài mới hôm nay`"
    wide
    @close="emit('close')"
  >
    <template #actions>
      <button
        type="button"
        class="icon-btn"
        title="Tải về mở bằng Excel"
        aria-label="Tải về mở bằng Excel"
        :disabled="!rows.length"
        @click="exportCsv"
      >
        <Download class="h-4.5 w-4.5" />
      </button>
      <button
        type="button"
        class="icon-btn"
        title="Xoá danh sách"
        aria-label="Xoá danh sách"
        :disabled="!scripts.hits.length"
        @click="clearAll"
      >
        <Trash2 class="h-4.5 w-4.5" />
      </button>
    </template>

    <div class="space-y-3">
      <section class="rounded-xl bg-[#0e1621] p-3">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-3 text-left"
          :aria-expanded="open"
          @click="toggle"
        >
          <BellRing
            class="h-4.5 w-4.5 shrink-0"
            :class="alertOn ? 'text-[#5fd98a]' : 'text-[#93a3b4]'"
          />
          <span class="min-w-0 flex-1">
            <span class="block font-semibold text-white">Báo qua Telegram</span>
            <span class="block text-[13px] text-[#93a3b4]">{{
              alertOn ? 'Đang bật, có bài khớp là nhắn ngay' : 'Đang tắt'
            }}</span>
          </span>
          <span class="text-[13px] text-(--chat-tick)">{{ open ? 'Đóng' : 'Cài đặt' }}</span>
        </button>
        <form
          v-if="open"
          class="mt-3 space-y-3 border-t border-white/8 pt-3"
          @submit.prevent="saveAlert"
        >
          <div class="flex items-center justify-between gap-3">
            Bật báo tin
            <SwitchToggle v-model="enabled" label="Bật báo tin" />
          </div>
          <label class="block">
            <span class="mb-1.5 block text-[13px] text-[#93a3b4]">Mã bot, lấy từ BotFather</span>
            <input
              v-model="token"
              type="password"
              autocomplete="off"
              class="field !bg-[#17212b]"
              :placeholder="scripts.alert?.hasToken ? `Đã lưu ${scripts.alert.tokenPreview}` : ''"
            />
          </label>
          <label class="block">
            <span class="mb-1.5 block text-[13px] text-[#93a3b4]"
              >Số ID người hoặc nhóm nhận tin</span
            >
            <input v-model="chatId" type="text" class="field !bg-[#17212b]" />
          </label>
          <div class="flex justify-end gap-2">
            <button type="button" class="pbtn" :disabled="Boolean(busy)" @click="test">
              <Loader2 v-if="busy === 'test'" class="h-4 w-4 animate-spin" />
              <Send v-else class="h-4 w-4" />
              Gửi thử
            </button>
            <button type="submit" class="pbtn is-main" :disabled="Boolean(busy)">
              <Loader2 v-if="busy === 'save'" class="h-4 w-4 animate-spin" />
              Lưu
            </button>
          </div>
        </form>
      </section>

      <label
        v-if="scripts.hits.length"
        class="flex h-[40px] items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
      >
        <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
        <input
          v-model="search"
          type="search"
          placeholder="Tìm trong các bài"
          aria-label="Tìm trong các bài"
          class="w-full min-w-0 bg-transparent outline-none placeholder:text-[#7f8fa0]"
        />
      </label>

      <div v-if="!rows.length" class="py-10 text-center text-[#93a3b4]">
        <Bookmark class="mx-auto mb-2 h-8 w-8 opacity-50" />
        {{ scripts.hits.length ? 'Không có bài nào khớp.' : 'Chưa bắt được bài nào.' }}
      </div>
      <article v-for="h in rows" :key="h.id" class="rounded-xl bg-[#0e1621] p-3">
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <p class="truncate font-semibold text-white">{{ h.author }}</p>
            <p class="truncate text-[13px] text-[#93a3b4]">
              {{
                [
                  h.groupName,
                  formatRelativeTime(h.foundAt),
                  h.telegramSent ? 'đã báo Telegram' : '',
                ]
                  .filter(Boolean)
                  .join(', ')
              }}
            </p>
          </div>
          <a
            v-if="h.postUrl || h.sourceUrl"
            :href="h.postUrl || h.sourceUrl"
            target="_blank"
            rel="noopener noreferrer"
            data-in-app
            class="pbtn !min-h-8 !px-2.5 !text-[13px]"
          >
            <ExternalLink class="h-3.5 w-3.5" />
            Mở bài
          </a>
          <button
            type="button"
            class="icon-btn !h-8 !w-8"
            aria-label="Xoá bài này"
            @click="remove(h.id)"
          >
            <Trash2 class="h-4 w-4" />
          </button>
        </div>
        <p class="mt-2 line-clamp-6 break-words whitespace-pre-line">{{ h.text }}</p>
        <p class="mt-2 flex flex-wrap items-center gap-1.5 text-[13px] text-[#93a3b4]">
          <span
            v-for="k in h.matchedKeywords"
            :key="k"
            class="rounded-full bg-[#1d4a35] px-2 py-0.5 text-[12.5px] font-semibold text-[#7ee0a0]"
            >{{ k }}</span
          >
          {{ h.profileName }}
        </p>
      </article>
    </div>
  </SidePanel>
</template>
