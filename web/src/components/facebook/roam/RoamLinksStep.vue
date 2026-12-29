<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ExternalLink, Loader2, Trash2, UserCheck, X } from 'lucide-vue-next';
import ActorFace from '@/components/facebook/groupposts/ActorFace.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import { useCommentRunsStore, type RoamDraftPost } from '@/stores/commentRuns';
import { useGroupShareDraftStore } from '@/stores/groupShareDraft';
import { useMessengerStore } from '@/stores/messenger';
import { timeAgo } from '@/utils/clock';
import { ROAM_LIMITS } from '@/utils/commentRunApi';

/** Bước 1 của luồng Dán link: dán tối đa 50 link, đọc bài trên điện thoại, chỉ hiện 6 bài đầu + Xem thêm */
const props = defineProps<{ reactOnly: boolean }>();

const INITIAL_POSTS = 6;
const store = useCommentRunsStore();
const accounts = useGroupShareDraftStore();
const messenger = useMessengerStore();
const d = computed(() => store.draft);

const readerId = computed({
  get: () => {
    if (accounts.cookieNicks.some((a) => a.id === d.value.readerId)) return d.value.readerId;
    return accounts.cookieNicks[0]?.id || '';
  },
  set: (id: string) => (d.value.readerId = id),
});
const readerName = computed(() =>
  readerId.value ? messenger.nickName(readerId.value) : 'Chưa có nick'
);
const shownLimit = ref(INITIAL_POSTS);
watch(
  () => d.value.posts.length,
  (len) => {
    if (len <= INITIAL_POSTS) shownLimit.value = INITIAL_POSTS;
  }
);
const linkLinesCount = computed(
  () =>
    d.value.linksText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean).length
);

function postAlreadyDone(post: RoamDraftPost): boolean {
  if (!post.ok || !store.selectedActors.length) return false;
  return store.selectedActors.every((a) =>
    props.reactOnly ? store.hasReactedBefore(a.key, post) : store.hasCommentedBefore(a.key, post)
  );
}
</script>

