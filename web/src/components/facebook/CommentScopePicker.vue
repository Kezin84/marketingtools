<script setup lang="ts">
import { computed } from 'vue';
import PageNickPicker from '@/components/facebook/PageNickPicker.vue';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalCommentsStore } from '@/stores/personalComments';

/** Ô chọn Trang hoặc nick của phần Bình luận. */
const store = useFacebookCommentsStore();
const personalComments = usePersonalCommentsStore();
const messenger = useMessengerStore();
const nicks = computed(() =>
  store.nicks.map((a) => ({
    id: a.id,
    name: messenger.nickName(a.id),
    count: personalComments.waitingByAccount[a.id] || 0,
  }))
);
</script>

<template>
  <PageNickPicker
    :scope="store.scope"
    :total="store.waitingCount"
    :counts="store.waitingByPage"
    :nicks="nicks"
    @select="store.selectScope"
  />
</template>
