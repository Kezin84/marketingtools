<script setup lang="ts">
import { computed } from 'vue';
import NickPostPanel from '@/components/facebook/posts/NickPostPanel.vue';
import PagePostPanel from '@/components/facebook/posts/PagePostPanel.vue';
import { useFacebookPostsStore } from '@/stores/facebookPosts';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import type { PersonalPost } from '@/utils/facebookApi';

/** Bảng bên phải của một bài, theo mã "page:ID" hoặc "nick:ID" */
const props = defineProps<{ now: number }>();
const open = defineModel<string>({ required: true });
const emit = defineEmits<{ reuse: [post: PersonalPost] }>();
const store = useFacebookPostsStore();
const personalPosts = usePersonalPostsStore();
const id = computed(() => open.value.slice(5));
const page = computed(() => (open.value.startsWith('page:') ? store.find(id.value) : undefined));
const nick = computed(() =>
  open.value.startsWith('nick:') ? personalPosts.posts.find((p) => p.id === id.value) : undefined
);
</script>

<template>
  <PagePostPanel v-if="page" :key="open" :post="page" :now="props.now" @close="open = ''" />
  <NickPostPanel
    v-else-if="nick"
    :key="open"
    :post="nick"
    @close="open = ''"
    @reuse="emit('reuse', $event)"
  />
</template>
