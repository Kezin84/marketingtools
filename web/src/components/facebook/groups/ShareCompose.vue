<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  ExternalLink,
  FilePlus2,
  Files,
  ListOrdered,
  Send,
  Shuffle,
  Timer,
  UserCheck,
  X,
} from 'lucide-vue-next';
import AccountAvatar from '@/components/facebook/AccountAvatar.vue';
import FacebookEmojiButton from '@/components/facebook/FacebookEmojiButton.vue';
import ChatStage from '@/components/page/ChatStage.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import PageHead from '@/components/page/PageHead.vue';
import { MAX_GAP_MIN, useGroupShareStore } from '@/stores/groupShare';
import { useGroupShareDraftStore } from '@/stores/groupShareDraft';
import { useLayoutStore } from '@/stores/layout';
import { insertAtCursor } from '@/utils/insertText';
import { SHARE_MODES } from '@/utils/sharePlan';
import { expandSpin } from '@/utils/spintax';

/** Soạn một lượt share: bài nào, lời dẫn gì, xếp thứ tự ra sao. */
const emit = defineEmits<{ back: []; posts: []; accs: [] }>();
const store = useGroupShareStore();
const draft = useGroupShareDraftStore();
const layout = useLayoutStore();
const textRef = ref<HTMLTextAreaElement | null>(null);

const items = computed(() => draft.plan.items);
const caption = computed(() => expandSpin(draft.caption.trim(), { pick: () => 0 }));
const first = computed(() => items.value[0]);
/** Tên acc hiện trong bài xem trước */
const sender = computed(() =>
  draft.optionOf(first.value?.identity || draft.accs[0]?.label || store.posts[0]?.owner || '')
);
const groupName = (id: string): string => store.groups.find((g) => g.id === id)?.name || '';
const firstGroup = computed(() => (first.value ? groupName(first.value.groupId) : 'Tên nhóm'));
const postText = (id: string): string =>
  store.posts.find((p) => p.id === id)?.message || 'Bài không có chữ';
const modeName = computed(() => SHARE_MODES.find((m) => m.id === draft.mode)!.name);
const sub = computed(
  () => `${store.posts.length || 'Chưa có'} bài, ${draft.pickedGroups.length || 'chưa có'} nhóm`
);
const gapText = computed(() =>
  store.gap.min === store.gap.max
    ? `Nghỉ ${store.gap.min} phút`
    : `Nghỉ ${store.gap.min} tới ${store.gap.max} phút`
);
const PREVIEW = 6;
const showAll = ref(false);
const addEmoji = (emoji: string): void =>
  insertAtCursor(textRef.value, draft.caption, emoji, (v) => (draft.caption = v));
</script>

