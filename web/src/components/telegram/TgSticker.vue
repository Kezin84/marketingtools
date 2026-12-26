<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import AppleEmoji from '@/components/common/AppleEmoji.vue';
import { mountSticker } from '@/utils/stickerPlayer';
import type { StickerRef } from '@/utils/telegramStickers';

/** Một nhãn dán, icon động hoặc GIF, tự lấp đầy khung bao ngoài. */
const props = defineProps<{
  account: string;
  item?: StickerRef;
  /** Hình đại diện của một bộ, thay cho item */
  packIcon?: string;
  /** Địa chỉ mở thẳng được, thay cho item */
  src?: string;
  thumb?: boolean;
  still?: boolean;
  gif?: boolean;
  /** Icon thường, hiện khi không lấy được hình */
  alt?: string;
}>();
const emit = defineEmits<{ failed: [] }>();

const host = ref<HTMLElement | null>(null);
const failed = ref(false);
let stop: (() => void) | null = null;

function start(): void {
  stop?.();
  failed.value = false;
  if (!host.value) return;
  const { account, item, packIcon, src: url, thumb, still, gif } = props;
  stop = mountSticker(
    host.value,
    { account, ref: item, packIcon, url, thumb, still, gif },
    {
      failed: () => {
        failed.value = true;
        emit('failed');
      },
    }
  );
}
onMounted(start);
onBeforeUnmount(() => stop?.());
watch(() => [props.account, props.item?.id, props.packIcon, props.src], start);
</script>

<template>
  <span ref="host" class="tg-sticker">
    <span v-if="failed" class="absolute inset-0 flex items-center justify-center">
      <AppleEmoji v-if="alt" :emoji="alt" :size="32" />
      <span v-else class="text-[11px] text-slate-500">Không tải được</span>
    </span>
  </span>
</template>
