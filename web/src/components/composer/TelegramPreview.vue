<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  BellOff,
  CheckCheck,
  FileText,
  Film,
  Globe,
  Hash,
  Moon,
  Sun,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import type { MediaAttachment } from '@/types';
import { extractFirstUrl, renderTelegramHtmlSafe } from '@/utils/telegramFormat';

const props = withDefaults(
  defineProps<{
    html: string;
    attachments: MediaAttachment[];
    senderAccountId?: string;
    senderName?: string;
    senderColor?: string;
    senderHasPhoto?: boolean;
    targetChatId?: string;
    targetTitle?: string;
    targetTopic?: string | null;
    linkPreview?: boolean;
    silent?: boolean;
    invertMedia?: boolean;
    scheduledLabel?: string | null;
    fullHeight?: boolean;
  }>(),
  {
    linkPreview: true,
    silent: false,
    invertMedia: false,
    fullHeight: false,
  }
);

const authStore = useAuthStore();
const lightTheme = ref(false);
const revealedMediaIds = ref<Record<string, boolean>>({});

const todayStr = computed(() =>
  new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date())
);

const resolvedPreviewHtml = computed(() => {
  const substituted = (props.html || '')
    .replace(/\{group_name\}/gi, props.targetTitle || 'Tên nhóm Telegram')
    .replace(/\{date\}/gi, todayStr.value);
  return renderTelegramHtmlSafe(substituted);
});

const detectedUrl = computed(() =>
  props.linkPreview !== false ? extractFirstUrl(props.html) : null
);

const currentTime = computed(() =>
  new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date())
);

function getUrl(att: MediaAttachment): string {
  return buildUploadedMediaUrl(att.filename, authStore.idToken);
}

function handleHtmlClick(ev: MouseEvent) {
  const target = ev.target as HTMLElement | null;
  const spoiler = target?.closest('.tg-spoiler');
  if (spoiler) {
    spoiler.classList.toggle('revealed');
  }
}

function toggleRevealMedia(id: string) {
  revealedMediaIds.value = {
    ...revealedMediaIds.value,
    [id]: !revealedMediaIds.value[id],
  };
}
</script>

