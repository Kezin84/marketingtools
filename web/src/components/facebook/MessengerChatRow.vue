<script setup lang="ts">
import { computed, onBeforeUnmount } from 'vue';
import { Ban, BellOff, CheckCheck, Pin, Users } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import ActiveBadge from '@/components/common/ActiveBadge.vue';
import ReadTicks from '@/components/common/ReadTicks.vue';
import CustomerChips from '@/components/crm/CustomerChips.vue';
import { useChatPlatform, type ChatPlatformId } from '@/utils/chatPlatform';
import { crmConvId } from '@/utils/crmTarget';
import { messengerPreview } from '@/utils/messengerApi';
import type { PersonalChatRow } from '@/utils/personalChat';
import { timeAgo } from '@/utils/clock';
import { useHoverIntent } from '@/utils/hoverIntent';
import { plainName } from '@/utils/plainName';
import { formatDateTimeVN } from '@/utils/time';

const props = withDefaults(
  defineProps<{
    row: PersonalChatRow;
    platform?: ChatPlatformId;
    hideNick?: boolean;
    online?: boolean;
    typing?: boolean;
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
const nick = computed(() => plainName(props.row.accountName));
/** Tin cuối là của mình trong chat riêng thì mới có dấu đã gửi, đã xem */
const sent = computed(() => props.row.dm && props.row.last.mine && props.row.last.kind !== 'notice');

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
    class="group relative flex items-center border-b border-slate-800/60 transition"
    :class="[
      messenger.activeKey === `${row.account}|${row.id}` ? 'bg-sky-500/12' : 'hover:bg-slate-800/40',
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
      class="flex min-w-0 flex-1 cursor-pointer items-start gap-3 px-3.5 py-3 text-left"
      @click="messenger.select({ account: row.account, chat: row.id })"
    >
      <span class="relative shrink-0">
        <FacebookAvatar
          :src="platform.mediaUrl(row.account, row.avatar)"
          :faces="platform.faces(row)"
          :name="row.name"
        />
        <ActiveBadge :online="online" :at="messenger.lastActive(row)" />
      </span>
      <span class="min-w-0 flex-1">
        <span class="flex items-center justify-between gap-1.5">
          <span class="flex min-w-0 items-center gap-1">
            <Users v-if="!row.dm" class="h-3 w-3 shrink-0 text-slate-400" aria-label="Nhóm" />
            <span class="truncate text-[13px] font-semibold text-white">{{ row.name }}</span>
            <BellOff
              v-if="row.muted"
              class="h-3 w-3 shrink-0 text-slate-400"
              :aria-label="`Đang tắt thông báo trên ${platform.service}`"
            />
            <Pin v-if="row.pinned" class="h-3 w-3 shrink-0 text-sky-400" aria-label="Đã ghim" />
            <Ban v-if="row.blocked" class="h-3 w-3 shrink-0 text-rose-400" aria-label="Đã chặn" />
          </span>
          <span
            class="flex shrink-0 items-center gap-1 text-[10px] text-slate-400"
            :class="row.unread ? 'transition lg:group-has-[:focus-visible]:opacity-0 lg:group-hover:opacity-0' : ''"
          >
            <ReadTicks v-if="sent" :seen="row.otherReadTs >= row.last.ts" />
            <span :title="formatDateTimeVN(row.last.ts)">{{ timeAgo(row.last.ts) }}</span>
          </span>
        </span>
        <span class="mt-1 flex items-center justify-between gap-2">
          <span v-if="typing" class="min-w-0 truncate text-xs text-emerald-400">Đang nhập...</span>
          <span
            v-else
            class="min-w-0 truncate text-xs"
            :class="row.unread ? 'font-semibold text-slate-100' : 'text-slate-400'"
          >
            <span v-if="row.last.mine" class="text-sky-400">Bạn: </span
            ><span v-else-if="!row.dm && row.last.senderName">{{ row.last.senderName }}: </span
            >{{ messengerPreview(row.last) }}
          </span>
          <span
            v-if="row.unread"
            class="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10px] font-bold text-white"
            :class="row.muted ? 'bg-slate-600' : 'bg-red-500'"
            title="Số tin chưa đọc"
          >
            {{ row.unread > 99 ? '99+' : row.unread }}
          </span>
        </span>
        <span class="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-400 empty:hidden">
          <template v-if="!hideNick">
            <FacebookAvatar :src="platform.nickAvatar(row.account)" :name="nick" size="tiny" />
            <span class="truncate" :title="`Nick: ${nick}`">{{ nick }}</span>
          </template>
          <CustomerChips :conv-id="crmConvId(props.platform, row.account, row.id)" />
        </span>
      </span>
    </button>
    <button
      v-if="row.unread"
      type="button"
      class="mr-1 flex h-9 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-emerald-300 transition hover:bg-slate-700 lg:absolute lg:top-2 lg:right-1.5 lg:mr-0 lg:h-6 lg:w-7 lg:bg-slate-800 lg:opacity-0 lg:group-has-[:focus-visible]:opacity-100 lg:group-hover:opacity-100"
      title="Đánh dấu đã xem, người nhắn không biết"
      :aria-label="`Đánh dấu đã xem ${row.name}`"
      @click="messenger.clearUnread(row)"
    >
      <CheckCheck class="h-4 w-4" />
    </button>
  </div>
</template>
