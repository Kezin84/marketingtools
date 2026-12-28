<script setup lang="ts">
import { computed } from 'vue';
import SegTabs from '@/components/page/SegTabs.vue';
import { isMan, korva, voiceName } from '@/utils/voice/korva';
import { setVoicePref, SPEEDS, voicePref } from '@/utils/voice/prefs';

/** Chọn giọng và tốc độ. Bỏ trống nick = giọng chung cho nick chưa chọn riêng. */
const props = defineProps<{ nick?: string; disabled?: boolean }>();

const pref = computed(() => voicePref(props.nick));
const groups = computed(() =>
  [
    { name: 'Nữ', voices: korva.voices.filter((v) => !isMan(v)) },
    { name: 'Nam', voices: korva.voices.filter(isMan) },
  ].filter((g) => g.voices.length)
);
const speed = computed({
  get: () => String(pref.value.speed),
  set: (v) => setVoicePref({ speed: Number(v) }, props.nick),
});
const speeds = SPEEDS.map((s) => ({ id: String(s.value), label: s.name }));
</script>

<template>
  <fieldset :disabled="disabled" class="voice-choice flex flex-col gap-2.5">
    <div v-for="g in groups" :key="g.name" class="flex items-start gap-2.5">
      <span class="w-7 shrink-0 text-xs leading-[30px] text-[#93a3b4]">{{ g.name }}</span>
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="v in g.voices"
          :key="v"
          type="button"
          class="chip"
          :class="v === pref.voice && 'is-on'"
          :aria-pressed="v === pref.voice"
          @click="setVoicePref({ voice: v }, nick)"
        >
          {{ voiceName(v) }}
        </button>
      </div>
    </div>
    <div class="flex items-center gap-2.5">
      <span class="w-7 shrink-0 text-xs whitespace-nowrap text-[#93a3b4]">Đọc</span>
      <SegTabs v-model="speed" :tabs="speeds" label="Tốc độ đọc" class="w-60" />
    </div>
  </fieldset>
</template>
