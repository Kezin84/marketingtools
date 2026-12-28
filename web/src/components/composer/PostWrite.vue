<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Copy,
  FileText,
  ListOrdered,
  Plus,
  RotateCcw,
  Shuffle,
  Trash2,
  UserRoundPen,
} from 'lucide-vue-next';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import PostTools from '@/components/posting/PostTools.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useComposerStore } from '@/stores/composer';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment, PostTemplateDoc } from '@/types';
import {
  cloneComposerDraft,
  cloneScriptPost,
  copyScheduleSettings,
  createDefaultComposerDraft,
  createEmptyScriptPost,
  draftHasContent,
  postItemHasContent,
} from '@/utils/composerDraft';
import type { MoreItem } from '@/utils/moreMenu';

/** Bước 2: một hoặc nhiều bài, có thể mỗi nick một bài riêng */
defineProps<{ wide: boolean }>();
const emit = defineEmits<{ templates: [on: boolean] }>();
const accounts = useAccountsStore();
const store = useComposerStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();
const box = ref<HTMLElement | null>(null);
const editor = ref<InstanceType<typeof TelegramEditor> | null>(null);

const d = computed(() => store.draft);
const post = computed(() => store.post);
const nick = computed(() => accounts.getAccountById(store.editingNick || store.nicks[0]) || null);
/** Nick có nhóm hoặc đã soạn bài riêng */
const ownNicks = computed(() => [
  ...new Set(
    [...store.nicks, ...Object.keys(store.drafts).filter(store.hasOwn), store.editingNick].filter(
      Boolean
    )
  ),
]);
const byTime = computed(
  () =>
    d.value.dispatchMode === 'recurring_campaign' ||
    (d.value.dispatchMode === 'native_schedule' && d.value.nativeSubMode === 'batch')
);
const turns = computed(() => {
  if (d.value.posts.length < 2) return '';
  const who = byTime.value ? 'Mỗi giờ đăng' : 'Mỗi nhóm';
  return d.value.scriptRotationMode === 'random'
    ? `${who} nhận một bài bất kỳ`
    : `${who} nhận một bài, lần lượt`;
});

function add(): void {
  d.value.posts.push(createEmptyScriptPost());
  d.value.activePostIndex = d.value.posts.length - 1;
}
function double(): void {
  const copy = cloneScriptPost(post.value, true);
  if (copy.label) copy.label = `${copy.label} (bản sao)`;
  d.value.posts.splice(d.value.activePostIndex + 1, 0, copy);
  d.value.activePostIndex++;
}
function shift(step: 1 | -1): void {
  const { posts, activePostIndex: at } = d.value;
  const [item] = posts.splice(at, 1);
  posts.splice(at + step, 0, item);
  d.value.activePostIndex = at + step;
}
async function sure(message: string, confirmText: string): Promise<boolean> {
  return confirmModal.ask({ title: `${confirmText}?`, message, confirmText, variant: 'warning' });
}
async function remove(): Promise<void> {
  const at = d.value.activePostIndex;
  if (
    postItemHasContent(post.value) &&
    !(await sure('Chữ và ảnh của bài này sẽ mất.', `Xoá bài ${at + 1}`))
  )
    return;
  d.value.posts.splice(at, 1);
  d.value.activePostIndex = Math.min(at, d.value.posts.length - 1);
}
async function clear(): Promise<void> {
  if (!(await sure('Chữ và ảnh của mọi bài đang soạn sẽ mất.', 'Xoá hết'))) return;
  d.value.posts = [createEmptyScriptPost()];
  d.value.activePostIndex = 0;
}
async function copyShared(): Promise<void> {
  const id = store.editingNick;
  if (
    store.hasOwn(id) &&
    !(await sure('Bài đang soạn cho nick này sẽ được thay bằng bài chung.', 'Chép từ bài chung'))
  )
    return;
  store.drafts[id] = cloneComposerDraft(store.shared);
}
async function dropOwn(): Promise<void> {
  if (await sure('Bài đang soạn cho nick này sẽ mất.', 'Bỏ bài riêng'))
    store.drafts[store.editingNick] = createDefaultComposerDraft();
}
const others = computed(() => store.nicks.filter((id) => id !== store.editingNick));
function sameTime(): void {
  for (const id of others.value) copyScheduleSettings(d.value, store.draftOf(id));
  toast.success(`Đã dùng giờ này cho ${others.value.length} nick khác.`);
}
const menu = computed<MoreItem[]>(() => {
  const many = d.value.posts.length > 1;
  const at = d.value.activePostIndex;
  return [
    { label: 'Bài mẫu', icon: FileText, run: () => emit('templates', true) },
    { label: 'Nhân đôi bài này', icon: Copy, run: double },
    ...(many
      ? [
          { label: 'Đưa lên trước', icon: ArrowLeft, disabled: !at, run: () => shift(-1) },
          {
            label: 'Đưa ra sau',
            icon: ArrowRight,
            disabled: at >= d.value.posts.length - 1,
            run: () => shift(1),
          },
          d.value.scriptRotationMode === 'random'
            ? {
                label: 'Chia bài lần lượt',
                icon: ListOrdered,
                run: () => (d.value.scriptRotationMode = 'round_robin'),
              }
            : {
                label: 'Chia bài ngẫu nhiên',
                icon: Shuffle,
                run: () => (d.value.scriptRotationMode = 'random'),
              },
          { label: `Xoá bài ${at + 1}`, icon: Trash2, run: () => void remove() },
        ]
      : []),
    ...(store.own
      ? [
          {
            label: 'Chép từ bài chung',
            icon: Copy,
            disabled: !draftHasContent(store.shared),
            run: () => void copyShared(),
          },
          {
            label: `Dùng giờ này cho ${others.value.length} nick khác`,
            icon: CalendarClock,
            disabled: !others.value.length,
            run: sameTime,
          },
          {
            label: 'Bỏ bài riêng của nick này',
            icon: Trash2,
            disabled: !store.hasOwn(store.editingNick),
            run: () => void dropOwn(),
          },
        ]
      : [
          {
            label: 'Mỗi nick một bài riêng',
            icon: UserRoundPen,
            run: () => (store.own = true),
          },
        ]),
    {
      label: 'Xoá hết, soạn lại',
      icon: RotateCcw,
      disabled: !draftHasContent(d.value),
      run: () => void clear(),
    },
  ];
});

