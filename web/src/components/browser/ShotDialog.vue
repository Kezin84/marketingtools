<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Camera, Download, Loader2 } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { screenName, useScreenChoice } from '@/utils/pcDesktop';
import { pcDesktopApi } from '@/utils/pcDesktopApi';
import { isHandheld, saveFile, shotName } from '@/utils/saveFile';

/** Chụp màn hình máy tính rồi lưu về máy đang cầm, không cần vào điều khiển. */
const emit = defineEmits<{ close: [] }>();
const store = usePcBrowserStore();
const image = ref('');
const screens = ref(0);
const { list: choices, now: screen, pick } = useScreenChoice(() => screens.value);
const busy = ref(false);
const failed = ref('');
let file: File | null = null;

async function shoot(n = screen.value): Promise<void> {
  if (busy.value) return;
  if (n !== screen.value) pick(n);
  busy.value = true;
  failed.value = '';
  try {
    const shot = await pcDesktopApi.picture(store.conn, n, true);
    image.value = shot.image;
    screens.value = shot.screens;
    const bytes = Uint8Array.from(atob(shot.image.split(',')[1]!), (c) => c.charCodeAt(0));
    file = new File([bytes], shotName(), { type: 'image/png' });
  } catch (err) {
    failed.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}
onMounted(() => void shoot());
const sub = computed(() =>
  screens.value > 1 ? `Đang xem ${screenName(screen.value).toLowerCase()}` : 'Cả màn hình máy tính'
);
</script>

<template>
  <PageDialog title="Ảnh chụp màn hình" :sub="sub" size="big" @close="emit('close')">
    <div v-if="screens > 1" class="mb-3 flex gap-2">
      <button
        v-for="n in choices"
        :key="n"
        type="button"
        class="pbtn !min-h-11 flex-1"
        :class="n === screen ? 'is-main' : ''"
        :aria-pressed="n === screen"
        :disabled="busy"
        @click="shoot(n)"
      >
        {{ screenName(n) }}
      </button>
    </div>
    <p v-if="failed" class="py-10 text-center text-[#ffb4a8]">{{ failed }}</p>
    <div v-else class="relative overflow-hidden rounded-xl bg-[#0a1018]">
      <img v-if="image" :src="image" alt="Màn hình máy tính vừa chụp" class="block w-full" />
      <div v-else class="aspect-video" />
      <span v-if="busy" class="absolute inset-0 flex items-center justify-center bg-[#0a1018]/60">
        <Loader2 class="h-7 w-7 animate-spin text-white" />
      </span>
    </div>
    <template #foot>
      <div class="flex gap-2.5">
        <button type="button" class="pbtn !min-h-12 flex-1" :disabled="busy" @click="shoot()">
          <Camera class="h-4.5 w-4.5" />
          Chụp lại
        </button>
        <button
          type="button"
          class="pbtn is-main !min-h-12 flex-1"
          :disabled="busy || !image || Boolean(failed)"
          @click="file && saveFile(file)"
        >
          <Download class="h-4.5 w-4.5" />
          {{ isHandheld ? 'Lưu về điện thoại' : 'Lưu về máy này' }}
        </button>
      </div>
    </template>
  </PageDialog>
</template>
