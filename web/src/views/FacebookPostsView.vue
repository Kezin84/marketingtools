<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import FacebookRail from '@/components/facebook/FacebookRail.vue';
import NickComposer from '@/components/facebook/posts/NickComposer.vue';
import NickPosts from '@/components/facebook/posts/NickPosts.vue';
import NickPostScreen from '@/components/facebook/posts/NickPostScreen.vue';
import PageComposer from '@/components/facebook/posts/PageComposer.vue';
import PagePostList from '@/components/facebook/posts/PagePostList.vue';
import PagePostScreen from '@/components/facebook/posts/PagePostScreen.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import type { PersonalPost } from '@/utils/facebookApi';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useFacebookPostsStore, type PostKind } from '@/stores/facebookPosts';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import { useToastStore } from '@/stores/toast';
import type { RailNick } from '@/utils/facebookRail';

const store = useFacebookPostsStore();
const personal = useFacebookPersonalStore();
const personalPosts = usePersonalPostsStore();
const messenger = useMessengerStore();
const toast = useToastStore();
const route = useRoute();
const router = useRouter();

/** Điện thoại: đang ở phần soạn bài hoặc xem một bài */
const pane = ref(false);
const kind = ref<PostKind>('published');
const openId = ref('');
const openPost = computed(() => store.visible(kind.value).find((p) => p.id === openId.value));
const openNickPost = computed(() => personalPosts.posts.find((p) => p.id === personalPosts.openId));
function pickScope(scope: string): void {
  store.setScope(scope);
  openId.value = '';
  personalPosts.openId = '';
  pane.value = false;
}
function fresh(): void {
  openId.value = '';
  personalPosts.openId = '';
  pane.value = true;
}
// Bấm một bài trong danh sách thì điện thoại chuyển sang phần xem bài
watch([openId, () => personalPosts.openId], ([a, b]) => {
  if (a || b) pane.value = true;
});
/** Bài nhắc thì mở luôn phần sang Facebook đăng, bài hẹn thì về danh sách */
function onCreated(post: PersonalPost): void {
  if (post.state === 'due') personalPosts.openId = post.id;
  else pane.value = false;
}

const railNicks = computed<RailNick[]>(() =>
  store.nicks.map((a) => {
    const mine = personalPosts.posts.filter((p) => p.accountId === a.id);
    const scheduled = mine.filter((p) => p.state === 'scheduled').length;
    const bad = a.status !== 'live';
    return {
      id: a.id,
      name: messenger.nickName(a.id),
      count: mine.filter((p) => p.state === 'due').length,
      label: bad ? 'Cần kiểm tra lại' : scheduled ? `${scheduled} bài đã hẹn` : 'Chưa hẹn bài',
      bad,
    };
  })
);
const pageErrors = computed(() => ({
  ...store.lists.published.errors,
  ...store.lists.scheduled.errors,
}));

// Bấm thông báo thì mở đúng nick và đúng bài
watch(
  () => route.query.nick,
  async (id) => {
    if (typeof id !== 'string') return;
    await personalPosts.load();
    if (route.query.nick !== id) return;
    const post = personalPosts.posts.find((p) => p.id === id);
    if (post) {
      store.setScope(`nick:${post.accountId}`);
      personalPosts.openId = id;
      pane.value = true;
    } else if (personalPosts.loadState === 'ready') {
      toast.info('Bài này không còn trong danh sách.');
    } else {
      toast.error(personalPosts.loadError || 'Chưa tải được bài đăng');
    }
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

onMounted(() => {
  personalPosts.setViewing(true);
  void personal.load(personal.loadState === 'ready');
});
onBeforeUnmount(() => personalPosts.setViewing(false));
</script>

<template>
  <FacebookGate need="post" :skip="Boolean(store.nickId)">
    <template v-if="railNicks.length" #extra>
      <button
        v-for="n in railNicks"
        :key="n.id"
        type="button"
        class="pbtn"
        @click="pickScope(`nick:${n.id}`)"
      >
        Đăng bằng nick {{ n.name }}
      </button>
    </template>
    <PageColumns :open="pane">
      <template #rail>
        <FacebookRail
          :scope="store.scope"
          count-title="Bài chờ mình đăng"
          :errors="pageErrors"
          :nicks="railNicks"
          @select="pickScope"
        />
      </template>
      <template #list>
        <NickPosts v-if="store.nickId" :account-id="store.nickId" @fresh="fresh" />
        <PagePostList v-else v-model="openId" v-model:kind="kind" @fresh="fresh" />
      </template>
      <template v-if="store.nickId">
        <NickPostScreen
          v-if="openNickPost"
          :post="openNickPost"
          @back="((pane = false), (personalPosts.openId = ''))"
          @fresh="fresh"
        />
        <NickComposer v-else :account-id="store.nickId" @back="pane = false" @created="onCreated" />
      </template>
      <template v-else>
        <PagePostScreen
          v-if="openPost"
          :post="openPost"
          @back="((pane = false), (openId = ''))"
          @fresh="fresh"
        />
        <PageComposer v-else @back="pane = false" />
      </template>
    </PageColumns>
  </FacebookGate>
</template>
