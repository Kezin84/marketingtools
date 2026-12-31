<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Languages, X } from 'lucide-vue-next';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import LangPicker from '@/components/voice/LangPicker.vue';
import { chatTranslatePref, setChatTranslatePref } from '@/utils/translate';
import { langLabel, langShort } from '@/utils/voice/languages';

/** Nút dịch & ngôn ngữ của khách trên thanh tiêu đề cuộc trò chuyện (dùng chung cho cả 7 nền tảng). */
const props = defineProps<{ convKey: string }>();

const open = ref(false);
const pref = computed(() => chatTranslatePref(props.convKey));
const active = computed(() => pref.value.autoIn || Boolean(pref.value.lang));

watch(
  () => props.convKey,
  () => {
    open.value = false;
  }
);

function setAuto(on: boolean): void {
  setChatTranslatePref(props.convKey, { autoIn: on });
}

function pickLang(code: string): void {
  setChatTranslatePref(props.convKey, {
    lang: code === 'auto' ? '' : code,
    manual: code !== 'auto',
  });
}
</script>

<template>
  <div class="relative shrink-0">
    <button
      type="button"
      class="flex h-9 cursor-pointer items-center justify-center gap-1 rounded-full px-2 transition"
      :class="
        open || pref.autoIn
          ? 'bg-(--chat-accent)/25 text-(--chat-tick)'
          : pref.lang
            ? 'bg-white/8 text-slate-200 hover:bg-slate-800 hover:text-white'
            : 'w-9 px-0 text-slate-400 hover:bg-slate-800 hover:text-white'
      "
      :title="
        active
          ? `Dịch thuật: ${pref.lang ? langLabel(pref.lang) : 'Tự nhận diện'}${pref.autoIn ? ' · Đang tự dịch' : ''}`
          : 'Dịch tin nhắn & ngôn ngữ của khách'
      "
      aria-label="Dịch tin nhắn và ngôn ngữ khách"
      :aria-expanded="open"
      @click.stop="open = !open"
    >
      <Languages class="h-4.5 w-4.5 shrink-0" />
      <span v-if="pref.lang" class="text-[11px] font-bold tracking-tight">{{ langShort(pref.lang) }}</span>
    </button>

    <div v-if="open" class="fixed inset-0 z-40" @click="open = false" />
    <div
      v-if="open"
      class="absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-white/10 bg-[#1c2835] p-3 text-slate-100 shadow-2xl"
      @click.stop
    >
      <div class="mb-2.5 flex items-center justify-between gap-2">
        <p class="text-xs font-bold text-white">Dịch cho khách này</p>
        <button
          type="button"
          class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white"
          aria-label="Đóng"
          @click="open = false"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>

      <div class="mb-3 flex items-center justify-between gap-2 rounded-xl bg-black/20 px-2.5 py-2">
        <div class="min-w-0">
          <p class="text-xs font-semibold text-slate-100">Tự dịch tin khách gửi</p>
          <p class="text-[11px] text-slate-400">Hiện tiếng Việt ngay dưới tin ngoại ngữ</p>
        </div>
        <SwitchToggle
          :model-value="pref.autoIn"
          label="Tự dịch tin khách gửi"
          @update:model-value="setAuto"
        />
      </div>

      <p class="mb-1.5 text-[11px] font-semibold text-slate-300">
        Ngôn ngữ của khách
        <span v-if="pref.lang" class="font-normal text-(--chat-tick)">
          · {{ langLabel(pref.lang) }}
        </span>
      </p>
      <LangPicker
        :model-value="pref.lang || 'auto'"
        allow-auto
        foreign-only
        @update:model-value="pickLang"
      />
    </div>
  </div>
</template>
