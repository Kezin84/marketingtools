<script setup lang="ts">
import { computed } from 'vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import PostPreview from '@/components/facebook/PostPreview.vue';
import PostRunScreen from '@/components/posting/PostRunScreen.vue';
import PostStage from '@/components/posting/PostStage.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookPostsStore, type PostRun } from '@/stores/facebookPosts';
import { facebookPagePicture } from '@/utils/facebookApi';
import { UNSURE } from '@/utils/facebookPostView';
import { sayMoment } from '@/utils/postCalendar';
import { activeMentions } from '@/utils/postExtras';
import type { PostRow, PostView } from '@/utils/postView';

/** Lần bấm Đăng gần nhất: nơi nào lên rồi, nơi nào lỗi, nick nào chờ mình tự đăng */
const props = defineProps<{ run: PostRun; view: PostView; rows: PostRow[]; now: number }>();
const emit = defineEmits<{ back: []; open: [row: PostRow]; copy: [] }>();
const store = useFacebookPostsStore();
const confirm = useConfirmStore();

const first = computed(() => props.run.rows[0]!);
const nickName = (kind: string): string => (kind === 'page' ? 'Trang' : 'Nick cá nhân');
async function retry(row?: PostRow): Promise<void> {
  const failed = props.rows.filter((r) => (row ? r.id === row.id : r.state === 'failed'));
  const tries = props.run.rows.filter((r) => failed.some((f) => f.id === `${r.kind}:${r.id}`));
  // Bài lỗi vì mất liên lạc có thể đã lên rồi, đăng lại là thành hai bài
  if (failed.some((r) => r.error.includes(UNSURE))) {
    const ok = await confirm.ask({
      title: 'Đăng lại?',
      message:
        'Lần trước mất liên lạc giữa chừng nên bài có thể đã lên rồi. Xem trên Facebook trước, nếu có rồi mà đăng lại thì sẽ thành hai bài.',
      confirmText: 'Đã xem, đăng lại',
      variant: 'warning',
    });
    if (!ok) return;
  }
  store.retry(tries);
}
function act(action: string): void {
  if (action !== 'delete') return;
  store.run = null;
  emit('back');
}
</script>

<template>
  <PostRunScreen
    :run="view"
    :rows="rows"
    :loading="false"
    :now="now"
    :busy="store.posting"
    :nick-name="nickName"
    @back="emit('back')"
    @act="act"
    @retry="retry"
    @open="emit('open', $event)"
    @copy="emit('copy')"
  >
    <template #face="{ row }">
      <FacebookAvatar
        v-if="row.account === 'page'"
        :src="facebookPagePicture(row.chat)"
        :name="row.name"
        size="rail"
      />
      <MessengerNickAvatar v-else :id="row.chat" size="rail" />
    </template>
    <template #preview>
      <PostStage :empty="false">
        <PostPreview
          :name="first.name"
          :page-id="first.kind === 'page' ? first.id : undefined"
          :account-id="first.id"
          :text="run.draft.text"
          :files="run.draft.files"
          :extras="{
            ...run.draft.extras,
            tags:
              first.kind === 'page'
                ? activeMentions(run.draft.text, run.draft.extras.tags)
                : run.draft.friends[first.id] || [],
          }"
          :when="run.scheduleAt ? sayMoment(run.scheduleAt) : 'Vừa xong'"
          :audience="
            first.kind === 'nick' && run.draft.mode === 'auto'
              ? run.draft.audience
              : first.kind === 'nick'
                ? 'FRIENDS'
                : undefined
          "
          :first-comment="first.kind === 'page' && !run.scheduleAt ? run.draft.firstComment : ''"
        />
      </PostStage>
    </template>
  </PostRunScreen>
</template>
