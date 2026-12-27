<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Loader2, MessageCircle, Pin, PinOff, RefreshCw, Trash2 } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageHead from '@/components/page/PageHead.vue';
import StoryPhone from '@/components/stories/StoryPhone.vue';
import { buildStoryMediaUrl } from '@/config/firebase';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { useStoriesStore } from '@/stores/stories';
import { useToastStore } from '@/stores/toast';
import type { ActiveStoryItem, StoryViewerItem } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import { sayMoment } from '@/utils/postCalendar';

/** Một Story đang hiện trên Telegram và những người đã xem */
const props = defineProps<{ story: ActiveStoryItem; token: string }>();
const emit = defineEmits<{ back: [] }>();
const router = useRouter();
const accounts = useAccountsStore();
const inbox = useInboxStore();
const stories = useStoriesStore();
const confirm = useConfirmStore();
const toast = useToastStore();
const viewers = ref<StoryViewerItem[]>([]);
const total = ref(0);
const loading = ref(false);
const failed = ref('');
const opening = ref('');
const pinning = ref(false);
const nick = computed(() => accounts.getAccountById(props.story.accountId));

async function load(): Promise<void> {
  const { accountId, storyId } = props.story;
  loading.value = true;
  failed.value = '';
  try {
    const res = await stories.fetchViews(accountId, storyId);
    if (props.story.storyId !== storyId || props.story.accountId !== accountId) return;
    viewers.value = res.viewers;
    total.value = res.totalCount;
  } catch (err) {
    failed.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}
watch(
  () => `${props.story.accountId}:${props.story.storyId}`,
  () => {
    viewers.value = [];
    total.value = props.story.viewsCount;
    void load();
  },
  { immediate: true }
);
async function chat(v: StoryViewerItem): Promise<void> {
  const accountId = props.story.accountId;
  opening.value = v.userId;
  try {
    const res = await dispatchWorkerCommand<{ conversationId?: string }>(
      'open_chat_by_target',
      { accountId, target: v.username ? `@${v.username}` : v.userId },
      accountId,
      25_000
    );
    if (!res.conversationId) return;
    inbox.selectConversation(res.conversationId);
    await router.push({ path: '/inbox', query: { conv: res.conversationId } });
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    opening.value = '';
  }
}
async function pin(): Promise<void> {
  pinning.value = true;
  try {
    await stories.togglePinStory(props.story.accountId, props.story.storyId, !props.story.pinned);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    pinning.value = false;
  }
}
async function remove(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Xoá Story này?',
    message: 'Story sẽ bị gỡ khỏi Telegram ngay.',
    confirmText: 'Xoá Story',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await stories.deleteActiveStory(props.story.accountId, props.story.storyId);
    toast.success('Đã xoá Story.');
    emit('back');
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <PageHead
    :title="nick?.nick || 'Story'"
    :sub="`Đăng ${sayMoment(story.date)}, ${total} lượt xem, ${story.reactionsCount} tim`"
    back
    @back="emit('back')"
  >
    <button
      type="button"
      class="icon-btn"
      :title="story.pinned ? 'Bỏ ghim khỏi trang cá nhân' : 'Ghim lên trang cá nhân'"
      :aria-label="story.pinned ? 'Bỏ ghim khỏi trang cá nhân' : 'Ghim lên trang cá nhân'"
      :disabled="pinning"
      @click="pin"
    >
      <PinOff v-if="story.pinned" class="h-4.5 w-4.5" />
      <Pin v-else class="h-4.5 w-4.5" />
    </button>
    <button type="button" class="icon-btn" title="Xoá Story" aria-label="Xoá Story" @click="remove">
      <Trash2 class="h-4.5 w-4.5" />
    </button>
  </PageHead>
  <div class="flex min-h-0 flex-1 max-lg:flex-col max-lg:overflow-y-auto">
    <div class="min-h-0 min-w-0 flex-1 p-4 max-lg:h-[52dvh] max-lg:flex-none lg:p-6">
      <StoryPhone :name="nick?.nick" :note="sayMoment(story.date)" :caption="story.caption">
        <img
          v-if="token"
          :src="buildStoryMediaUrl(story.accountId, story.storyId, token)"
          class="h-full w-full object-cover"
          alt="Ảnh của Story"
        />
        <template v-if="nick" #avatar>
          <TelegramAvatar
            :account-id="nick.id"
            entity-id="me"
            :has-photo="nick.hasPhoto"
            :name="nick.nick"
            :fallback-color="nick.color"
            size="rail"
          />
        </template>
      </StoryPhone>
    </div>
    <section
      class="flex shrink-0 flex-col border-black/30 bg-[#17212b] max-lg:border-t lg:w-80 lg:border-l"
      aria-label="Người đã xem"
    >
      <div class="flex items-center justify-between gap-2 py-2 pr-2 pl-4">
        <h3 class="font-bold text-white">Người đã xem</h3>
        <button
          type="button"
          class="icon-btn"
          title="Tải lại"
          aria-label="Tải lại"
          :disabled="loading"
          @click="load"
        >
          <RefreshCw class="h-4 w-4" :class="loading ? 'animate-spin' : ''" />
        </button>
      </div>
      <div class="min-h-0 flex-1 px-2 pb-3 lg:overflow-y-auto">
        <ListRow
          v-for="v in viewers"
          :key="v.userId"
          :title="v.name"
          :sub="[v.username && `@${v.username}`, sayMoment(v.viewedAt)].filter(Boolean).join(' · ')"
          still
        >
          <template #lead>
            <TelegramAvatar
              :account-id="story.accountId"
              :entity-id="v.userId"
              :has-photo="v.hasPhoto"
              :name="v.name"
              size="rail"
            />
          </template>
          <template #end>
            <span v-if="v.reaction" class="text-lg">{{ v.reaction }}</span>
            <button
              type="button"
              class="icon-btn"
              :title="`Nhắn ${v.name}`"
              :aria-label="`Nhắn ${v.name}`"
              :disabled="Boolean(opening)"
              @click="chat(v)"
            >
              <Loader2 v-if="opening === v.userId" class="h-4.5 w-4.5 animate-spin" />
              <MessageCircle v-else class="h-4.5 w-4.5" />
            </button>
          </template>
        </ListRow>
        <p v-if="failed" role="alert" class="px-3 py-6 text-center text-[#ffb4a8]">{{ failed }}</p>
        <p v-else-if="!viewers.length" class="px-3 py-6 text-center text-slate-400">
          {{
            loading
              ? 'Đang tải…'
              : 'Chưa có tên người xem. Telegram chỉ giữ danh sách này trong 24 giờ.'
          }}
        </p>
      </div>
    </section>
  </div>
</template>
