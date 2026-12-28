<script setup lang="ts">
import { computed, ref } from 'vue';
import { Copy, ExternalLink, Loader2, Pencil, Trash2 } from 'lucide-vue-next';
import DateTimeInput24 from '@/components/common/DateTimeInput24.vue';
import FacebookShare from '@/components/facebook/FacebookShare.vue';
import PostPreview from '@/components/facebook/PostPreview.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import { useToastStore } from '@/stores/toast';
import type { PersonalPost } from '@/utils/facebookApi';
import { nickMode, nickState, UNSURE } from '@/utils/facebookPostView';
import { sayMoment } from '@/utils/postCalendar';
import { emptyExtras, feelingOf, toDraftFile } from '@/utils/postExtras';
import { toLocalDateTimeInput } from '@/utils/time';

/** Một bài của nick cá nhân: xem lại, đổi giờ, sang Facebook đăng, soạn lại, xoá */
const props = defineProps<{ post: PersonalPost }>();
const emit = defineEmits<{ close: []; reuse: [post: PersonalPost] }>();
const store = usePersonalPostsStore();
const messenger = useMessengerStore();
const confirm = useConfirmStore();
const toast = useToastStore();

const name = computed(() => messenger.nickName(props.post.accountId));
const when = computed(() => sayMoment(props.post.doneAt || props.post.at));
const waiting = computed(() => ['scheduled', 'due'].includes(props.post.state));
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

const busy = ref(false);
const editing = ref<{ text: string; at: string } | null>(null);
function startEdit(): void {
  editing.value = { text: props.post.text, at: toLocalDateTimeInput(new Date(props.post.at)) };
}
async function save(): Promise<void> {
  const e = editing.value;
  if (!e || busy.value) return;
  const at = new Date(e.at).getTime();
  if (!at) return toast.error('Chọn ngày và giờ đăng.');
  busy.value = true;
  const ok = await store.update(props.post.id, { text: e.text.trim(), at });
  busy.value = false;
  if (!ok) return;
  editing.value = null;
  toast.success('Đã lưu bài đăng');
}
async function remove(): Promise<void> {
  const ok = await confirm.ask({
    title: waiting.value ? 'Huỷ bài này?' : 'Xoá khỏi danh sách?',
    message: waiting.value
      ? 'Bài sẽ không được đăng.'
      : 'Bài trên Facebook, nếu có, vẫn còn nguyên.',
    confirmText: waiting.value ? 'Huỷ bài' : 'Xoá',
    variant: 'danger',
  });
  if (ok && (await store.remove(props.post.id))) emit('close');
}
</script>

<template>
  <SidePanel :title="name" :sub="`${nickState(post)}, ${when}`" @close="emit('close')">
    <template v-if="post.state !== 'running'" #actions>
      <button
        type="button"
        class="icon-btn"
        :title="waiting ? 'Huỷ bài này' : 'Xoá khỏi danh sách'"
        :aria-label="waiting ? 'Huỷ bài này' : 'Xoá khỏi danh sách'"
        @click="remove"
      >
        <Trash2 class="h-4.5 w-4.5" />
      </button>
    </template>
    <form v-if="editing" id="nick-edit" class="space-y-3" @submit.prevent="save">
      <textarea
        v-model="editing.text"
        data-spin="one"
        rows="10"
        aria-label="Sửa nội dung bài đăng"
        class="field resize-y"
      />
      <DateTimeInput24 v-model="editing.at" class="field" />
    </form>
    <div v-else class="space-y-4">
      <p
        v-if="post.state === 'failed'"
        class="rounded-xl bg-[#4a2024] px-3 py-2.5 break-words text-[#ffb4a8]"
      >
        {{ post.error }}
        <template v-if="post.unsure">{{ UNSURE }}</template>
      </p>
      <FacebookShare
        v-if="post.state === 'due'"
        :key="post.id"
        :files="post.files"
        :text="post.text"
        :todo="todo"
        hint="Bấm nút dưới, chọn Facebook, dán chữ vào rồi bấm Đăng. Nhớ kiểm tra app Facebook đang mở đúng nick."
        paste-hint="Sang Facebook thì nhấn giữ ô viết bài rồi Dán"
        @done="store.markDone(post.id)"
      />
      <PostPreview
        :name="name"
        :account-id="post.accountId"
        :text="post.text"
        :files="post.files.map(toDraftFile)"
        :extras="post.extras || emptyExtras()"
        :when="when"
        :audience="post.mode === 'auto' ? post.audience : 'FRIENDS'"
      />
      <p v-if="post.state === 'scheduled'" class="text-[13px] text-[#93a3b4]">
        Tới giờ điện thoại sẽ {{ nickMode(post) }}, nhớ để điện thoại bật.
      </p>
    </div>
    <template v-if="post.state !== 'running' && post.state !== 'due'" #foot>
      <div class="flex gap-2 [&>*]:flex-1">
        <template v-if="editing">
          <button type="button" class="pbtn" @click="editing = null">Bỏ qua</button>
          <button type="submit" form="nick-edit" class="pbtn is-main" :disabled="busy">
            <Loader2 v-if="busy" class="h-4 w-4 animate-spin" /> Lưu
          </button>
        </template>
        <button
          v-else-if="post.state === 'scheduled'"
          type="button"
          class="pbtn is-main"
          @click="startEdit"
        >
          <Pencil class="h-4 w-4" /> Sửa bài, đổi giờ
        </button>
        <template v-else>
          <button type="button" class="pbtn" @click="emit('reuse', post)">
            <Copy class="h-4 w-4" /> Soạn lại
          </button>
          <a
            v-if="post.state === 'done' && post.url"
            :href="post.url"
            target="_blank"
            rel="noopener noreferrer"
            class="pbtn is-main"
          >
            <ExternalLink class="h-4 w-4" /> Xem trên Facebook
          </a>
        </template>
      </div>
    </template>
  </SidePanel>
</template>
