<script setup lang="ts">
import { computed, watch } from 'vue';
import { Loader2, PencilLine, RefreshCw } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import FacebookScopeLead from '@/components/facebook/FacebookScopeLead.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPostsStore, type PostKind } from '@/stores/facebookPosts';
import { useLayoutStore } from '@/stores/layout';
import { timeAgo } from '@/utils/clock';
import { facebookPagePicture, type FacebookPost } from '@/utils/facebookApi';
import { formatDateTimeVN } from '@/utils/time';

/** Bài đã đăng và đã hẹn của các Trang */
const openId = defineModel<string>({ required: true });
const kind = defineModel<PostKind>('kind', { required: true });
defineEmits<{ fresh: [] }>();
const fb = useFacebookStore();
const store = useFacebookPostsStore();
const layout = useLayoutStore();

const list = computed(() => store.lists[kind.value]);
const posts = computed(() => store.visible(kind.value));
const scopeName = computed(
  () =>
    fb.enabledPages.find((p) => p.id === store.pageId)?.name || `${fb.enabledPages.length} Trang`
);
const errors = computed(() =>
  fb.enabledPages
    .filter((p) => !store.pageId || store.pageId === p.id)
    .map((p) => ({ id: p.id, name: p.name, error: list.value.errors[p.id] }))
    .filter((x) => x.error)
);
const counts = (p: FacebookPost): string =>
  `${p.reactions} thích, ${p.comments} bình luận, ${p.shares} chia sẻ`;

// Đổi mục hoặc đổi Trang thì tải mới, danh sách cũ vẫn hiện trong lúc chờ
watch(
  () => [kind.value, store.pageId, fb.enabledPages.map((p) => p.id).join()],
  () => void store.load(kind.value),
  { immediate: true }
);
</script>

<template>
  <ListPane rail title="Đăng bài" :sub="scopeName">
    <template #lead><FacebookScopeLead :scope="store.scope" :name="scopeName" /></template>
    <template #actions>
      <button
        type="button"
        class="icon-btn"
        title="Tải lại"
        aria-label="Tải lại bài đăng"
        @click="store.load(kind)"
      >
        <RefreshCw class="h-4.5 w-4.5" :class="list.loading ? 'animate-spin' : ''" />
      </button>
    </template>
    <template #top>
      <SegTabs
        v-model="kind"
        label="Mục"
        class="mx-3 mb-2.5"
        :tabs="[
          { id: 'published', label: 'Đã đăng' },
          { id: 'scheduled', label: 'Đã hẹn giờ' },
        ]"
      />
    </template>

    <p
      v-for="row in errors"
      :key="row.id"
      class="mx-1 mb-2 rounded-xl bg-[#8a5d10]/30 px-3 py-2.5 text-[13px] break-words text-[#ffd685]"
    >
      <b>{{ row.name }}:</b> {{ row.error }}
    </p>
    <ListRow
      v-for="p in posts"
      :key="p.id"
      :title="p.message || 'Bài không có chữ'"
      :right="p.scheduledAt ? '' : timeAgo(p.createdAt)"
      :on="openId === p.id"
      @click="openId = p.id"
    >
      <template #lead>
        <span class="relative block">
          <img
            v-if="p.picture"
            :src="p.picture"
            alt=""
            loading="lazy"
            referrerpolicy="no-referrer"
            class="h-11 w-11 rounded-xl object-cover"
          />
          <FacebookAvatar
            v-else
            :src="facebookPagePicture(p.pageId)"
            :name="p.pageName"
            size="rail"
          />
        </span>
      </template>
      <template #sub>
        <span class="block truncate text-[13px] text-(--dim)">{{ p.pageName }}</span>
        <span
          class="block truncate text-xs"
          :class="p.scheduledAt && openId !== p.id ? 'text-[#ffc857]' : 'text-(--dim)'"
          >{{ p.scheduledAt ? `Sẽ đăng ${formatDateTimeVN(p.scheduledAt)}` : counts(p) }}</span
        >
      </template>
    </ListRow>
    <p v-if="!posts.length" class="px-4 py-10 text-center text-sm text-[#93a3b4]">
      <Loader2 v-if="list.loading" class="mx-auto h-5 w-5 animate-spin text-(--chat-tick)" />
      <template v-else>{{
        kind === 'scheduled' ? 'Chưa có bài nào đang hẹn giờ.' : 'Chưa có bài đăng nào.'
      }}</template>
    </p>
    <button
      v-if="store.canLoadMore(kind)"
      type="button"
      class="pbtn mx-1 my-2 w-[calc(100%-0.5rem)]"
      :disabled="list.loading"
      @click="store.load(kind, true)"
    >
      {{ list.loading ? 'Đang tải' : 'Tải thêm bài cũ' }}
    </button>
    <template v-if="!layout.isDesktop" #foot>
      <button type="button" class="pbtn is-main w-full" @click="$emit('fresh')">
        <PencilLine class="h-4 w-4" /> Soạn bài
      </button>
    </template>
  </ListPane>
</template>
