<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Check, ChevronDown, Languages, Loader2, RefreshCw, Send, X } from 'lucide-vue-next';
import LangPicker from '@/components/voice/LangPicker.vue';
import { chatTranslatePref, setChatTranslatePref, translateMessage } from '@/utils/translate';
import { langLabel } from '@/utils/voice/languages';

/** Khung dịch chiều đi (tiếng Việt → ngôn ngữ khách) ngay phía trên ô nhắn tin, cho xem & sửa trước khi gửi. */
const props = defineProps<{
  text: string;
  convKey: string;
  context?: string[];
  canSendDirect?: boolean;
}>();
const emit = defineEmits<{
  apply: [translated: string];
  send: [translated: string];
  close: [];
}>();

const pref = computed(() => chatTranslatePref(props.convKey));
const targetLang = ref(pref.value.lang || 'en');
const picking = ref(false);
const translated = ref('');
const provider = ref<'ai' | 'free' | 'same' | ''>('');
const loading = ref(false);
const error = ref('');

watch(
  () => pref.value.lang,
  (lang) => {
    if (lang) targetLang.value = lang;
  }
);

async function run(force = false): Promise<void> {
  const src = props.text.trim();
  if (!src) {
    translated.value = '';
    error.value = '';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const res = await translateMessage({
      text: src,
      targetLang: targetLang.value,
      direction: 'out',
      context: props.context,
      convKey: props.convKey,
      force,
    });
    translated.value = res.text;
    provider.value = res.provider;
  } catch (err) {
    error.value = (err as Error).message || 'Không dịch được nội dung này';
  } finally {
    loading.value = false;
  }
}

function chooseLang(code: string): void {
  targetLang.value = code;
  picking.value = false;
  setChatTranslatePref(props.convKey, { lang: code, manual: true });
  void run(true);
}

watch(
  () => props.text,
  (val) => {
    if (val.trim()) void run(false);
    else translated.value = '';
  },
  { immediate: true }
);
</script>

<template>
  <div
    class="mb-2 rounded-2xl border border-white/10 bg-[#1c2835] p-3 text-slate-100 shadow-2xl"
    role="dialog"
    aria-label="Dịch câu trả lời cho khách"
    @keydown.esc.stop="emit('close')"
  >
    <div class="mb-2 flex items-center justify-between gap-2">
      <div class="relative flex min-w-0 items-center gap-1.5">
        <Languages class="h-4 w-4 shrink-0 text-(--chat-tick)" />
        <span class="text-xs font-semibold text-slate-300">Dịch sang:</span>
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-white/15"
          @click="picking = !picking"
        >
          <span class="truncate max-w-44">{{ langLabel(targetLang) }}</span>
          <ChevronDown class="h-3.5 w-3.5 shrink-0" />
        </button>
        <span
          v-if="provider === 'ai' && !loading"
          class="rounded-full bg-(--chat-accent)/25 px-1.5 py-0.5 text-[10px] font-semibold text-(--chat-tick)"
        >
          AI ngữ cảnh
        </span>
        <span
          v-else-if="provider === 'free' && !loading"
          class="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-300"
        >
          Miễn phí
        </span>
      </div>
      <div class="flex items-center gap-1">
        <button
          type="button"
          class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white disabled:opacity-50"
          :disabled="loading || !text.trim()"
          title="Dịch lại"
          aria-label="Dịch lại"
          @click="run(true)"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="loading && 'animate-spin'" />
        </button>
        <button
          type="button"
          class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white"
          aria-label="Đóng"
          @click="emit('close')"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
    </div>

    <div v-if="picking" class="mb-2.5 rounded-xl bg-black/25 p-2">
      <LangPicker :model-value="targetLang" foreign-only @update:model-value="chooseLang" />
    </div>

    <p v-if="!text.trim()" class="py-1 text-xs text-amber-200">
      Gõ nội dung tiếng Việt vào ô nhắn tin bên dưới để dịch sang {{ langLabel(targetLang) }}.
    </p>
    <p v-else-if="loading && !translated" class="flex items-center gap-2 py-2 text-xs text-slate-300">
      <Loader2 class="h-3.5 w-3.5 animate-spin text-(--chat-tick)" />
      Đang dịch sang {{ langLabel(targetLang) }}...
    </p>
    <p v-else-if="error" class="rounded-xl bg-rose-500/15 px-2.5 py-2 text-xs text-rose-200">
      {{ error }}
    </p>
    <template v-else>
      <textarea
        v-model="translated"
        rows="2"
        aria-label="Bản dịch gửi cho khách"
        class="w-full resize-none rounded-xl border border-white/10 bg-[#0e1621] px-3 py-2 text-sm leading-5 text-slate-100 outline-none focus:border-(--chat-accent)"
      />
      <div class="mt-2 flex items-center justify-end gap-2">
        <button
          type="button"
          class="pbtn"
          :disabled="loading || !translated.trim()"
          @click="emit('apply', translated.trim())"
        >
          <Check class="h-3.5 w-3.5" /> Điền vào ô nhắn
        </button>
        <button
          v-if="canSendDirect !== false"
          type="button"
          class="pbtn is-main"
          :disabled="loading || !translated.trim()"
          @click="emit('send', translated.trim())"
        >
          <Send class="h-3.5 w-3.5" /> Gửi luôn
        </button>
      </div>
    </template>
  </div>
</template>
