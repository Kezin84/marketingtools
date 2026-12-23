<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import CommentScopePicker from '@/components/facebook/CommentScopePicker.vue';
import FacebookCommentList from '@/components/facebook/FacebookCommentList.vue';
import FacebookCommentThread from '@/components/facebook/FacebookCommentThread.vue';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import PageNickRail from '@/components/facebook/PageNickRail.vue';
import PersonalComments from '@/components/facebook/PersonalComments.vue';
import PaneResizer from '@/components/layout/PaneResizer.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookCommentsStore } from '@/stores/facebookComments';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { LAYOUT_DEFAULTS, useLayoutStore } from '@/stores/layout';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalCommentsStore } from '@/stores/personalComments';
import type { RailNick } from '@/utils/facebookRail';
import { formatShortTime } from '@/utils/time';

const fb = useFacebookStore();
const store = useFacebookCommentsStore();
const personalComments = usePersonalCommentsStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const layoutStore = useLayoutStore();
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
    for (const { id } of store.nicks) if (!personalComments.walls[id]) void personalComments.load(id);
  },
  { immediate: true }
);
watch(
  () => store.nickId,
  (id) => (store.viewing = !id)
);

// Bấm vào thông báo: mở đúng bình luận, chờ biết Trang nào đang bật nếu vừa mở web
watch(
  () => [route.query, fb.enabledPages] as const,
  ([{ page, post, comment }]) => {
    if (typeof page !== 'string' || typeof post !== 'string') return;
    if (!fb.enabledPages.some((p) => p.id === page)) return;
    store.focusById(page, post, typeof comment === 'string' ? comment : null);
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

onMounted(() => {
  store.viewing = !store.nickId;
  void personal.load(personal.loadState === 'ready');
});
onBeforeUnmount(() => (store.viewing = false));
</script>

<template>
  <div class="flex h-full w-full overflow-hidden bg-slate-950 text-sm text-slate-200">
    <PageNickRail
      :scope="store.scope"
      :total="store.waitingCount"
      :counts="store.waitingByPage"
      count-title="Bình luận chưa trả lời"
      :errors="store.errors"
      :nicks="railNicks"
      @select="store.selectScope"
    />
    <div v-if="store.nickId" class="min-h-0 min-w-0 flex-1 overflow-y-auto p-3 lg:p-5">
      <PersonalComments :account-id="store.nickId" />
    </div>
    <div v-else class="min-h-0 min-w-0 flex-1">
      <FacebookGate need="comment">
        <template v-if="store.nicks.length" #extra>
          <CommentScopePicker class="w-64 max-w-full" />
        </template>
        <div class="flex h-full w-full overflow-hidden">
          <div
            :style="layoutStore.isDesktop ? { width: `${layoutStore.inboxListWidth}px` } : undefined"
            class="min-h-0 w-full shrink-0 lg:flex"
            :class="store.activeId ? 'hidden' : 'flex'"
          >
            <FacebookCommentList />
          </div>
          <PaneResizer
            v-model="layoutStore.inboxListWidth"
            :min="240"
            :max="560"
            :default-width="LAYOUT_DEFAULTS.inboxListWidth"
            tooltip="Kéo đổi rộng danh sách bình luận · Nhấn đúp để mặc định"
          />
          <div class="min-h-0 min-w-0 flex-1 lg:flex" :class="store.activeId ? 'flex' : 'hidden'">
            <FacebookCommentThread />
          </div>
        </div>
      </FacebookGate>
    </div>
  </div>
</template>