<template>
  <BulkStep
    :n="1"
    title="Dán link bài viết"
    sub="Mỗi dòng một link bài nhóm hoặc trang cá nhân, tối đa 50 link"
  >
    <template #end>
      <div class="flex flex-wrap items-center gap-1.5">
        <ChipPop
          v-if="accounts.cookieNicks.length > 1"
          :label="`Đọc bằng ${readerName}`"
          :icon="UserCheck"
        >
          <template #default="{ close }">
            <p class="mb-2 text-xs font-semibold text-[#93a3b4]">Chọn nick dùng để đọc link</p>
            <button
              v-for="n in accounts.cookieNicks"
              :key="n.id"
              type="button"
              class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-white/8"
              :class="readerId === n.id ? 'bg-(--chat-own) text-white' : ''"
              @click="
                readerId = n.id;
                close();
              "
            >
              <ActorFace :actor="`nick:${n.id}`" :name="messenger.nickName(n.id)" size="sm" />
              <span class="truncate font-semibold">{{ messenger.nickName(n.id) }}</span>
            </button>
          </template>
        </ChipPop>
        <button
          v-if="store.badPosts.length"
          type="button"
          class="pbtn is-bad !min-h-8 !rounded-[10px] !px-2.5 !text-[12.5px]"
          @click="store.clearBrokenPosts"
        >
          Bỏ {{ store.badPosts.length }} link hỏng
        </button>
        <button
          type="button"
          class="pbtn is-main !min-h-8 !rounded-[10px] !px-3 !text-[12.5px]"
          :disabled="store.reading || !readerId || store.loadState === 'outdated'"
          @click="store.readLinks(readerId)"
        >
          <Loader2 v-if="store.reading" class="h-3.5 w-3.5 animate-spin" />
          <template v-if="store.reading && store.readProgress">
            Đang đọc {{ store.readProgress.done }}/{{ store.readProgress.total }}
          </template>
          <template v-else>Đọc link</template>
        </button>
      </div>
    </template>

    <textarea
      v-model="d.linksText"
      rows="4"
      aria-label="Danh sách link bài viết"
      placeholder="Dán nhiều link bài Facebook vào đây, mỗi dòng một link"
      class="field block min-h-24 w-full resize-y leading-relaxed"
    />
    <div v-if="linkLinesCount > ROAM_LIMITS.maxLinks" class="text-[13px] text-[#ffb4a8]">
      Bạn đang dán {{ linkLinesCount }} dòng, mỗi lần đọc tối đa {{ ROAM_LIMITS.maxLinks }} link.
    </div>

    <template v-if="d.posts.length">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <strong class="text-[13.5px] text-white">
          Bài đã đọc được ({{ store.okPosts.length }} hợp lệ<template v-if="store.badPosts.length"
            >, {{ store.badPosts.length }} hỏng</template
          >)
        </strong>
        <button type="button" class="chip !h-7 !text-xs" @click="store.clearAllPosts">
          <Trash2 class="h-3 w-3" /> Xoá danh sách
        </button>
      </div>
      <ul class="space-y-2">
        <li
          v-for="(p, i) in d.posts.slice(0, shownLimit)"
          :key="p.id"
          class="flex items-start gap-2.5 rounded-[13px] border px-3 py-2.5"
          :class="p.ok ? 'border-transparent bg-[#0e1621]' : 'border-[#ff8a7a]/30 bg-[#dc2f2f]/10'"
        >
          <span
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
            :class="p.ok ? 'bg-[#25508a]' : 'bg-[#7f2c2c]'"
          >
            {{ p.ok ? i + 1 : '!' }}
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span class="truncate text-[13.5px] font-bold text-white">
                {{ p.ok ? p.placeName : 'Không đọc được bài' }}
              </span>
              <span v-if="p.ok && (p.authorName || p.createdAt)" class="text-xs text-[#93a3b4]">
                {{
                  [p.authorName, p.createdAt ? timeAgo(p.createdAt) : ''].filter(Boolean).join(', ')
                }}
              </span>
              <span
                class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                :class="
                  !p.ok
                    ? 'bg-[#dc2f2f]/25 text-[#ffb4a8]'
                    : postAlreadyDone(p)
                      ? 'bg-[#ffc857]/18 text-[#ffc857]'
                      : 'bg-[#4dcd7e]/16 text-[#4dcd7e]'
                "
              >
                {{
                  !p.ok ? 'Link hỏng' : postAlreadyDone(p) ? 'Đã tương tác trước đó' : 'Sẵn sàng'
                }}
              </span>
            </div>
            <p v-if="p.ok" class="mt-0.5 line-clamp-2 text-[13px] break-words text-[#c3cfda]">
              {{ p.snippet || p.url }}
            </p>
            <p v-else class="mt-0.5 text-[12.5px] break-words text-[#ffb4a8]">
              {{ p.inputUrl }}: {{ p.error }}
            </p>
          </div>
          <div class="flex shrink-0 items-center gap-0.5">
            <a
              v-if="p.ok && p.url"
              :href="p.url"
              target="_blank"
              rel="noopener"
              class="icon-btn !h-8 !w-8"
              title="Mở bài trên Facebook"
              aria-label="Mở bài trên Facebook"
            >
              <ExternalLink class="h-3.5 w-3.5" />
            </a>
            <button
              type="button"
              class="icon-btn !h-8 !w-8"
              title="Bỏ bài này"
              aria-label="Bỏ bài này"
              @click="store.removePost(p.id)"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </li>
      </ul>
      <div v-if="d.posts.length > shownLimit || shownLimit > INITIAL_POSTS" class="flex gap-2">
        <button
          v-if="d.posts.length > shownLimit"
          type="button"
          class="pbtn flex-1"
          @click="shownLimit += 12"
        >
          Xem thêm, còn {{ d.posts.length - shownLimit }} bài
        </button>
        <button
          v-if="shownLimit > INITIAL_POSTS"
          type="button"
          class="pbtn"
          @click="shownLimit = INITIAL_POSTS"
        >
          Thu gọn
        </button>
      </div>
    </template>
  </BulkStep>
</template>
