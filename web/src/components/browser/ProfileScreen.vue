<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Loader2, MonitorOff } from 'lucide-vue-next';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { pcBrowserApi, type PcBrowserProfile, type PcScreenShot } from '@/utils/pcBrowserApi';

/** Ảnh cửa sổ của hồ sơ, chỉ hỏi máy tính khi trang này đang mở và cửa sổ đang chạy. */
const props = withDefaults(defineProps<{ profile: PcBrowserProfile; everySec?: number; small?: boolean }>(), {
  everySec: 4,
});
const emit = defineEmits<{ shot: [at: number] }>();
const store = usePcBrowserStore();
const shot = ref<PcScreenShot | null>(null);
const live = computed(() => Boolean(props.profile.live));
let timer = 0;
let gone = false;

async function load(): Promise<void> {
  window.clearTimeout(timer);
  if (gone || !live.value) return;
  if (!document.hidden) {
    const { id } = props.profile;
    try {
      const res = await pcBrowserApi.screen(store.conn, id);
      if (gone || id !== props.profile.id) return;
      if (res.shot) {
        shot.value = res.shot;
        emit('shot', res.shot.at);
      }
    } catch {
      // Trang đang chuyển thì chưa chụp được, lần sau lấy lại
    }
  }
  if (!gone) timer = window.setTimeout(load, props.everySec * 1000);
}
watch([() => props.profile.id, live], () => {
  shot.value = null;
  void load();
});
onMounted(load);
onBeforeUnmount(() => {
  gone = true;
  window.clearTimeout(timer);
});
</script>

<template>
  <div class="relative overflow-hidden rounded-xl bg-[#0e1621]">
    <img
      v-if="live && shot"
      :src="shot.image"
      :alt="`Màn hình của ${profile.name}`"
      class="absolute inset-0 h-full w-full object-cover object-top"
    />
    <div
      v-else
      class="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[#93a3b4]"
    >
      <Loader2 v-if="live" class="h-6 w-6 animate-spin" />
      <MonitorOff v-else class="h-7 w-7" />
      <span v-if="!small" class="text-[13px]">{{ live ? 'Đang lấy hình' : 'Đang tắt' }}</span>
    </div>
  </div>
</template>
