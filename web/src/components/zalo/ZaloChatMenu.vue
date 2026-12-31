<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  Ban,
  Bell,
  BellOff,
  CheckCheck,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Mail,
  MessageCircle,
  PenLine,
  Pin,
  PinOff,
  Trash2,
} from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import { useChatNamesStore } from '@/stores/chatNames';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { useZaloChatStore } from '@/stores/zaloChat';
import { crmConvId } from '@/utils/crmTarget';
import { clampToScreen } from '@/utils/menuPosition';
import type { PersonalChatRow } from '@/utils/personalChat';
import { vSheetDrag } from '@/utils/sheetDrag';
import type { ZaloFlagPatch } from '@/utils/zaloApi';

/** Bảng chuột phải của một cuộc trò chuyện Zalo, trên điện thoại là nhấn giữ. */
const MUTE_OPTIONS = [
  { id: '1h', label: '1 giờ' },
  { id: '4h', label: '4 giờ' },
  { id: '8am', label: 'Đến 8 giờ sáng' },
  { id: 'forever', label: 'Đến khi bật lại' },
] as const;

const chat = useZaloChatStore();
const confirm = useConfirmStore();
const names = useChatNamesStore();
const toast = useToastStore();

const row = ref<PersonalChatRow | null>(null);
const sheet = ref(false);
const pos = ref({ x: 0, y: 0 });
const muteOpen = ref(false);
const panel = ref<HTMLElement | null>(null);

async function fit(): Promise<void> {
  await nextTick();
  if (panel.value && !sheet.value) pos.value = clampToScreen(panel.value, pos.value.x, pos.value.y);
}
function open(target: PersonalChatRow, x: number, y: number): void {
  sheet.value = !window.matchMedia('(min-width: 1024px)').matches;
  muteOpen.value = false;
  pos.value = { x, y };
  row.value = target;
  void fit();
}
function close(): void {
  row.value = null;
}
defineExpose({ open });

/** Đóng bảng rồi trả về cuộc trò chuyện đang chọn */
function take(): PersonalChatRow {
  const r = row.value!;
  close();
  return r;
}

function flag(patch: ZaloFlagPatch, done: string): void {
  void chat.flag(take(), patch, done);
}
function openChat(): void {
  const r = take();
  chat.select({ account: r.account, chat: r.id });
}
async function markRead(): Promise<void> {
  if (await chat.clearUnread(take())) toast.success('Đã đánh dấu đã đọc');
}
function rename(): void {
  const r = take();
  names.asking = {
    convId: crmConvId('zalo', r.account, r.id),
    accountId: r.account,
    accountNick: r.accountName,
    chatId: r.id,
    chatTitle: r.realName,
    chatType: r.dm ? 'private' : 'group',
  };
}
async function copyName(): Promise<void> {
  try {
    await navigator.clipboard.writeText(take().name);
    toast.success('Đã sao chép tên');
  } catch {
    toast.error('Không sao chép được');
  }
}

async function toggleHidden(): Promise<void> {
  const r = take();
  if (!r.hidden) {
    const ok = await confirm.ask({
      title: `Ẩn trò chuyện với ${r.name}?`,
      message:
        'Trong app Zalo cũng ẩn, muốn xem phải nhập mã PIN. Trên SUPER SONAI thì xem ở tab Ẩn, cũng nhập đúng mã PIN đó. Có tin mới sẽ không báo.',
      confirmText: 'Ẩn trò chuyện',
    });
    if (!ok) return;
  }
  await chat.flag(r, { hidden: !r.hidden }, r.hidden ? 'Đã bỏ ẩn' : 'Đã ẩn trò chuyện');
}

async function toggleBlock(): Promise<void> {
  const r = take();
  if (!r.blocked) {
    const ok = await confirm.ask({
      title: `Chặn ${r.name}?`,
      message: `Người này không nhắn được cho nick ${r.accountName} nữa. Bỏ chặn lại được trong bảng này.`,
      confirmText: 'Chặn',
      variant: 'danger',
    });
    if (!ok) return;
  }
  await chat.flag(r, { blocked: !r.blocked }, r.blocked ? 'Đã bỏ chặn' : 'Đã chặn');
}

async function removeChat(): Promise<void> {
  const r = take();
  const ok = await confirm.ask({
    title: `Xóa cuộc trò chuyện với ${r.name}?`,
    message: `Mất hết tin ở phía bạn, trên SUPER SONAI và cả trong app Zalo của nick ${r.accountName}. Không lấy lại được.`,
    detail: 'Người kia vẫn còn tin của họ.',
    confirmText: 'Xóa cuộc trò chuyện',
    variant: 'danger',
  });
  if (ok) await chat.removeChat(r);
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !row.value) return;
  // Esc chỉ đóng bảng này, không bỏ luôn tin đang trả lời trong khung chat
  e.stopImmediatePropagation();
  close();
}
onMounted(() => window.addEventListener('keydown', onKeydown, true));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true));

