<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Check,
  CheckCheck,
  CornerUpRight,
  ExternalLink,
  MessageCircleReply,
  Reply,
  Send,
  Trash2,
  UserRound,
  UserX,
  Users,
} from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import HitComposer from '@/components/monitor/HitComposer.vue';
import MarkedText from '@/components/monitor/MarkedText.vue';
import { useAccountsStore } from '@/stores/accounts';
import type { KeywordHitDoc } from '@/types';
import { mediaName, type HitState } from '@/utils/hitText';
import type { MoreItem } from '@/utils/moreMenu';
import { formatRelativeTime } from '@/utils/time';

/** Một tin bắt được: đọc trọn câu và trả lời ngay trong thẻ */
const props = defineProps<{
  hit: KeywordHitDoc;
  state: HitState;
  /** Ô soạn đang mở trong thẻ này */
  writing: '' | 'dm' | 'group';
  choosing: boolean;
  chosen: boolean;
}>();
const emit = defineEmits<{
  seen: [];
  flip: [];
  write: [mode: '' | 'dm' | 'group'];
  chat: [conv: string];
  group: [];
  profile: [];
  ignore: [];
  remove: [];
}>();

const accounts = useAccountsStore();
const nick = computed(() => accounts.getAccountById(props.hit.accountId));
const canDm = computed(() => Boolean(props.hit.senderId || props.hit.senderUsername));
const long = computed(() => props.hit.text.length > 480 || props.hit.text.split('\n').length > 8);
const full = ref(false);

const link = computed(() => {
  const { chatUsername, chatId, telegramMsgId } = props.hit;
  if (chatUsername) return `https://t.me/${chatUsername.replace(/^@/, '')}/${telegramMsgId}`;
  return /^-100\d+$/.test(chatId) ? `https://t.me/c/${chatId.slice(4)}/${telegramMsgId}` : '';
});
const menu = computed<MoreItem[]>(() => [
  { label: 'Tới tin trong nhóm', icon: CornerUpRight, run: () => emit('group') },
  ...(props.state.kind === 'back'
    ? [{ label: 'Nhắn riêng tại đây', icon: Send, run: () => emit('write', 'dm') }]
    : []),
  ...(canDm.value
    ? [{ label: 'Xem hồ sơ người nhắn', icon: UserRound, run: () => emit('profile') }]
    : []),
  ...(link.value
    ? [
        {
          label: 'Mở trong ứng dụng Telegram',
          icon: ExternalLink,
          run: () => void window.open(link.value, '_blank', 'noopener'),
        },
      ]
    : []),
  ...(props.hit.senderId
    ? [{ label: 'Bỏ qua người này', icon: UserX, run: () => emit('ignore') }]
    : []),
  { label: 'Xoá tin này khỏi danh sách', icon: Trash2, run: () => emit('remove') },
]);

function click(): void {
  if (props.choosing) emit('flip');
  else emit('seen');
}
function toggle(mode: 'dm' | 'group'): void {
  emit('write', props.writing === mode ? '' : mode);
}
</script>

