<script setup lang="ts">
import { computed } from 'vue';
import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-vue-next';
import FacebookShare from '@/components/facebook/FacebookShare.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import PostPreview from '@/components/facebook/PostPreview.vue';
import PageHead from '@/components/page/PageHead.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import type { PersonalPost } from '@/utils/facebookApi';
import { emptyExtras, feelingOf, type DraftFile } from '@/utils/postExtras';
import { formatDateTimeVN } from '@/utils/time';

/** Một bài của nick cá nhân: xem lại, sang Facebook đăng, soạn lại, xoá */
const props = defineProps<{ post: PersonalPost }>();
const emit = defineEmits<{ back: []; fresh: [] }>();
const store = usePersonalPostsStore();
const messenger = useMessengerStore();
const confirm = useConfirmStore();

const STATE: Record<PersonalPost['state'], string> = {
  scheduled: 'Đã hẹn',
  running: 'Đang đăng',
  due: 'Chờ mình đăng',
  done: 'Đã đăng',
  failed: 'Chưa đăng được',
};
const when = computed(() => formatDateTimeVN(props.post.doneAt || props.post.at));
const waiting = computed(() => ['scheduled', 'due'].includes(props.post.state));
const files = computed<DraftFile[]>(() =>
  props.post.files.map((f) => ({
    id: f.filename,
    filename: f.filename,
    originalName: f.name,
    mimeType: f.mimeType,
    size: 0,
    kind: f.mimeType.startsWith('video/') ? 'video' : 'photo',
    ...(f.alt ? { alt: f.alt } : {}),
  }))
);
/** Facebook không cho điền sẵn, phải tự chọn lại trong app */
const todo = computed(() => {
  const { tags = [], place, feeling } = props.post.extras || {};
  const f = feelingOf(feeling || '');
  return [
    ...(tags.length ? [`Gắn thẻ: ${tags.map((t) => t.name).join(', ')}`] : []),
    ...(f ? [`Cảm xúc: ${f.emoji} ${f.label}`] : []),
    ...(place ? [`Vị trí: ${place.name}`] : []),
  ];
});

function reuse(): void {
  store.reuse(props.post);
  emit('fresh');
}
async function remove(): Promise<void> {
  const { id } = props.post;
  const ok = await confirm.ask({
    title: waiting.value ? 'Huỷ bài này?' : 'Xoá khỏi danh sách?',
    message: waiting.value
      ? 'Bài sẽ không được đăng.'
      : 'Bài trên Facebook, nếu có, vẫn còn nguyên.',
    confirmText: waiting.value ? 'Huỷ bài' : 'Xoá',
    variant: 'danger',
  });
  if (!ok) return;
  await store.remove(id);
  emit('back');
}
</script>

<template>
  <PageHead
    back
    :title="messenger.nickName(post.accountId)"
    :sub="`${STATE[post.state]}, ${when}`"
    @back="emit('back')"
  >
    <template #lead><MessengerNickAvatar :id="post.accountId" size="rail" /></template>
    <button type="button" class="chip" @click="emit('fresh')">
      <Plus class="h-3.5 w-3.5" /> Bài mới
    </button>
  </PageHead>
  <div class="tg-chat-bg min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-sm lg:p-5">
    <div class="mx-auto max-w-[500px] space-y-3">
      <p
        v-if="post.state === 'failed'"
        class="rounded-xl bg-[#4a2024] px-3 py-2.5 break-words text-[#ffb4a8]"
      >
        {{ post.error }}
        <template v-if="post.unsure">
          Bài có thể đã lên rồi, xem tường của nick trước khi đăng lại.</template
        >
      </p>
      <section v-if="post.state === 'due'" class="pcard">
        <FacebookShare
          :key="post.id"
          :files="post.files"
          :text="post.text"
          :todo="todo"
          hint="Bấm nút dưới, chọn Facebook, dán chữ vào rồi bấm Đăng. Nhớ kiểm tra app Facebook đang mở đúng nick."
          paste-hint="Sang Facebook thì nhấn giữ ô viết bài rồi Dán"
          @done="store.markDone(post.id)"
        />
      </section>
      <PostPreview
        :name="messenger.nickName(post.accountId)"
        :account-id="post.accountId"
        :text="post.text"
        :files="files"
        :extras="post.extras || emptyExtras()"
        :when="when"
        :audience="post.mode === 'auto' ? post.audience : 'FRIENDS'"
      />
    </div>
  </div>
  <footer
    v-if="post.state !== 'running'"
    class="flex shrink-0 flex-wrap items-center gap-2 border-t border-black/30 bg-[#17212b] px-3 py-3 max-lg:[&>*]:flex-1 lg:px-4"
  >
    <a
      v-if="post.state === 'done' && post.url"
      :href="post.url"
      target="_blank"
      rel="noopener noreferrer"
      class="pbtn is-main"
    >
      <ExternalLink class="h-4 w-4" /> Xem trên Facebook
    </a>
    <button
      v-if="post.state === 'failed' || post.state === 'done'"
      type="button"
      class="pbtn"
      @click="reuse"
    >
      <Pencil class="h-4 w-4" /> Soạn lại
    </button>
    <button type="button" class="pbtn is-bad lg:ml-auto" @click="remove">
      <Trash2 class="h-4 w-4" /> {{ waiting ? 'Huỷ bài' : 'Xoá' }}
    </button>
  </footer>
</template>
