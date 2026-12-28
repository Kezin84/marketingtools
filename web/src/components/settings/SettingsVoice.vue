<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Loader2, Play, Trash2 } from 'lucide-vue-next';
import InfoRow from '@/components/nick/InfoRow.vue';
import VoiceBubble from '@/components/telegram/VoiceBubble.vue';
import KorvaSetup from '@/components/voice/KorvaSetup.vue';
import VoiceChoice from '@/components/voice/VoiceChoice.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { level, makeClip } from '@/utils/voice/clip';
import { checkKorva, korva, korvaReady, removeKorva, speak } from '@/utils/voice/korva';
import { voicePref } from '@/utils/voice/prefs';

/** Bộ giọng AI trên máy này và giọng chung cho các nick. */
const confirm = useConfirmStore();
const toast = useToastStore();
const sample = ref('Dạ em chào anh chị, đơn hàng 350k của mình chiều nay shop giao nhé ạ.');
const busy = ref(false);
const heard = ref<{ url: string; seconds: number; wave: string } | null>(null);

async function listen(): Promise<void> {
  busy.value = true;
  try {
    const { voice, speed } = voicePref();
    const clip = await makeClip(level(await speak(sample.value, voice, speed)), 'ogg');
    if (heard.value) URL.revokeObjectURL(heard.value.url);
    heard.value = { url: URL.createObjectURL(clip.file), seconds: clip.ms / 1000, wave: clip.wave };
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
async function remove(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Xoá bộ giọng khỏi máy này?',
    message: 'Lấy lại khoảng 400 MB ổ đĩa. Muốn dùng lại thì chọn tệp giọng một lần nữa.',
    confirmText: 'Xoá bộ giọng',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await removeKorva();
    heard.value = null;
  } catch (err) {
    toast.error((err as Error).message);
  }
}
onMounted(checkKorva);
</script>

<template>
  <section class="pcard settings-voice">
    <InfoRow
      title="Bộ giọng AI Korva"
      :sub="
        korvaReady
          ? `Đã cài ${korva.voices.length} giọng trên máy này. Chữ được đọc ngay tại đây, không gửi đi đâu`
          : 'Đọc chữ thành ghi âm để gửi cho khách'
      "
    >
      <button v-if="korvaReady" type="button" class="pbtn is-bad" @click="remove">
        <Trash2 class="h-4 w-4" /> Xoá
      </button>
      <template v-if="korva.checked && !korvaReady" #more>
        <KorvaSetup class="mt-3" />
      </template>
    </InfoRow>
    <template v-if="korvaReady">
      <InfoRow
        title="Giọng chung"
        sub="Dùng cho nick chưa chọn giọng riêng. Giọng riêng thì chọn ngay trong khung chat, nút micro"
      >
        <template #more><VoiceChoice class="mt-3" /></template>
      </InfoRow>
      <InfoRow title="Nghe thử">
        <button
          type="button"
          class="pbtn is-main"
          :disabled="busy || !sample.trim()"
          @click="listen"
        >
          <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
          <Play v-else class="h-4 w-4" /> {{ busy ? 'Đang đọc' : 'Nghe thử' }}
        </button>
        <template #more>
          <textarea
            v-model="sample"
            rows="2"
            maxlength="500"
            aria-label="Câu nghe thử"
            class="field mt-3 w-full"
          />
          <VoiceBubble
            v-if="heard"
            :key="heard.url"
            :src="heard.url"
            :duration="heard.seconds"
            :wave="heard.wave"
            autoplay
            class="mt-3"
          />
        </template>
      </InfoRow>
    </template>
  </section>
</template>