<template>
  <article
    class="shrink-0 rounded-2xl bg-[#17212b] px-3.5 py-3 lg:px-4 lg:py-3.5"
    :class="[
      choosing ? 'cursor-pointer select-none' : '',
      choosing && chosen ? 'ring-2 ring-(--chat-main)' : '',
    ]"
    :data-hit="hit.id"
    @click="click"
  >
    <header class="flex items-center gap-3" style="--av: 40px">
      <TelegramAvatar
        :account-id="hit.accountId"
        :entity-id="hit.senderId || hit.chatId"
        :has-photo="hit.senderHasPhoto !== false"
        :name="hit.senderName"
        fallback-color="#4a5d70"
        size="rail"
      />
      <div class="min-w-0 flex-1">
        <h2 class="flex items-center gap-2 text-[15px] leading-5 font-bold text-white">
          <span class="truncate">{{ hit.senderName }}</span>
          <span
            v-if="!hit.read"
            class="h-2.5 w-2.5 shrink-0 rounded-full bg-[#dc2f2f]"
            role="img"
            aria-label="Chưa xem"
            title="Chưa xem, bấm vào thẻ là thành đã xem"
          />
        </h2>
        <p class="mt-0.5 flex min-w-0 items-center gap-3 text-[13px] text-[#93a3b4]">
          <span class="flex min-w-0 items-center gap-1.5" :title="hit.chatTitle">
            <Users class="h-3.5 w-3.5 shrink-0" /><span class="truncate">{{ hit.chatTitle }}</span>
          </span>
          <span
            class="flex max-w-[45%] shrink-0 items-center gap-1.5 max-lg:hidden"
            style="--av: 18px"
            :title="`Thấy bằng nick ${hit.accountNick}`"
          >
            <TelegramAvatar
              :account-id="hit.accountId"
              entity-id="me"
              :has-photo="nick?.hasPhoto"
              :name="nick?.nick || hit.accountNick"
              :fallback-color="nick?.color || hit.accountColor"
              size="rail"
            />
            <span class="truncate">{{ nick?.nick || hit.accountNick }}</span>
          </span>
        </p>
      </div>
      <span
        v-if="choosing"
        class="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full"
        :class="chosen ? 'bg-(--chat-main) text-white' : 'ring-2 ring-[#42525f]'"
      >
        <Check v-if="chosen" class="h-3.5 w-3.5" stroke-width="3" />
      </span>
      <time v-else class="shrink-0 self-start pt-0.5 text-[12.5px] text-[#93a3b4]">{{
        formatRelativeTime(hit.createdAt)
      }}</time>
    </header>

    <p v-if="hit.mediaKind" class="mt-2.5 text-[13px] text-[#93a3b4]">
      Có kèm {{ mediaName(hit.mediaKind).toLowerCase() }}
    </p>
    <div
      class="text-[15px] leading-[22px] break-words whitespace-pre-wrap text-[#f2f6fa]"
      :class="[hit.mediaKind ? 'mt-1' : 'mt-2.5', long && !full ? 'line-clamp-6' : '']"
    >
      <MarkedText :text="hit.text" :words="hit.matchedKeywords" />
    </div>
    <button
      v-if="long"
      type="button"
      class="mt-1 cursor-pointer text-[13px] font-semibold text-(--chat-tick) hover:underline"
      @click="full = !full"
    >
      {{ full ? 'Thu gọn' : 'Đọc hết' }}
    </button>

    <component
      :is="state.conv ? 'button' : 'p'"
      v-if="state.kind !== 'new'"
      :type="state.conv ? 'button' : undefined"
      class="mt-2.5 flex w-full min-w-0 items-center gap-2 text-left text-[13.5px]"
      :class="[
        state.kind === 'back' ? 'text-[#ffc857]' : 'text-(--chat-tick)',
        state.conv ? 'cursor-pointer hover:underline' : '',
      ]"
      :title="state.conv ? 'Mở cuộc trò chuyện' : undefined"
      @click="state.conv && !choosing && emit('chat', state.conv)"
    >
      <component
        :is="state.kind === 'back' ? MessageCircleReply : CheckCheck"
        class="h-4 w-4 shrink-0"
      />
      <span class="truncate">{{ state.label }}{{ state.text ? `: ${state.text}` : '' }}</span>
    </component>

    <div v-if="!choosing" class="@container mt-3">
      <div class="flex items-center gap-2">
        <button
          v-if="state.kind === 'back'"
          type="button"
          class="pbtn is-main @max-[400px]:flex-1"
          @click="emit('chat', state.conv)"
        >
          <Send class="h-4 w-4" /> Mở tin nhắn
        </button>
        <button
          v-else-if="canDm"
          type="button"
          class="pbtn @max-[400px]:flex-1"
          :class="state.kind === 'new' ? 'is-main' : ''"
          :aria-expanded="writing === 'dm'"
          @click="toggle('dm')"
        >
          <Send class="h-4 w-4" /> Nhắn riêng
        </button>
        <button
          type="button"
          class="pbtn @max-[400px]:flex-1"
          :class="!canDm && state.kind === 'new' ? 'is-main' : ''"
          :aria-expanded="writing === 'group'"
          aria-label="Trả lời trong nhóm"
          @click="toggle('group')"
        >
          <Reply class="h-4 w-4" />
          <span>Trả lời<span class="@max-[400px]:hidden"> trong nhóm</span></span>
        </button>
        <button type="button" class="pbtn ml-auto @max-[570px]:hidden" @click="emit('group')">
          <CornerUpRight class="h-4 w-4" /> Tới tin trong nhóm
        </button>
        <span class="@max-[570px]:ml-auto">
          <MoreMenu :items="menu" :label="`Thêm cho tin của ${hit.senderName}`" />
        </span>
      </div>
    </div>
    <HitComposer
      v-if="writing && !choosing"
      :key="writing"
      class="mt-3"
      :hit="hit"
      :mode="writing"
      @close="emit('write', '')"
    />
  </article>
</template>
