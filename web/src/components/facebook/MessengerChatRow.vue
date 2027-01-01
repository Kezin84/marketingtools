<script setup lang="ts">
import { computed, onBeforeUnmount } from 'vue';
import { Ban, BellOff, CheckCheck, Pin, Users } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import ActiveBadge from '@/components/common/ActiveBadge.vue';
import ReadTicks from '@/components/common/ReadTicks.vue';
import SeenFaces from '@/components/common/SeenFaces.vue';
import CustomerChips from '@/components/crm/CustomerChips.vue';
import { useChatPlatform, type ChatPlatformId } from '@/utils/chatPlatform';
import { crmConvId } from '@/utils/crmTarget';
import { messengerPreview } from '@/utils/messengerApi';
import type { PersonalChatRow } from '@/utils/personalChat';
import { timeAgo } from '@/utils/clock';
import { useHoverIntent } from '@/utils/hoverIntent';
import { plainName } from '@/utils/plainName';
import { formatDateTimeVN } from '@/utils/time';
import { typingText, type Typer } from '@/utils/typing';
import { seenOf } from '@/utils/viewers';

const props = withDefaults(
  defineProps<{
    row: PersonalChatRow;
    platform?: ChatPlatformId;
    hideNick?: boolean;
    online?: boolean;
    typers?: Typer[];
  }>(),
  { platform: 'messenger' }
);

const emit = defineEmits<{ menu: [row: PersonalChatRow, x: number, y: number] }>();

const LONG_PRESS_MS = 420;

const platform = useChatPlatform(props.platform);
const messenger = platform.store;
/** Sắp bấm vào thì tải sẵn tin */
const hover = useHoverIntent<PersonalChatRow>((row) => void messenger.warm(row));
const hasMenu = props.platform === 'zalo';
const convId = computed(() => crmConvId(props.platform, props.row.account, props.row.id));
const nick = computed(() => plainName(props.row.accountName));
/** Tin cuối là của mình thì mới có dấu đã gửi, đã xem */
const sent = computed(() => seenOf(props.row, platform.mediaUrl));

let pressTimer: number | null = null;
let pressAt = { x: 0, y: 0 };
let longPressed = false;

function onContextMenu(e: MouseEvent): void {
  if (!hasMenu) return;
  e.preventDefault();
  cancelPress();
  emit('menu', props.row, e.clientX, e.clientY);
}
function cancelPress(): void {
  if (pressTimer) window.clearTimeout(pressTimer);
  pressTimer = null;
}
/** Nhấn giữ trên điện thoại thay cho chuột phải */
function onTouchStart(e: TouchEvent): void {
  cancelPress();
  longPressed = false;
  const t = e.touches[0];
  if (!hasMenu || !t) return;
  pressAt = { x: t.clientX, y: t.clientY };
  pressTimer = window.setTimeout(() => {
    pressTimer = null;
    longPressed = true;
    navigator.vibrate?.(15);
    emit('menu', props.row, pressAt.x, pressAt.y);
  }, LONG_PRESS_MS);
}
function onTouchMove(e: TouchEvent): void {
  const t = e.touches[0];
  if (t && Math.hypot(t.clientX - pressAt.x, t.clientY - pressAt.y) > 10) cancelPress();
}
/** Nhả tay sau khi nhấn giữ: chặn cú bấm đi kèm, không thì bảng vừa mở đã đóng */
function onTouchEnd(e: TouchEvent): void {
  cancelPress();
  if (longPressed && e.cancelable) e.preventDefault();
  longPressed = false;
}
onBeforeUnmount(cancelPress);
</script>

