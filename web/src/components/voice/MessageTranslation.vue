<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Check, Copy, Languages, Loader2, RotateCcw, X } from 'lucide-vue-next';
import {
  chatTranslatePref,
  getCachedTranslation,
  needsVietnameseTranslation,
  translateMessage,
} from '@/utils/translate';
import { isVietnameseCode, langLabel } from '@/utils/voice/languages';

/** Bản dịch tiếng Việt hiện gọn ngay dưới bong bóng tin nhắn (tự động khi bật hoặc bấm Dịch thủ công). */
const props = defineProps<{
  text: string;
  convKey: string;
  mine?: boolean;
  /** Người dùng bấm Dịch từ menu tin nhắn */
  manual?: boolean;
  context?: string[];
}>();
const emit = defineEmits<{ close: [] }>();

const loading = ref(false);
const translated = ref('');
const detectedLang = ref('');
const provider = ref<'ai' | 'free' | 'same' | ''>('');
const error = ref('');
const dismissed = ref(false);
const copied = ref(false);
let copyTimer = 0;

const pref = computed(() => chatTranslatePref(props.convKey));
const clean = computed(() => props.text.trim());

const shouldShow = computed(() => {
  if (!clean.value || dismissed.value) return false;
  if (props.manual) return true;
  if (pref.value.autoIn && !props.mine && needsVietnameseTranslation(clean.value)) return true;
  return Boolean(translated.value);
});

async function run(force = false): Promise<void> {
  if (!clean.value || loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    const res = await translateMessage({
      text: clean.value,
      targetLang: 'vi',
      direction: 'in',
      context: props.context,
      convKey: props.convKey,
      force,
    });
    detectedLang.value = res.detectedLang;
    provider.value = res.provider;
    if (
      res.provider === 'same' ||
      isVietnameseCode(res.detectedLang) ||
      res.text.trim().toLowerCase() === clean.value.toLowerCase()
    ) {
      translated.value = props.manual ? 'Tin này đã là tiếng Việt.' : '';
      if (!props.manual) dismissed.value = true;
    } else {
      translated.value = res.text;
    }
  } catch (err) {
    error.value = (err as Error).message || 'Không dịch được tin này';
  } finally {
    loading.value = false;
  }
}

watch(
  () => [clean.value, props.manual, pref.value.autoIn] as const,
  ([txt, man, auto]) => {
    dismissed.value = false;
    error.value = '';
    if (!txt) {
      translated.value = '';
      return;
    }
    const cached = getCachedTranslation(txt, 'vi', 'in');
    if (cached && cached.provider !== 'same' && !isVietnameseCode(cached.lang)) {
      translated.value = cached.text;
      detectedLang.value = cached.lang;
      provider.value = cached.provider;
      return;
    }
    if (man || (auto && !props.mine && needsVietnameseTranslation(txt))) {
      void run(false);
    }
  },
  { immediate: true }
);

function hide(): void {
  dismissed.value = true;
  emit('close');
}

async function copy(): Promise<void> {
  if (!translated.value) return;
  try {
    await navigator.clipboard.writeText(translated.value);
    copied.value = true;
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => (copied.value = false), 1500);
  } catch {
    // Bỏ qua
  }
}

onBeforeUnmount(() => window.clearTimeout(copyTimer));
</script>

<template>
  <div
    v-if="shouldShow && (loading || translated || error)"
    class="mt-1.5 mb-2.5 border-t border-white/12 pt-1.5 text-[13px] leading-5 text-slate-200 select-text"
    @click.stop
  >
    <p v-if="loading" class="flex items-center gap-1.5 text-xs text-white/65">
      <Loader2 class="h-3 w-3 animate-spin" /> Đang dịch sang tiếng Việt...
    </p>
    <p v-else-if="error" class="flex items-center justify-between gap-2 text-xs text-rose-300">
      <span class="min-w-0 break-words">{{ error }}</span>
      <button
        type="button"
        class="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded bg-white/10 px-1.5 py-0.5 text-white hover:bg-white/20"
        @click="run(true)"
      >
        <RotateCcw class="h-3 w-3" /> Thử lại
      </button>
    </p>
    <template v-else-if="translated">
      <div class="mb-0.5 flex items-center justify-between gap-2 text-[10px] text-white/55">
        <span class="inline-flex items-center gap-1">
          <Languages class="h-3 w-3 text-(--chat-tick)" />
          {{ detectedLang ? `${langLabel(detectedLang)} → Tiếng Việt` : 'Tiếng Việt' }}
          <span v-if="provider === 'ai'" class="rounded bg-white/10 px-1 text-[9px] text-(--chat-tick)">
            AI
          </span>
        </span>
        <span class="flex items-center gap-1">
          <button
            type="button"
            class="cursor-pointer rounded p-0.5 hover:bg-white/10 hover:text-white"
            title="Chép bản dịch"
            @click="copy"
          >
            <Check v-if="copied" class="h-3 w-3 text-emerald-400" />
            <Copy v-else class="h-3 w-3" />
          </button>
          <button
            type="button"
            class="cursor-pointer rounded p-0.5 hover:bg-white/10 hover:text-white"
            title="Ẩn bản dịch"
            @click="hide"
          >
            <X class="h-3 w-3" />
          </button>
        </span>
      </div>
      <p class="whitespace-pre-wrap break-words text-slate-100">{{ translated }}</p>
    </template>
  </div>
</template>
