<script setup lang="ts">
import PostExtrasBar from '@/components/facebook/PostExtrasBar.vue';
import PostExtrasChips from '@/components/facebook/PostExtrasChips.vue';
import PostWriter from '@/components/facebook/posts/PostWriter.vue';
import type { FacebookDraft } from '@/stores/facebookPosts';

/** Ô viết bài lên tường: thêm gắn thẻ, cảm xúc, vị trí. */
defineProps<{
  /** Có đăng lên Trang */
  pages: boolean;
  /** Các nick cũng đăng bài này */
  nicks: Array<{ id: string; name: string }>;
  /** Kho riêng của các nơi đang chọn */
  kho: string[];
  allowAlt?: boolean;
  feelingBlocked?: string;
  placeBlocked?: string;
}>();
const d = defineModel<FacebookDraft>({ required: true });
const uploading = defineModel<boolean>('uploading', { required: true });
const emit = defineEmits<{ add: [files: File[]] }>();
</script>

<template>
  <div class="space-y-3">
    <PostExtrasChips v-model="d.extras" v-model:friends="d.friends" :nicks="nicks" />
    <PostWriter
      v-model:text="d.text"
      v-model:files="d.files"
      v-model:uploading="uploading"
      :kho="kho"
      :allow-alt="allowAlt"
      no-spin
      @add="emit('add', $event)"
    >
      <template #default="{ insert }">
        <PostExtrasBar
          v-model="d.extras"
          v-model:friends="d.friends"
          :pages="pages"
          :nicks="nicks"
          :feeling-blocked="feelingBlocked"
          :place-blocked="placeBlocked"
          @mention="insert(`@${$event} `)"
        />
      </template>
    </PostWriter>
  </div>
</template>