<template>
  <div
    class="flex flex-col overflow-hidden"
    :class="
      fullHeight
        ? 'h-full bg-slate-950'
        : 'rounded-2xl border border-slate-800 bg-slate-900'
    "
  >
    <!-- Simulated Telegram Chat Header (mirrors ChatWindow header) -->
    <div class="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-4 py-2.5">
      <div class="flex min-w-0 items-center gap-2.5">
        <TelegramAvatar
          v-if="senderAccountId && targetChatId"
          :account-id="senderAccountId"
          :entity-id="targetChatId"
          :name="targetTitle || 'Nhóm đích'"
          :fallback-color="senderColor"
          size="sm"
        />
        <span
          v-else
          class="h-2.5 w-2.5 shrink-0 rounded-full"
          :style="{ backgroundColor: senderColor || '#38bdf8' }"
        />
        <div class="min-w-0">
          <p class="truncate text-xs font-bold text-slate-100">
            {{ targetTitle || 'Xem trước chuẩn Telegram' }}
          </p>
          <div class="flex items-center gap-1.5 text-[10px] text-slate-400">
            <span v-if="targetTopic" class="inline-flex items-center gap-0.5 text-sky-400">
              <Hash class="h-2.5 w-2.5" />
              {{ targetTopic }}
            </span>
            <span v-else>{{ senderName || 'Tài khoản Telegram' }}</span>
            <span v-if="silent" class="inline-flex items-center gap-0.5 text-amber-400">
              · <BellOff class="h-2.5 w-2.5" /> Im lặng
            </span>
          </div>
        </div>
      </div>

      <button
        type="button"
        class="flex shrink-0 items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-950/60 px-2 py-1 text-[11px] text-slate-300 transition hover:bg-slate-800"
        title="Đổi giao diện Telegram Sáng / Tối"
        @click="lightTheme = !lightTheme"
      >
        <Sun v-if="lightTheme" class="h-3.5 w-3.5 text-amber-400" />
        <Moon v-else class="h-3.5 w-3.5 text-sky-400" />
        <span>{{ lightTheme ? 'Sáng' : 'Tối' }}</span>
      </button>
    </div>

    <!-- Simulated Telegram Chat Canvas -->
    <div
      class="flex-1 overflow-y-auto p-4 transition-colors"
      :class="[
        fullHeight ? '' : 'min-h-64',
        lightTheme
          ? 'tg-light bg-[#d6e4d3] text-slate-900'
          : 'bg-[#0e1621] text-slate-100',
      ]"
    >
      <div class="mb-3 flex flex-col items-center gap-1.5">
        <span
          class="inline-block rounded-full px-3 py-0.5 text-[10px] font-medium"
          :class="lightTheme ? 'bg-black/15 text-slate-800' : 'bg-slate-800/80 text-slate-300'"
        >
          Hôm nay · {{ todayStr }}
        </span>
        <span
          v-if="scheduledLabel"
          class="inline-block rounded-full px-3 py-0.5 text-[11px] font-medium"
          :class="lightTheme ? 'bg-sky-600/15 text-sky-900' : 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30'"
        >
          ⏰ {{ scheduledLabel }}
        </span>
      </div>

      <div class="mx-auto flex max-w-md items-end gap-2">
        <!-- Real Sender Avatar -->
        <div v-if="senderAccountId" class="shrink-0 pb-0.5">
          <TelegramAvatar
            :account-id="senderAccountId"
            entity-id="me"
            :has-photo="senderHasPhoto"
            :name="senderName || 'Account'"
            :fallback-color="senderColor"
            size="xs"
          />
        </div>

        <div
          class="min-w-0 flex-1 overflow-hidden rounded-2xl rounded-bl-sm shadow-md"
          :class="lightTheme ? 'bg-white text-slate-900' : 'bg-[#182533] text-slate-100'"
        >
          <!-- Sender Name -->
          <div class="px-3.5 pt-2.5 pb-1">
            <span
              class="text-xs font-semibold"
              :style="{ color: senderColor || '#38bdf8' }"
            >
              {{ senderName || 'Tài khoản Telegram' }}
            </span>
          </div>

          <div class="flex flex-col" :class="invertMedia ? 'flex-col-reverse' : ''">
            <!-- Media Grid -->
            <div v-if="attachments.length > 0" class="px-1.5 py-1">
              <div
                class="grid gap-1 overflow-hidden rounded-xl"
                :class="
                  attachments.length === 1
                    ? 'grid-cols-1'
                    : attachments.length === 2
                      ? 'grid-cols-2'
                      : 'grid-cols-3'
                "
              >
                <div
                  v-for="att in attachments.slice(0, 10)"
                  :key="att.id"
                  class="relative flex cursor-pointer items-center justify-center overflow-hidden bg-slate-900/60"
                  :class="attachments.length === 1 ? 'max-h-68 min-h-40' : 'h-24'"
                  @click="att.spoiler && toggleRevealMedia(att.id)"
                >
                  <img
                    v-if="att.kind === 'photo'"
                    :src="getUrl(att)"
                    :alt="att.originalName"
                    class="h-full w-full object-cover transition duration-300"
                    :class="att.spoiler && !revealedMediaIds[att.id] ? 'blur-lg scale-110' : ''"
                  />
                  <div v-else-if="att.kind === 'video'" class="flex flex-col items-center gap-1 p-2 text-sky-300">
                    <Film class="h-6 w-6" />
                    <span class="max-w-full truncate text-[10px]">{{ att.originalName }}</span>
                  </div>
                  <div v-else class="flex flex-col items-center gap-1 p-2 text-slate-300">
                    <FileText class="h-6 w-6" />
                    <span class="max-w-full truncate text-[10px]">{{ att.originalName }}</span>
                  </div>
                  <span
                    v-if="att.spoiler && !revealedMediaIds[att.id]"
                    class="absolute rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur"
                  >
                    Spoiler · bấm để xem
                  </span>
                </div>
              </div>
            </div>

            <!-- Message Text -->
            <div class="px-3.5 py-2 text-[13.5px]">
              <div
                v-if="resolvedPreviewHtml"
                class="tg-html"
                @click="handleHtmlClick"
                v-html="resolvedPreviewHtml"
              />
              <p v-else class="text-xs italic opacity-45">
                Nội dung bài viết sẽ hiển thị trực tiếp tại đây khi bạn gõ...
              </p>

              <!-- Simulated Link Preview -->
              <div
                v-if="detectedUrl"
                class="mt-2 rounded-lg border-l-2 border-sky-400 px-2.5 py-1.5 text-xs"
                :class="lightTheme ? 'bg-sky-50 text-slate-700' : 'bg-sky-500/10 text-slate-300'"
              >
                <div class="flex items-center gap-1 font-semibold text-sky-400">
                  <Globe class="h-3 w-3" />
                  <span>Link Preview</span>
                </div>
                <p class="truncate opacity-80">{{ detectedUrl }}</p>
              </div>
            </div>
          </div>

          <!-- Timestamp Footer -->
          <div class="flex items-center justify-end gap-1 px-3.5 pb-2 text-[10.5px] opacity-60">
            <span>{{ currentTime }}</span>
            <CheckCheck class="h-3.5 w-3.5 text-sky-400" />
          </div>
        </div>
      </div>

      <p
        v-if="html.includes('<tg-spoiler>')"
        class="mt-3 text-center text-[10px] opacity-55"
      >
        Mẹo: Bấm vào đoạn chữ bị che để thử hiệu ứng Spoiler như trên Telegram.
      </p>
    </div>
  </div>
</template>