function take(html: string, files: MediaAttachment[]): void {
  const p = post.value;
  p.html = p.html.trim() && html ? `${p.html}\n${html}` : html || p.html;
  p.attachments = [...p.attachments, ...files].slice(0, 10);
}
function loadTemplate(t: PostTemplateDoc, append = false): void {
  const parts = t.scriptPosts?.length
    ? t.scriptPosts.map((p) => cloneScriptPost(p, true))
    : [
        {
          ...createEmptyScriptPost(append ? t.title : ''),
          html: t.html,
          attachments: (t.attachments || []).map((a) => ({ ...a })),
          linkPreview: t.linkPreview !== false,
          silent: Boolean(t.silent),
          invertMedia: Boolean(t.invertMedia),
        },
      ];
  emit('templates', false);
  if (append) {
    d.value.posts.push(...parts);
    d.value.activePostIndex = d.value.posts.length - 1;
  } else if (t.scriptPosts?.length) {
    d.value.posts = parts;
    d.value.activePostIndex = 0;
    if (t.scriptRotationMode) d.value.scriptRotationMode = t.scriptRotationMode;
  } else d.value.posts.splice(d.value.activePostIndex, 1, parts[0]);
}
defineExpose({ loadTemplate });
</script>

<template>
  <BulkStep :n="2" title="Bài viết" :sub="turns">
    <template #end>
      <span v-if="!wide" class="-mr-2"><MoreMenu :items="menu" label="Tuỳ chọn bài viết" /></span>
      <div
        class="flex min-w-0 flex-wrap items-center gap-1.5"
        :class="wide ? 'justify-end' : 'w-full'"
      >
        <button
          v-for="(p, i) in d.posts"
          :key="p.id"
          type="button"
          class="chip min-w-0"
          :class="d.activePostIndex === i ? 'is-on' : ''"
          :aria-pressed="d.activePostIndex === i"
          @click="d.activePostIndex = i"
        >
          <span class="max-w-32 truncate">{{ p.label?.trim() || `Bài ${i + 1}` }}</span>
          <span
            v-if="d.posts.length > 1 && !postItemHasContent(p)"
            class="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ffc857]"
            title="Chưa có nội dung"
          />
        </button>
        <button
          type="button"
          class="chip"
          title="Nhiều bài thì mỗi nhóm hoặc mỗi giờ đăng một bài khác nhau"
          @click="add"
        >
          <Plus class="h-3.5 w-3.5" /> Thêm bài
        </button>
        <span v-if="wide" class="-mr-2"><MoreMenu :items="menu" label="Tuỳ chọn bài viết" /></span>
      </div>
    </template>

    <div v-if="store.own" class="space-y-2.5 rounded-xl bg-white/4 px-3 py-2.5">
      <label class="flex cursor-pointer items-center justify-between gap-3">
        <span class="font-semibold text-white">Mỗi nick một bài riêng</span>
        <SwitchToggle v-model="store.own" small label="Mỗi nick một bài riêng" />
      </label>
      <div class="no-scrollbar flex gap-1.5 overflow-x-auto">
        <button
          v-for="id in ownNicks"
          :key="id"
          type="button"
          class="chip"
          :class="id === store.editingNick ? 'is-on' : ''"
          :aria-pressed="id === store.editingNick"
          @click="store.editing = id"
        >
          <span
            class="h-2 w-2 rounded-full"
            :class="store.hasOwn(id) ? 'bg-[#4dcd7e]' : 'bg-white/30'"
          />
          <span class="max-w-36 truncate">{{ store.nickName(id) }}</span>
        </button>
      </div>
      <label class="flex cursor-pointer items-center justify-between gap-3 text-[13px]">
        Nick chưa có bài riêng thì đăng bài chung
        <SwitchToggle
          :model-value="store.fallback === 'shared'"
          small
          label="Nick chưa có bài riêng thì đăng bài chung"
          @update:model-value="store.fallback = $event ? 'shared' : 'skip'"
        />
      </label>
    </div>
    <input
      v-if="d.posts.length > 1"
      v-model="post.label"
      type="text"
      class="field !w-56 max-w-full !py-1.5"
      :placeholder="`Đặt tên cho bài ${d.activePostIndex + 1}`"
      :aria-label="`Tên bài ${d.activePostIndex + 1}`"
    />
    <div ref="box">
      <TelegramEditor
        ref="editor"
        :key="`${store.editingNick}-${post.id}`"
        v-model="post.html"
        v-model:attachments="post.attachments"
        v-model:link-preview="post.linkPreview"
        v-model:silent="post.silent"
        v-model:invert-media="post.invertMedia"
        bar
        tall
        no-tokens
        :is-premium="Boolean(nick?.isPremium)"
        placeholder="Viết bài đăng, dán hoặc kéo ảnh vào đây"
      >
        <PostTools
          :kho="store.own ? [store.editingNick] : store.nicks"
          :box="box"
          tokens
          @insert="editor?.insertToken($event)"
          @take="take"
          @template="loadTemplate($event)"
        />
      </TelegramEditor>
    </div>
  </BulkStep>
</template>
