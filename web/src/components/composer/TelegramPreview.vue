<script setup lang="ts">
import { computed, ref } from 'vue';
import { CheckCheck, FileText, Film, Globe, Moon, Sun } from 'lucide-vue-next';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import type { MediaAttachment } from '@/types';
import { extractFirstUrl, renderTelegramHtmlSafe } from '@/utils/telegramFormat';

const props = defineProps<{
  html: string;
  attachments: MediaAttachment[];
  senderName?: string;
  senderColor?: string;
  linkPreview?: boolean;
  invertMedia?: boolean;
  scheduledLabel?: string | null;
}>();

const authStore = useAuthStore();
const lightTheme = ref(false);

const renderedHtml = computed(() => renderTelegramHtmlSafe(props.html));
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
</script>

<template>
  <div class="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900">
    <!-- Preview Header -->
    <div class="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
      <div class="flex items-center gap-2">
        <span
          class="h-2.5 w-2.5 rounded-full"
          :style="{ backgroundColor: senderColor || '#38bdf8' }"
        />
        <span class="text-xs font-semibold text-slate-200">
          Xem trước chuẩn Telegram
        </span>
      </div>
      <button
        type="button"
        class="flex items-center gap-1 rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
        @click="lightTheme = !lightTheme"
      >
        <Sun v-if="lightTheme" class="h-3.5 w-3.5 text-amber-400" />
        <Moon v-else class="h-3.5 w-3.5 text-sky-400" />
        <span>{{ lightTheme ? 'Sáng' : 'Tối' }}</span>
      </button>
    </div>

    <!-- Simulated Telegram Chat Canvas -->
    <div
      class="min-h-64 p-4 transition-colors"
      :class="
        lightTheme
          ? 'tg-light bg-[#d6e4d3] text-slate-900'
          : 'bg-[#0e1621] text-slate-100'
      "
    >
      <div
        v-if="scheduledLabel"
        class="mb-3 text-center"
      >
        <span
          class="inline-block rounded-full px-3 py-0.5 text-[11px] font-medium"
          :class="lightTheme ? 'bg-black/15 text-slate-800' : 'bg-slate-800/80 text-sky-300'"
        >
          ⏰ Hẹn giờ: {{ scheduledLabel }}
        </span>
      </div>

      <div class="mx-auto max-w-md">
        <div
          class="overflow-hidden rounded-2xl rounded-tl-sm shadow-md"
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
                  class="relative flex items-center justify-center overflow-hidden bg-slate-900/60"
                  :class="attachments.length === 1 ? 'max-h-72 min-h-40' : 'h-28'"
                >
                  <img
                    v-if="att.kind === 'photo'"
                    :src="getUrl(att)"
                    :alt="att.originalName"
                    class="h-full w-full object-cover"
                    :class="att.spoiler ? 'blur-lg scale-110' : ''"
                  />
                  <div v-else-if="att.kind === 'video'" class="flex flex-col items-center gap-1 p-2 text-sky-300">
                    <Film class="h-7 w-7" />
                    <span class="max-w-full truncate text-[10px]">{{ att.originalName }}</span>
                  </div>
                  <div v-else class="flex flex-col items-center gap-1 p-2 text-slate-300">
                    <FileText class="h-7 w-7" />
                    <span class="max-w-full truncate text-[10px]">{{ att.originalName }}</span>
                  </div>
                  <span
                    v-if="att.spoiler"
                    class="absolute rounded-full bg-black/60 px-2 py-0.5 text-[10px] text-white"
                  >
                    Spoiler
                  </span>
                </div>
              </div>
            </div>

            <!-- Message Text -->
            <div class="px-3.5 py-2 text-[14px]">
              <div
                v-if="renderedHtml"
                class="tg-html"
                v-html="renderedHtml"
              />
              <p v-else class="italic opacity-45">Nội dung bài viết sẽ hiển thị tại đây...</p>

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
          <div class="flex items-center justify-end gap-1 px-3.5 pb-2 text-[11px] opacity-60">
            <span>{{ currentTime }}</span>
            <CheckCheck class="h-3.5 w-3.5 text-sky-400" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
