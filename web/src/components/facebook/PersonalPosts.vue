<script setup lang="ts">
import { computed, ref } from 'vue';
import { ExternalLink, Loader2, Pencil, Trash2 } from 'lucide-vue-next';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import PersonalPostComposer from '@/components/facebook/PersonalPostComposer.vue';
import PostPreview from '@/components/facebook/PostPreview.vue';
import FacebookShare from '@/components/facebook/FacebookShare.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { usePersonalPostsStore } from '@/stores/personalPosts';
import type { PersonalPost } from '@/utils/facebookApi';
import { feelingOf } from '@/utils/postExtras';
import { formatDateTimeVN } from '@/utils/time';

const props = defineProps<{ accountId: string }>();

const store = usePersonalPostsStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const confirm = useConfirmStore();
const root = ref<HTMLElement | null>(null);

const STATE: Record<PersonalPost['state'], { label: string; tone: string }> = {
  scheduled: { label: 'Đã hẹn', tone: 'bg-sky-500/15 text-sky-300' },
  running: { label: 'Đang đăng', tone: 'bg-sky-500/15 text-sky-300' },
  due: { label: 'Chờ mình đăng', tone: 'bg-amber-500/15 text-amber-300' },
  done: { label: 'Đã đăng', tone: 'bg-emerald-500/15 text-emerald-300' },
  failed: { label: 'Chưa đăng được', tone: 'bg-rose-500/15 text-rose-300' },
};

const posts = computed(() =>
  store.posts.filter(
    (p) =>
      p.accountId === props.accountId ||
      // Bài của nick đã xóa vẫn phải thấy để còn hủy được
      !personal.accounts.some((a) => a.id === p.accountId)
  )
);

const previewWhen = computed(() => {
  const at = store.draft.scheduleOn && store.draft.scheduleAt;
  return at ? formatDateTimeVN(new Date(at).getTime()) : 'Vừa xong';
});

/** Facebook không cho điền sẵn, phải tự chọn lại trong app */
function todoOf(p: PersonalPost): string[] {
  const { tags = [], place, feeling } = p.extras || {};
  const f = feelingOf(feeling || '');
  return [
    ...(tags.length ? [`Gắn thẻ: ${tags.map((t) => t.name).join(', ')}`] : []),
    ...(f ? [`Cảm xúc: ${f.emoji} ${f.label}`] : []),
    ...(place ? [`Vị trí: ${place.name}`] : []),
  ];
}

function onCreated(post: PersonalPost): void {
  if (post.state === 'due') store.openId = post.id;
}
function reuse(p: PersonalPost): void {
  store.reuse(p);
  root.value?.scrollIntoView({ block: 'start' });
}
async function remove(p: PersonalPost): Promise<void> {
  const waiting = p.state === 'scheduled' || p.state === 'due';
  const ok = await confirm.ask({
    title: waiting ? 'Hủy bài này?' : 'Xóa khỏi danh sách?',
    message: waiting ? 'Bài sẽ không được đăng.' : 'Bài trên Facebook, nếu có, vẫn còn nguyên.',
    confirmText: waiting ? 'Hủy bài' : 'Xóa',
    variant: 'danger',
  });
  if (ok) await store.remove(p.id);
}
</script>

