<script setup lang="ts">
import { computed, ref } from 'vue';
import { FileText, Loader2, RefreshCw } from 'lucide-vue-next';
import FacebookScopeLead from '@/components/facebook/FacebookScopeLead.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import { useMessengerStore } from '@/stores/messenger';
import { threadsOf, usePersonalCommentsStore } from '@/stores/personalComments';
import { formatDateTimeVN } from '@/utils/time';

/** Các bài trên tường của một nick, chọn bài để đọc bình luận */
const props = defineProps<{ accountId: string }>();
const openId = defineModel<string>({ required: true });
const store = usePersonalCommentsStore();
const messenger = useMessengerStore();
const link = ref('');
const waitingOnly = ref(false);

const wall = computed(() => store.walls[props.accountId]);
const busy = computed(() => store.busy[props.accountId] || '');
const posts = computed(() =>
  (wall.value?.posts || [])
    .map((post) => ({ post, waiting: threadsOf(post).filter((t) => t.waiting).length }))
    .filter((x) => !waitingOnly.value || x.waiting > 0)
);
async function addLink(): Promise<void> {
  if (link.value.trim() && (await store.add(props.accountId, link.value.trim()))) link.value = '';
}
</script>

<template>
  <ListPane
    rail
    title="Bình luận"
    :sub="
      wall?.readAt
        ? `${messenger.nickName(accountId)}, đọc lúc ${formatDateTimeVN(wall.readAt)}`
        : messenger.nickName(accountId)
    "
  >
    <template #lead>
      <FacebookScopeLead :scope="`nick:${accountId}`" :name="messenger.nickName(accountId)" />
    </template>
    <template #top>
      <div class="px-3 pb-2.5">
        <button
          type="button"
          class="pbtn is-main w-full"
          :disabled="Boolean(busy)"
          @click="store.refresh(accountId)"
        >
          <RefreshCw class="h-4 w-4" :class="busy === 'refresh' ? 'animate-spin' : ''" />
          {{ busy === 'refresh' ? 'Đang đọc, chờ chừng nửa phút' : 'Đọc bình luận mới' }}
        </button>
      </div>
    </template>
    <template #filters>
      <div class="flex gap-1.5 px-3 pb-2.5">
        <button
          type="button"
          class="chip"
          :class="waitingOnly ? '' : 'is-on'"
          :aria-pressed="!waitingOnly"
          @click="waitingOnly = false"
        >
          Tất cả
        </button>
        <button
          type="button"
          class="chip"
          :class="waitingOnly ? 'is-on' : ''"
          :aria-pressed="waitingOnly"
          @click="waitingOnly = true"
        >
          Chưa trả lời
          <span v-if="store.waitingByAccount[accountId]" class="tabular-nums">{{
            store.waitingByAccount[accountId]
          }}</span>
        </button>
      </div>
    </template>

    <p
      v-if="store.errors[accountId]"
      class="mx-1 mb-2 rounded-xl bg-[#8a5d10]/30 px-3 py-2.5 text-[13px] text-[#ffd685]"
    >
      {{
        store.outdated
          ? 'Điện thoại chưa có phần bình luận nick cá nhân. Cài bản mới trên điện thoại rồi mở lại.'
          : store.errors[accountId]
      }}
    </p>
    <p v-else-if="!wall" class="py-10 text-center">
      <Loader2 class="mx-auto h-5 w-5 animate-spin text-(--chat-tick)" />
    </p>
    <p v-else-if="!posts.length" class="px-4 py-10 text-center text-sm text-[#93a3b4]">
      {{
        waitingOnly
          ? 'Không có bình luận nào chờ trả lời.'
          : 'Chưa có bài nào. Bấm "Đọc bình luận mới".'
      }}
    </p>
    <ListRow
      v-for="{ post, waiting } in posts"
      :key="post.id"
      :icon="FileText"
      :title="post.text || 'Bài không có chữ'"
      :sub="`${post.comments.length} bình luận, đăng ${formatDateTimeVN(post.createdAt)}`"
      :count="waiting"
      :on="openId === post.id"
      @click="openId = post.id"
    />
    <template #foot>
      <form class="flex gap-2" @submit.prevent="addLink">
        <input
          v-model="link"
          type="text"
          inputmode="url"
          placeholder="Thiếu bài nào thì dán link"
          aria-label="Link bài viết của nick"
          class="field min-w-0 flex-1"
        />
        <button type="submit" class="pbtn" :disabled="!link.trim() || Boolean(busy)">
          {{ busy === 'add' ? 'Đang đọc' : 'Thêm' }}
        </button>
      </form>
    </template>
  </ListPane>
</template>