<template>
  <PageHead back title="Share vào nhóm" :sub="sub" @back="emit('back')">
    <button type="button" class="chip" @click="emit('posts')">
      <FilePlus2 class="h-3.5 w-3.5" /> Chọn bài
    </button>
  </PageHead>

  <ChatStage :note="store.posts.length ? 'Bài trong nhóm sẽ giống như thế này' : ''">
    <button
      v-if="!store.posts.length"
      type="button"
      class="m-auto flex w-full max-w-sm cursor-pointer flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-white/20 bg-[#17212b]/70 px-6 py-12 text-center text-sm text-slate-300 transition hover:border-(--chat-tick) hover:text-white"
      @click="emit('posts')"
    >
      <Files class="h-10 w-10 text-(--chat-tick)" />
      <span class="font-semibold">Bấm để chọn bài cần share</span>
      <span class="text-[13px] text-slate-400"
        >SUPER SONAI chép sẵn nội dung và mở từng nhóm, mình dán vào rồi bấm Đăng.</span
      >
    </button>
    <article
      v-for="p in store.posts"
      :key="p.id"
      class="mx-auto w-full max-w-[500px] rounded-xl bg-white p-3.5 text-[#1c1e21] shadow-lg"
    >
      <header class="flex items-center gap-2.5">
        <AccountAvatar :option="sender" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-bold">{{ sender.name || 'Acc của mình' }}</p>
          <p class="truncate text-xs text-[#65676b]">{{ firstGroup }}</p>
        </div>
        <button
          type="button"
          class="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#65676b] hover:bg-black/8"
          :aria-label="`Bỏ bài ${p.message.slice(0, 40)}`"
          title="Bỏ bài này"
          @click="store.toggle(p)"
        >
          <X class="h-4 w-4" />
        </button>
      </header>
      <p v-if="caption" class="mt-2.5 text-[15px] leading-snug break-words whitespace-pre-wrap">
        {{ caption }}
      </p>
      <div class="mt-2.5 overflow-hidden rounded-lg border border-black/15">
        <img
          v-if="p.picture"
          :src="p.picture"
          alt=""
          referrerpolicy="no-referrer"
          class="max-h-56 w-full object-cover"
        />
        <div class="p-3">
          <p class="truncate text-xs font-semibold text-[#65676b]">{{ p.owner }}</p>
          <p class="mt-0.5 line-clamp-3 text-sm break-words">
            {{ p.message || 'Bài không có chữ' }}
          </p>
          <a
            :href="p.permalink"
            target="_blank"
            rel="noopener noreferrer"
            class="mt-1 inline-flex items-center gap-1 text-[13px] font-semibold text-[#0866ff] hover:underline"
            >Xem bài gốc<ExternalLink class="h-3 w-3"
          /></a>
        </div>
      </div>
    </article>

    <section
      v-if="items.length"
      class="pcard mx-auto w-full max-w-[500px] text-sm"
      aria-label="Thứ tự đăng"
    >
      <div class="flex min-h-9 items-center justify-between gap-2">
        <p>
          <b class="text-white">{{ items.length }} lượt đăng</b
          >{{ draft.duration ? `, ${draft.duration}` : '' }}
        </p>
        <button v-if="draft.mode === 'random'" type="button" class="chip" @click="draft.shuffle">
          <Shuffle class="h-3.5 w-3.5" /> Trộn lại
        </button>
      </div>
      <ol class="mt-1.5 space-y-1">
        <li
          v-for="(i, n) in showAll ? items : items.slice(0, PREVIEW)"
          :key="n"
          class="flex items-center gap-3 py-1"
        >
          <span class="w-5 shrink-0 text-right text-[13px] text-[#93a3b4] tabular-nums">{{
            n + 1
          }}</span>
          <AccountAvatar :option="draft.optionOf(i.identity)" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-slate-100">{{ groupName(i.groupId) }}</span>
            <span class="block truncate text-[13px] text-[#93a3b4]"
              >{{ draft.optionOf(i.identity).name
              }}{{ store.posts.length > 1 ? `, bài: ${postText(i.postId)}` : '' }}</span
            >
          </span>
        </li>
      </ol>
      <button
        v-if="items.length > PREVIEW"
        type="button"
        class="chip mt-2"
        @click="showAll = !showAll"
      >
        {{ showAll ? 'Thu gọn' : `Xem cả ${items.length} lượt` }}
      </button>
      <p v-if="draft.plan.skipped.length" class="mt-2 text-[13px] text-[#ffc857]">
        Bỏ qua {{ draft.plan.skipped.length }} nhóm vì không có acc phù hợp:
        {{ draft.plan.skipped.map(groupName).join(', ') }}
      </p>
    </section>
  </ChatStage>

  <footer class="shrink-0 space-y-2.5 border-t border-black/30 bg-[#17212b] px-3 py-3 lg:px-4">
    <div class="flex items-end rounded-[22px] bg-[#0e1621] py-1 pr-1 pl-4">
      <textarea
        ref="textRef"
        v-model="draft.caption"
        data-spin="many"
        rows="1"
        placeholder="Lời dẫn chung, không bắt buộc"
        aria-label="Lời dẫn chung"
        class="field-sizing-content max-h-[28dvh] min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-sm lg:leading-6"
      />
      <FacebookEmojiButton @pick="addEmoji" />
    </div>
    <div class="flex items-center gap-1.5 max-lg:flex-wrap">
      <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto max-lg:w-full">
        <button
          v-if="!layout.isDesktop || layout.accountRailHidden"
          type="button"
          class="chip"
          @click="emit('accs')"
        >
          <UserCheck class="h-3.5 w-3.5" />
          {{ draft.accs.length ? `${draft.accs.length} acc` : 'Chọn acc' }}
        </button>
        <ChipPop v-slot="{ close }" :label="modeName" :icon="ListOrdered" title="Xếp thứ tự đăng">
          <p class="mb-1.5 font-semibold text-white">Xếp thứ tự đăng</p>
          <button
            v-for="m in SHARE_MODES"
            :key="m.id"
            type="button"
            class="-mx-1.5 block w-[calc(100%+0.75rem)] cursor-pointer rounded-xl px-3 py-2 text-left"
            :class="draft.mode === m.id ? 'bg-(--chat-own)' : 'hover:bg-white/8'"
            :aria-pressed="draft.mode === m.id"
            @click="((draft.mode = m.id), close())"
          >
            <span class="block font-semibold text-white">{{ m.name }}</span>
            <span class="block text-[13px] text-slate-300">{{ m.hint }}</span>
          </button>
        </ChipPop>
        <ChipPop :label="gapText" :icon="Timer" title="Nghỉ bao lâu giữa hai lượt">
          <p class="font-semibold text-white">Nghỉ giữa hai lượt đăng</p>
          <p class="mt-0.5 mb-2.5 text-[13px] text-[#93a3b4]">
            Mỗi lượt lấy ngẫu nhiên một số trong khoảng này.
          </p>
          <div class="flex items-center gap-2">
            <input
              v-model.number="store.gap.min"
              type="number"
              min="0"
              :max="MAX_GAP_MIN"
              step="any"
              aria-label="Nghỉ ít nhất, phút"
              class="field !w-20 text-center"
            />
            tới
            <input
              v-model.number="store.gap.max"
              type="number"
              min="0"
              :max="MAX_GAP_MIN"
              step="any"
              aria-label="Nghỉ nhiều nhất, phút"
              class="field !w-20 text-center"
            />
            phút
          </div>
        </ChipPop>
      </div>
      <button
        type="button"
        class="pbtn is-main max-lg:mt-1 max-lg:w-full lg:ml-auto"
        :disabled="Boolean(draft.blocker)"
        @click="draft.begin"
      >
        <Send class="h-4 w-4" />
        {{ items.length ? `Bắt đầu ${items.length} lượt` : 'Bắt đầu share' }}
      </button>
    </div>
    <p
      class="!mt-1.5 text-xs"
      :class="
        draft.note || (draft.blocker && draft.pickedGroups.length && store.posts.length)
          ? 'text-[#ffc857]'
          : 'text-[#93a3b4]'
      "
    >
      {{
        draft.blocker ||
        draft.note ||
        (items.length > 1
          ? 'Đăng y hệt nhau ở nhiều nhóm dễ bị Facebook chặn, nên viết lời dẫn riêng cho từng nhóm.'
          : 'Bấm bắt đầu rồi làm theo từng bước.')
      }}
    </p>
  </footer>
</template>
