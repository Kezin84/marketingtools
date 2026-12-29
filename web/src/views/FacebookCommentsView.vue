<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import NickPostList from '@/components/facebook/comments/NickPostList.vue';
import NickPostThread from '@/components/facebook/comments/NickPostThread.vue';
import PageCommentList from '@/components/facebook/comments/PageCommentList.vue';
import PageCommentThread from '@/components/facebook/comments/PageCommentThread.vue';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import FacebookRail from '@/components/facebook/FacebookRail.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalCommentsStore } from '@/stores/personalComments';
import type { RailNick } from '@/utils/facebookRail';
import { formatShortTime } from '@/utils/time';

const fb = useFacebookStore();
const store = useFacebookCommentsStore();
const personalComments = usePersonalCommentsStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const route = useRoute();
const router = useRouter();

const railNicks = computed<RailNick[]>(() =>
  store.nicks.map((a) => {
    const readAt = personalComments.walls[a.id]?.readAt;
    const bad = a.status !== 'live';
    return {
      id: a.id,
      name: messenger.nickName(a.id),
      count: personalComments.waitingByAccount[a.id] || 0,
      label: bad
        ? 'Cần kiểm tra lại'
        : readAt
          ? `Đọc ${formatShortTime(readAt)}`
          : 'Chưa đọc bình luận',
      bad,
    };
  })
);

// Lấy số chưa trả lời worker đã lưu của từng nick, không mở Facebook
watch(
  () => store.nicks.map((a) => a.id).join(),
  () => {
    for (const { id } of store.nicks)
      if (!personalComments.walls[id]) void personalComments.load(id);
  },
  { immediate: true }
);
/** Bài đang mở của nick cá nhân */
const openPost = ref('');
watch(
  () => store.nickId,
  (id) => {
    store.viewing = !id;
    openPost.value = '';
  }
);
const open = computed(() => Boolean(store.nickId ? openPost.value : store.activeId));

// Bấm vào thông báo: mở đúng bình luận, chờ biết Trang nào đang bật nếu vừa mở web
watch(
  () => [route.query, fb.commentEnabledPages] as const,
  ([{ page, post, comment }]) => {
    if (typeof page !== 'string' || typeof post !== 'string') return;
    if (!fb.commentEnabledPages.some((p) => p.id === page)) return;
    store.focusById(page, post, typeof comment === 'string' ? comment : null);
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

watch(
  () => fb.commentEnabledPages.map((p) => p.id).join(),
  (ids) => {
    if (ids && !store.nickId) void store.ensureVisible();
  }
);

onMounted(() => {
  store.viewing = !store.nickId;
  void personal.load(personal.loadState === 'ready');
  if (!store.nickId) void store.ensureVisible();
});
onBeforeUnmount(() => (store.viewing = false));
</script>

<template>
  <FacebookGate need="comment" :skip="Boolean(store.nickId) || fb.commentEnabledPages.length > 0">
    <template v-if="railNicks.length" #extra>
      <button
        v-for="n in railNicks"
        :key="n.id"
        type="button"
        class="pbtn"
        @click="store.selectScope(`nick:${n.id}`)"
      >
        Xem nick {{ n.name }}
      </button>
    </template>
    <PageColumns :open="open">
      <template #rail>
        <FacebookRail
          :scope="store.scope"
          :total="store.waitingCount"
          :counts="store.waitingByPage"
          count-title="Bình luận chưa trả lời"
          :errors="store.errors"
          :nicks="railNicks"
          :pages="fb.commentEnabledPages"
          @select="store.selectScope"
        />
      </template>
      <template #list>
        <NickPostList v-if="store.nickId" v-model="openPost" :account-id="store.nickId" />
        <PageCommentList v-else />
      </template>
      <NickPostThread
        v-if="store.nickId"
        :account-id="store.nickId"
        :post-id="openPost"
        @back="openPost = ''"
      />
      <PageCommentThread v-else />
    </PageColumns>
  </FacebookGate>
</template>