const isOpen = computed(
  () => Boolean(row.value) && chat.activeKey === `${row.value?.account}|${row.value?.id}`
);
const itemClass = computed(() => [
  'flex w-full items-center rounded-xl text-left font-medium transition',
  sheet.value ? 'gap-3 px-3.5 py-3 text-sm' : 'gap-2.5 px-2.5 py-2 text-xs',
]);
const normal = 'text-slate-100 hover:bg-white/8';
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
    <div
      v-if="row"
      class="fixed inset-0 z-50"
      :class="sheet ? 'flex items-end bg-black/65' : ''"
      @click.self="close"
      @contextmenu.prevent="sheet || close()"
    >
      <div
        ref="panel"
        v-sheet-drag="close"
        role="menu"
        :aria-label="`Tuỳ chọn cho ${row.name}`"
        class="overflow-y-auto border-white/10 bg-[#1d2935] p-1.5 shadow-2xl"
        :class="
          sheet
            ? 'max-h-[85dvh] w-full rounded-t-3xl border-t px-3 pt-2.5'
            : 'fixed max-h-[calc(100dvh-1rem)] w-[272px] rounded-2xl border'
        "
        :style="
          sheet
            ? { paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }
            : { left: `${pos.x}px`, top: `${pos.y}px` }
        "
      >
        <div v-if="sheet" class="mx-auto mb-2 h-1 w-10 rounded-full bg-white/13" />
        <div class="mb-1 flex items-center gap-2.5 border-b border-white/10 px-2.5 py-2">
          <AccountPicture :src="row.avatar" :name="row.name" size="sm" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-xs font-bold text-white">{{ row.name }}</p>
            <p class="truncate text-[11px] text-[#93a3b4]">
              {{ row.dm ? 'Tin nhắn riêng' : 'Nhóm' }} · nick {{ row.accountName }}
            </p>
          </div>
        </div>

        <button
          v-if="!isOpen"
          type="button"
          role="menuitem"
          :class="[itemClass, normal]"
          @click="openChat"
        >
          <MessageCircle class="h-4 w-4 shrink-0 text-(--chat-tick)" /> Xem tin, không báo đã xem
        </button>
        <button
          type="button"
          role="menuitem"
          :class="[itemClass, normal]"
          @click="chat.markSeen(take())"
        >
          <Eye class="h-4 w-4 shrink-0 text-emerald-400" /> Báo "đã xem" cho người kia
        </button>
        <button
          v-if="row.unread"
          type="button"
          role="menuitem"
          :class="[itemClass, normal]"
          @click="markRead"
        >
          <CheckCheck class="h-4 w-4 shrink-0 text-emerald-400" /> Đánh dấu đã đọc
        </button>
        <button
          v-else
          type="button"
          role="menuitem"
          :class="[itemClass, normal]"
          @click="flag({ unread: true }, 'Đã đánh dấu chưa đọc')"
        >
          <Mail class="h-4 w-4 shrink-0 text-(--chat-tick)" /> Đánh dấu chưa đọc
        </button>
        <button
          type="button"
          role="menuitem"
          :class="[itemClass, normal]"
          @click="flag({ pinned: !row.pinned }, row.pinned ? 'Đã bỏ ghim' : 'Đã ghim lên đầu')"
        >
          <PinOff v-if="row.pinned" class="h-4 w-4 shrink-0 text-(--chat-tick)" />
          <Pin v-else class="h-4 w-4 shrink-0 text-slate-300" />
          {{ row.pinned ? 'Bỏ ghim' : 'Ghim lên đầu' }}
        </button>

        <button
          v-if="row.muted"
          type="button"
          role="menuitem"
          :class="[itemClass, normal]"
          @click="flag({ mute: 'off' }, 'Đã bật lại thông báo')"
        >
          <Bell class="h-4 w-4 shrink-0 text-emerald-400" /> Bật lại thông báo
        </button>
        <template v-else>
          <button
            type="button"
            role="menuitem"
            :aria-expanded="muteOpen"
            :class="[itemClass, normal]"
            @click="
              muteOpen = !muteOpen;
              fit();
            "
          >
            <BellOff class="h-4 w-4 shrink-0 text-amber-400" />
            <span class="flex-1">Tắt thông báo</span>
            <ChevronRight
              class="h-3.5 w-3.5 text-[#93a3b4] transition-transform"
              :class="muteOpen ? 'rotate-90' : ''"
            />
          </button>
          <div v-if="muteOpen" class="my-1 grid grid-cols-2 gap-1 rounded-xl bg-[#0e1621] p-1.5">
            <button
              v-for="o in MUTE_OPTIONS"
              :key="o.id"
              type="button"
              role="menuitem"
              class="rounded-lg bg-white/8 px-2 text-slate-200 transition hover:bg-(--chat-main)/20 hover:text-(--chat-tick)"
              :class="sheet ? 'py-2.5 text-sm' : 'py-1.5 text-xs'"
              @click="flag({ mute: o.id }, 'Đã tắt thông báo')"
            >
              {{ o.label }}
            </button>
          </div>
        </template>
        <button type="button" role="menuitem" :class="[itemClass, normal]" @click="toggleHidden">
          <Eye v-if="row.hidden" class="h-4 w-4 shrink-0 text-amber-300" />
          <EyeOff v-else class="h-4 w-4 shrink-0 text-slate-300" />
          {{ row.hidden ? 'Bỏ ẩn trò chuyện' : 'Ẩn trò chuyện' }}
        </button>
        <button type="button" role="menuitem" :class="[itemClass, normal]" @click="rename">
          <PenLine class="h-4 w-4 shrink-0 text-slate-300" /> Đổi tên
        </button>
        <button type="button" role="menuitem" :class="[itemClass, normal]" @click="copyName">
          <Copy class="h-4 w-4 shrink-0 text-slate-300" /> Sao chép tên
        </button>

        <div class="my-1 border-t border-white/10" />
        <button
          v-if="row.dm"
          type="button"
          role="menuitem"
          :class="itemClass"
          class="text-amber-300 hover:bg-amber-500/10"
          @click="toggleBlock"
        >
          <Ban class="h-4 w-4 shrink-0" /> {{ row.blocked ? 'Bỏ chặn' : 'Chặn người này' }}
        </button>
        <button
          type="button"
          role="menuitem"
          :class="itemClass"
          class="text-rose-400 hover:bg-rose-500/10"
          @click="removeChat"
        >
          <Trash2 class="h-4 w-4 shrink-0" /> Xóa cuộc trò chuyện
        </button>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>