<template>
  <div
    :data-chat="props.platform"
    class="side-row group relative flex items-center"
    :class="[
      messenger.activeKey === `${row.account}|${row.id}` ? 'is-on' : '',
      hasMenu ? 'select-none [-webkit-touch-callout:none]' : '',
    ]"
    @contextmenu="onContextMenu"
    @pointerenter="hover.enter($event, row)"
    @pointerleave="hover.leave"
    @touchstart.passive="onTouchStart"
    @touchmove.passive="onTouchMove"
    @touchend="onTouchEnd"
    @touchcancel="cancelPress"
  >
    <button
      type="button"
      class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-2.5 py-[9px] text-left"
      @click="messenger.select({ account: row.account, chat: row.id })"
    >
      <span class="relative shrink-0">
        <FacebookAvatar
          :src="platform.mediaUrl(row.account, row.avatar)"
          :faces="platform.faces(row)"
          :name="row.name"
          size="lg"
        />
        <ActiveBadge :online="online" :at="messenger.lastActive(row)" />
      </span>
      <span class="min-w-0 flex-1">
        <span class="flex items-center justify-between gap-1.5">
          <span class="flex min-w-0 items-center gap-1">
            <Users v-if="!row.dm" class="h-3.5 w-3.5 shrink-0 text-(--dim)" aria-label="Nhóm" />
            <span class="truncate text-[14.5px] font-semibold">{{ row.name }}</span>
            <BellOff
              v-if="row.muted"
              class="h-3 w-3 shrink-0 text-(--dim)"
              :aria-label="`Đang tắt thông báo trên ${platform.service}`"
            />
            <Pin v-if="row.pinned" class="h-3 w-3 shrink-0 text-(--hi)" aria-label="Đã ghim" />
            <Ban v-if="row.blocked" class="h-3 w-3 shrink-0 text-rose-400" aria-label="Đã chặn" />
          </span>
          <span
            class="flex shrink-0 items-center gap-1 text-xs text-(--dim)"
            :class="row.unread ? 'transition lg:group-has-[:focus-visible]:opacity-0 lg:group-hover:opacity-0' : ''"
          >
            <ReadTicks v-if="sent" :seen="sent.seen" />
            <span :title="formatDateTimeVN(row.last.ts)">{{ timeAgo(row.last.ts) }}</span>
          </span>
        </span>
        <span class="mt-0.5 flex min-h-[22px] items-center justify-between gap-2">
          <span v-if="typers?.length" class="min-w-0 truncate text-[13.5px] text-emerald-400">{{
            typingText(typers, row.dm)
          }}</span>
          <span
            v-else
            class="min-w-0 flex-1 truncate text-[13.5px]"
            :class="row.unread ? 'text-[#dbe4ec]' : 'text-(--dim)'"
          >
            <span v-if="row.last.mine" class="text-(--hi)">Bạn: </span
            ><span v-else-if="!row.dm && row.last.senderName">{{ row.last.senderName }}: </span
            >{{ messengerPreview(row.last) }}
          </span>
          <!-- Đang xem một nick thì khỏi cần dòng tên nick, bước của khách lên đây -->
          <CustomerChips v-if="hideNick" :conv-id="convId" />
          <SeenFaces v-if="sent?.viewers.length" :viewers="sent.viewers" :count="sent.count" />
          <span
            v-if="row.unread"
            class="count"
            :class="row.muted ? 'is-mute' : ''"
            title="Số tin chưa đọc"
          >
            {{ row.unread > 99 ? '99+' : row.unread }}
          </span>
        </span>
        <span v-if="!hideNick" class="mt-0.5 flex items-center gap-1.5 text-xs text-(--dim)">
          <FacebookAvatar :src="platform.nickAvatar(row.account)" :name="nick" size="tiny" />
          <span class="truncate" :title="`Nick: ${nick}`">{{ nick }}</span>
          <CustomerChips :conv-id="convId" />
        </span>
      </span>
    </button>
    <button
      v-if="row.unread"
      type="button"
      class="mr-1 flex h-9 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--hi) transition hover:brightness-125 lg:absolute lg:top-2 lg:right-2 lg:mr-0 lg:h-6 lg:w-7 lg:bg-(--row-bg) lg:opacity-0 lg:group-has-[:focus-visible]:opacity-100 lg:group-hover:opacity-100"
      title="Đánh dấu đã xem, người nhắn không biết"
      :aria-label="`Đánh dấu đã xem ${row.name}`"
      @click="messenger.clearUnread(row)"
    >
      <CheckCheck class="h-4 w-4" />
    </button>
  </div>
</template>