<template>
  <div ref="root" class="mx-auto max-w-6xl">
    <div
      v-if="store.loadState === 'outdated' || store.loadState === 'error'"
      class="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center"
    >
      <p class="font-semibold text-white">
        {{
          store.loadState === 'outdated'
            ? 'Worker trên điện thoại chưa có phần đăng bài cho nick cá nhân'
            : 'Chưa tải được'
        }}
      </p>
      <p class="mt-1 text-xs text-slate-400">
        {{ store.loadState === 'outdated' ? 'Cài gói cập nhật mới rồi bấm Thử lại.' : store.loadError }}
      </p>
      <button
        type="button"
        class="mt-3 rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold hover:bg-slate-800"
        @click="store.load()"
      >
        Thử lại
      </button>
    </div>
    <p v-else-if="store.loadState === 'idle'" class="flex justify-center p-8 text-slate-400">
      <Loader2 class="h-5 w-5 animate-spin" />
    </p>

    <div v-else class="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <PersonalPostComposer :account-id="accountId" @created="onCreated" />
      <div class="min-w-0 space-y-2.5">
        <PostPreview
          v-if="store.draft.text.trim() || store.draft.files.length"
          class="mb-4"
          :name="messenger.nickName(accountId)"
          :account-id="accountId"
          :text="store.draft.text"
          :files="store.draft.files"
          :extras="store.draft.extras"
          :when="previewWhen"
          :audience="store.draft.mode === 'auto' ? store.draft.audience : 'FRIENDS'"
        />
        <p v-if="posts.length === 0" class="rounded-2xl border border-slate-800 p-6 text-center text-xs text-slate-400">
          Chưa có bài nào.
        </p>
        <article
          v-for="p in posts"
          :key="p.id"
          class="rounded-2xl border border-slate-800 bg-slate-900/70 p-3"
        >
          <div class="flex items-center gap-2.5">
            <MessengerNickAvatar :id="p.accountId" size="sm" />
            <div class="min-w-0 flex-1">
              <p class="truncate text-xs font-semibold text-white">{{ messenger.nickName(p.accountId) }}</p>
              <p class="text-[11px] text-slate-400">
                {{ p.mode === 'auto' ? 'Tự đăng' : 'Nhắc đăng' }} · {{ formatDateTimeVN(p.doneAt || p.at) }}
              </p>
            </div>
            <span class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold" :class="STATE[p.state].tone">
              {{ STATE[p.state].label }}
            </span>
          </div>
          <p v-if="p.text" class="mt-2 line-clamp-3 text-xs break-words whitespace-pre-line text-slate-200">{{ p.text }}</p>
          <p v-if="p.files.length" class="mt-1 text-[11px] text-slate-400">Kèm {{ p.files.length }} ảnh/video</p>
          <p v-if="p.state === 'failed'" class="mt-2 rounded-xl bg-rose-500/10 px-3 py-2 text-xs break-words text-rose-200">
            {{ p.error }}
            <template v-if="p.unsure"> Bài có thể đã lên rồi, xem tường của nick trước khi đăng lại.</template>
          </p>
          <FacebookShare
            v-if="p.state === 'due' && store.openId === p.id"
            :files="p.files"
            :text="p.text"
            :todo="todoOf(p)"
            hint="Bấm nút dưới, chọn Facebook, dán chữ vào rồi bấm Đăng. Nhớ kiểm tra app Facebook đang mở đúng nick."
            paste-hint="Sang Facebook thì nhấn giữ ô viết bài rồi Dán"
            @done="store.markDone(p.id)"
          />
          <div v-if="p.state !== 'running'" class="mt-2 flex flex-wrap gap-1.5 text-xs font-semibold">
            <button
              v-if="p.state === 'due' && store.openId !== p.id"
              type="button"
              class="rounded-lg bg-blue-600 px-3 py-1.5 text-white hover:bg-blue-500"
              @click="store.openId = p.id"
            >
              Đăng bài này
            </button>
            <a
              v-if="p.state === 'done' && p.url"
              :href="p.url"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-blue-300 hover:bg-slate-800"
            >
              <ExternalLink class="h-3.5 w-3.5" /> Xem trên Facebook
            </a>
            <button
              v-if="p.state === 'failed' || p.state === 'done'"
              type="button"
              class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-slate-300 hover:bg-slate-800"
              @click="reuse(p)"
            >
              <Pencil class="h-3.5 w-3.5" /> Soạn lại
            </button>
            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
              @click="remove(p)"
            >
              <Trash2 class="h-3.5 w-3.5" />
              {{ p.state === 'scheduled' || p.state === 'due' ? 'Hủy bài' : 'Xóa' }}
            </button>
          </div>
        </article>
      </div>
    </div>
  </div>
</template>
