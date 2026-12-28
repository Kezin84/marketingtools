<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Archive,
  Check,
  Forward,
  Loader2,
  Search,
  X,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useToastStore } from '@/stores/toast';
import type { MessageDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';

const props = defineProps<{
  messages: MessageDoc[];
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'done'): void;
}>();

const accountsStore = useAccountsStore();
const toast = useToastStore();

const search = ref('');
const folderFilter = ref<'all' | 'main' | 'archived'>('main');
const selectedChatIds = ref<string[]>([]);
const selectedTopics = ref<Record<string, number>>({});
const dropAuthor = ref(false);
const forwarding = ref(false);

const orderedMessages = computed(() =>
  [...props.messages].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
);

const firstMessage = computed(() => orderedMessages.value[0] || null);

watch(
  () => firstMessage.value?.id,
  () => {
    if (!firstMessage.value) return;
    search.value = '';
    folderFilter.value = 'main';
    selectedChatIds.value = [];
    selectedTopics.value = {};
    dropAuthor.value = false;
    accountsStore.watchDialogs(firstMessage.value.accountId);
  },
  { immediate: true }
);

const dialogs = computed(() => {
  if (!firstMessage.value) return [];
  const list = accountsStore.dialogsByAccount[firstMessage.value.accountId] || [];
  const q = search.value.trim().toLowerCase();
  return list
    .filter((d) => {
      if (d.canSendMessages === false) return false;
      if (!q) {
        if (folderFilter.value === 'main' && d.archived) return false;
        if (folderFilter.value === 'archived' && !d.archived) return false;
      }
      if (q) {
        const hay = `${d.title} ${d.username || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinDiff !== 0) return pinDiff;
      return (b.lastMessageAt || 0) - (a.lastMessageAt || 0);
    });
});

function toggleTarget(chatId: string, defaultTopicId?: number | null) {
  if (selectedChatIds.value.includes(chatId)) {
    selectedChatIds.value = selectedChatIds.value.filter((id) => id !== chatId);
  } else {
    selectedChatIds.value = [...selectedChatIds.value, chatId];
    if (defaultTopicId && !selectedTopics.value[chatId]) {
      selectedTopics.value = { ...selectedTopics.value, [chatId]: defaultTopicId };
    }
  }
}

async function submitForward() {
  if (!firstMessage.value || orderedMessages.value.length === 0 || selectedChatIds.value.length === 0) {
    return;
  }
  forwarding.value = true;
  try {
    const targets = selectedChatIds.value.map((chatId) => ({
      chatId,
      topMsgId: selectedTopics.value[chatId] || null,
    }));

    const messageIds = orderedMessages.value.map((m) => m.telegramMsgId);
    const res = await dispatchWorkerCommand<{
      forwarded?: number;
      failed?: number;
      errors?: string[];
    }>(
      'forward_messages',
      {
        fromChatId: firstMessage.value.chatId,
        messageIds,
        targets,
        dropAuthor: dropAuthor.value,
      },
      firstMessage.value.accountId
    );

    if (res.forwarded && res.forwarded > 0) {
      toast.success(
        messageIds.length > 1
          ? `Đã chuyển tiếp ${messageIds.length} tin nhắn tới ${res.forwarded}/${targets.length} đích!`
          : `Đã chuyển tiếp thành công tới ${res.forwarded}/${targets.length} đích!`
      );
      emit('done');
    }
    if (res.failed && res.failed > 0) {
      toast.error(`Có ${res.failed} đích lỗi: ${(res.errors || []).join(' | ')}`);
    }
    emit('close');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    forwarding.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="firstMessage"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      @click.self="emit('close')"
    >
      <div class="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#1d2935] shadow-2xl">
        <!-- Header -->
        <div class="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div class="flex items-center gap-2">
            <Forward class="h-4 w-4 text-(--chat-tick)" />
            <h3 class="text-sm font-bold text-white">
              {{
                orderedMessages.length > 1
                  ? `Chuyển tiếp ${orderedMessages.length} tin nhắn`
                  : 'Chuyển tiếp tin nhắn (Forward)'
              }}
            </h3>
          </div>
          <button type="button" class="text-[#93a3b4] hover:text-white" @click="emit('close')">
            <X class="h-4 w-4" />
          </button>
        </div>

        <!-- Source Preview -->
        <div class="border-b border-white/10 bg-[#0e1621] px-5 py-2.5 text-xs">
          <template v-if="orderedMessages.length === 1">
            <p class="font-semibold text-(--chat-tick)">
              Tin từ {{ firstMessage.senderName }} ({{ accountsStore.getAccountById(firstMessage.accountId)?.nick }})
            </p>
            <p class="mt-0.5 line-clamp-2 text-slate-300">
              {{ firstMessage.text || `[${firstMessage.mediaKind || 'Media'}]` }}
            </p>
          </template>
          <template v-else>
            <p class="font-semibold text-(--chat-tick)">
              {{ orderedMessages.length }} tin nhắn đã chọn ({{ accountsStore.getAccountById(firstMessage.accountId)?.nick }})
            </p>
            <div class="mt-1 space-y-0.5 text-[11px] text-slate-300">
              <p
                v-for="m in orderedMessages.slice(0, 2)"
                :key="m.id"
                class="truncate"
              >
                <span class="font-medium text-[#93a3b4]">{{ m.senderName }}:</span>
                {{ m.text || `[${m.mediaKind || 'Media'}]` }}
              </p>
              <p v-if="orderedMessages.length > 2" class="text-[#7f8fa0]">
                + {{ orderedMessages.length - 2 }} tin nhắn khác...
              </p>
            </div>
          </template>
        </div>

        <!-- Search + Folder Tabs -->
        <div class="space-y-2.5 border-b border-white/10 p-3.5 text-xs">
          <div class="relative">
            <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#7f8fa0]" />
            <input
              v-model="search"
              type="text"
              placeholder="Tìm nhóm / khách hàng cần chuyển tiếp..."
              class="w-full rounded-xl border border-white/10 bg-[#0e1621] py-2 pr-3 pl-8 text-slate-100 outline-none focus:border-(--chat-main)"
            />
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex rounded-lg bg-[#0e1621] p-0.5 text-[11px] font-semibold">
              <button
                v-for="f in [
                  { id: 'main', label: 'Bên ngoài' },
                  { id: 'archived', label: 'Archive' },
                  { id: 'all', label: 'Tất cả' },
                ]"
                :key="f.id"
                type="button"
                class="rounded-md px-2.5 py-1 transition"
                :class="
                  folderFilter === f.id
                    ? 'bg-(--chat-main) text-white'
                    : 'text-[#93a3b4] hover:text-slate-200'
                "
                @click="folderFilter = f.id as typeof folderFilter"
              >
                {{ f.label }}
              </button>
            </div>
            <label class="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
              <input v-model="dropAuthor" type="checkbox" class="accent-(--chat-main)" />
              <span>Ẩn tên người gửi gốc</span>
            </label>
          </div>
        </div>

        <!-- Destinations List -->
        <div class="flex-1 space-y-1 overflow-y-auto p-2.5">
          <p v-if="dialogs.length === 0" class="py-8 text-center text-xs text-[#7f8fa0]">
            Không tìm thấy nhóm/chat nào phù hợp.
          </p>

          <div
            v-for="dlg in dialogs"
            :key="dlg.id"
            class="rounded-xl border transition"
            :class="
              selectedChatIds.includes(dlg.id)
                ? 'border-(--chat-main)/50 bg-(--chat-main)/20'
                : 'border-transparent hover:bg-white/8'
            "
          >
            <button
              type="button"
              class="flex w-full items-center justify-between gap-2.5 px-3 py-2 text-left text-xs"
              @click="toggleTarget(dlg.id, dlg.isForum ? dlg.topics[0]?.id : null)"
            >
              <div class="flex min-w-0 items-center gap-2.5">
                <TelegramAvatar
                  :account-id="firstMessage.accountId"
                  :entity-id="dlg.id"
                  :has-photo="dlg.hasPhoto !== false"
                  :name="dlg.title"
                  size="sm"
                />
                <div class="min-w-0">
                  <p class="flex items-center gap-1 truncate font-semibold text-slate-100">
                    <span class="truncate">{{ dlg.title }}</span>
                    <span
                      v-if="dlg.archived"
                      class="inline-flex shrink-0 items-center gap-0.5 rounded bg-white/8 px-1 py-0.5 text-[10px] text-[#93a3b4]"
                    >
                      <Archive class="h-2.5 w-2.5" />
                      Archive
                    </span>
                  </p>
                  <p class="text-[11px] text-[#7f8fa0]">
                    {{ dlg.type }}{{ dlg.isForum ? ` · Forum (${dlg.topics.length} topics)` : '' }}
                  </p>
                </div>
              </div>

              <span
                class="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition"
                :class="
                  selectedChatIds.includes(dlg.id)
                    ? 'border-(--chat-main) bg-(--chat-main) text-white'
                    : 'border-white/10'
                "
              >
                <Check v-if="selectedChatIds.includes(dlg.id)" class="h-3.5 w-3.5" />
              </span>
            </button>

            <!-- Optional Forum Topic Picker when selected -->
            <div
              v-if="selectedChatIds.includes(dlg.id) && dlg.isForum && dlg.topics.length > 0"
              class="border-t border-white/10 px-3 py-2 text-[11px]"
            >
              <select
                v-model.number="selectedTopics[dlg.id]"
                class="w-full rounded-lg border border-white/10 bg-[#0e1621] px-2.5 py-1 text-slate-200"
              >
                <option v-for="t in dlg.topics" :key="t.id" :value="t.id">
                  Topic: # {{ t.title }}
                </option>
              </select>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div class="flex items-center justify-between border-t border-white/10 px-5 py-3.5">
          <span class="text-xs text-[#93a3b4]">
            Đã chọn <strong class="text-white">{{ selectedChatIds.length }}</strong> đích
          </span>
          <div class="flex gap-2">
            <button
              type="button"
              class="rounded-xl border border-white/10 px-3.5 py-2 text-xs text-slate-300 hover:bg-white/8"
              @click="emit('close')"
            >
              Huỷ
            </button>
            <button
              type="button"
              :disabled="forwarding || selectedChatIds.length === 0"
              class="flex items-center gap-1.5 rounded-xl bg-(--chat-main) px-4 py-2 text-xs font-bold text-white hover:brightness-110 disabled:opacity-50"
              @click="submitForward"
            >
              <Loader2 v-if="forwarding" class="h-3.5 w-3.5 animate-spin" />
              <Forward v-else class="h-3.5 w-3.5" />
              <span>Chuyển tiếp ({{ selectedChatIds.length }})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
