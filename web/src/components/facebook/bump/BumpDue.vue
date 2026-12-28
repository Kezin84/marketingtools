<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Check, Copy, Download } from 'lucide-vue-next';
import AccountAvatar from '@/components/facebook/AccountAvatar.vue';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useAuthStore } from '@/stores/auth';
import { useFacebookBumpStore } from '@/stores/facebookBump';
import { useToastStore } from '@/stores/toast';
import { useBumpAccounts } from '@/utils/bumpAccounts';
import type { BumpPost } from '@/utils/facebookApi';

/** Tới giờ: chép câu, mở bài, tự dán rồi báo đã chấm. */
const props = defineProps<{ post: BumpPost }>();
const store = useFacebookBumpStore();
const auth = useAuthStore();
const toast = useToastStore();
const { choices } = useBumpAccounts();

const line = computed(() => props.post.lines.find((l) => l.id === props.post.due?.lineId));
const actor = computed(() => {
  const a = props.post.due?.actor;
  return a ? choices.value.find((o) => o.kind === a.kind && o.id === a.id) : undefined;
});
const fileUrl = computed(() =>
  line.value?.file ? buildUploadedMediaUrl(line.value.file.filename, auth.idToken || '') : ''
);
/** Đã mở bài rồi thì nút nổi bật chuyển sang "Đã chấm xong" */
const opened = ref(false);
watch(
  () => props.post.due?.lineId,
  () => (opened.value = false)
);
function open(): void {
  opened.value = true;
  const text = props.post.due?.text;
  if (!text) return;
  navigator.clipboard
    .writeText(text)
    .then(() => toast.success('Đã chép, dán vào ô bình luận'))
    .catch(() => toast.error('Không chép được, hãy bôi đen rồi chép tay'));
}
async function answer(done: boolean): Promise<void> {
  if (await store.answer(props.post.id, done))
    toast.success(done ? 'Đã ghi lại, sẽ nhắc lượt sau' : 'Đã bỏ lượt này');
}
</script>

<template>
  <section v-if="post.due" class="pcard ring-1 ring-[#ffc857]/50" aria-label="Tới giờ chấm">
    <h3 class="font-bold text-[#ffd685]">Tới giờ chấm</h3>
    <div v-if="actor" class="mt-3 flex items-center gap-3">
      <AccountAvatar :option="actor" />
      <p class="min-w-0">
        Dùng <b class="text-white">{{ actor.name }}</b>. Nhớ chuyển đúng acc trên Facebook trước.
      </p>
    </div>
    <p
      v-if="post.due.text"
      class="mt-3 rounded-xl bg-[#0e1621] p-3 break-words whitespace-pre-wrap text-slate-100 select-all"
    >
      {{ post.due.text }}
    </p>
    <div v-if="line?.file || line?.sticker" class="mt-3 flex items-center gap-3">
      <img
        v-if="line.sticker"
        :src="line.sticker.url"
        alt="Nhãn dán"
        referrerpolicy="no-referrer"
        class="h-16 w-16 object-contain"
      />
      <video
        v-else-if="line.file?.mimeType.startsWith('video/')"
        :src="fileUrl"
        muted
        preload="metadata"
        class="h-16 rounded-lg bg-black"
      />
      <img
        v-else
        :src="fileUrl"
        alt="Ảnh kèm bình luận"
        class="h-16 max-w-32 rounded-lg object-cover"
      />
      <a
        v-if="line.file"
        :href="fileUrl"
        :download="line.file.name"
        target="_blank"
        rel="noopener noreferrer"
        class="chip"
      >
        <Download class="h-3.5 w-3.5" /> Tải về để đính kèm
      </a>
      <p v-else class="text-[13px] text-[#93a3b4]">Chọn nhãn dán này trên Facebook</p>
    </div>
    <div class="mt-4 flex flex-wrap gap-2">
      <a
        :href="post.url"
        target="_blank"
        rel="noopener noreferrer"
        class="pbtn"
        :class="opened ? '' : 'is-main'"
        @click="open"
      >
        <Copy class="h-4 w-4" />
        {{ opened ? 'Mở lại bài' : post.due.text ? 'Chép và mở bài' : 'Mở bài' }}
      </a>
      <button
        type="button"
        class="pbtn"
        :class="opened ? 'is-main' : ''"
        :disabled="store.busy !== ''"
        @click="answer(true)"
      >
        <Check class="h-4 w-4" /> Đã chấm xong
      </button>
      <button type="button" class="pbtn" :disabled="store.busy !== ''" @click="answer(false)">
        Bỏ lượt này
      </button>
    </div>
  </section>
</template>
