<script setup lang="ts">
import { computed } from 'vue';
import { Bell, Check, Clock, Loader2, PencilLine, Send, TriangleAlert } from 'lucide-vue-next';
import FacebookScopeLead from '@/components/facebook/FacebookScopeLead.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useLayoutStore } from '@/stores/layout';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import type { PersonalPost } from '@/utils/facebookApi';
import { formatDateTimeVN } from '@/utils/time';

/** Bài của một nick cá nhân */
const props = defineProps<{ accountId: string }>();
defineEmits<{ fresh: [] }>();
const store = usePersonalPostsStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const layout = useLayoutStore();

const LOOK = {
  scheduled: { icon: Clock, tone: 'mute', sub: 'Đã hẹn', subTone: 'dim' },
  running: { icon: Send, tone: 'main', sub: 'Đang đăng', subTone: 'dim' },
  due: { icon: Bell, tone: 'wait', sub: 'Chờ mình đăng', subTone: 'wait' },
  done: { icon: Check, tone: 'good', sub: 'Đã đăng', subTone: 'dim' },
  failed: { icon: TriangleAlert, tone: 'bad', sub: 'Chưa đăng được', subTone: 'bad' },
} as const;
const posts = computed(() =>
  store.posts.filter(
    (p) =>
      p.accountId === props.accountId ||
      // Bài của nick đã xoá vẫn phải thấy để còn huỷ được
      !personal.accounts.some((a) => a.id === p.accountId)
  )
);
const titleOf = (p: PersonalPost): string => p.text || `${p.files.length} ảnh, video`;
</script>

<template>
  <ListPane rail title="Đăng bài" :sub="messenger.nickName(accountId)">
    <template #lead>
      <FacebookScopeLead :scope="`nick:${accountId}`" :name="messenger.nickName(accountId)" />
    </template>
    <p v-if="store.loadState === 'idle'" class="py-10 text-center">
      <Loader2 class="mx-auto h-5 w-5 animate-spin text-(--chat-tick)" />
    </p>
    <div
      v-else-if="store.loadState !== 'ready'"
      class="mx-1 space-y-2.5 rounded-xl bg-[#8a5d10]/30 px-3 py-3 text-[13px] text-[#ffd685]"
    >
      <p>
        {{
          store.loadState === 'outdated'
            ? 'Điện thoại chưa có phần đăng bài cho nick cá nhân. Cài bản mới trên điện thoại rồi bấm Thử lại.'
            : store.loadError
        }}
      </p>
      <button type="button" class="pbtn" @click="store.load()">Thử lại</button>
    </div>
    <template v-else>
      <p v-if="!posts.length" class="px-4 py-10 text-center text-sm text-[#93a3b4]">
        Chưa có bài nào.
      </p>
      <ListRow
        v-for="p in posts"
        :key="p.id"
        :icon="LOOK[p.state].icon"
        :tone="LOOK[p.state].tone"
        :sub-tone="LOOK[p.state].subTone"
        :title="titleOf(p)"
        :sub="`${LOOK[p.state].sub}, ${formatDateTimeVN(p.doneAt || p.at)}`"
        :on="store.openId === p.id"
        @click="store.openId = p.id"
      />
    </template>
    <template v-if="!layout.isDesktop && store.loadState === 'ready'" #foot>
      <button type="button" class="pbtn is-main w-full" @click="$emit('fresh')">
        <PencilLine class="h-4 w-4" /> Soạn bài
      </button>
    </template>
  </ListPane>
</template>
