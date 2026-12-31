<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  Archive,
  ArchiveRestore,
  Ban,
  Bell,
  BellOff,
  CheckCheck,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  Mail,
  MessageCircle,
  PenLine,
  Pin,
  PinOff,
  RefreshCw,
  ShieldAlert,
} from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { useChatNamesStore } from '@/stores/chatNames';
import { useConfirmStore } from '@/stores/confirm';
import { useFacebookStore } from '@/stores/facebook';
import { useToastStore } from '@/stores/toast';
import {
  facebookInboxUrl,
  type FacebookConversation,
  type FacebookFlagPatch,
} from '@/utils/facebookApi';
import { crmConvId } from '@/utils/crmTarget';
import { clampToScreen } from '@/utils/menuPosition';
import { vSheetDrag } from '@/utils/sheetDrag';
import { usePaneStore } from '@/utils/splitPane';

const HOUR_MS = 60 * 60_000;
const MUTE_OPTIONS = [
  { label: '1 giờ', ms: HOUR_MS },
  { label: '8 giờ', ms: 8 * HOUR_MS },
  { label: '2 ngày', ms: 48 * HOUR_MS },
  { label: 'Vĩnh viễn', ms: -1 },
];

const fb = usePaneStore(useFacebookStore());
const confirm = useConfirmStore();
const names = useChatNamesStore();
const toast = useToastStore();

const conv = ref<FacebookConversation | null>(null);
const sheet = ref(false);
const pos = ref({ x: 0, y: 0 });
const muteOpen = ref(false);
const panel = ref<HTMLElement | null>(null);

const flags = computed(() => (conv.value ? fb.flagsFor(conv.value) : {}));
const muted = computed(() => Boolean(conv.value && fb.isMuted(conv.value)));
const waiting = computed(() => Boolean(conv.value && fb.needsReply(conv.value)));

async function fit(): Promise<void> {
  await nextTick();
  if (panel.value && !sheet.value) pos.value = clampToScreen(panel.value, pos.value.x, pos.value.y);
}

function open(target: FacebookConversation, x: number, y: number): void {
  sheet.value = !window.matchMedia('(min-width: 1024px)').matches;
  muteOpen.value = false;
  pos.value = { x, y };
  conv.value = target;
  void fit();
}
function close(): void {
  conv.value = null;
}
defineExpose({ open });

/** Đóng bảng rồi trả về khách đang chọn. */
function take(): FacebookConversation {
  const c = conv.value!;
  close();
  return c;
}

async function change(patch: FacebookFlagPatch, done: string): Promise<void> {
  if (await fb.setFlags(take(), patch)) toast.success(done);
}

function openChat(): void {
  fb.select(take().id);
}

async function toggleWaiting(): Promise<void> {
  const c = conv.value!;
  if (!waiting.value) {
    close();
    if (await fb.markWaiting(c)) toast.success('Đã đánh dấu chưa rep');
  } else if (await fb.markRead(take())) {
    toast.success('Đã đánh dấu đã xem');
  }
}

function mute(ms: number, label: string): void {
  void change(
    { mutedUntil: ms === -1 ? -1 : Date.now() + ms },
    ms === -1 ? 'Đã tắt thông báo khách này' : `Đã tắt thông báo ${label}`
  );
}

function rename(): void {
  const c = take();
  const chatId = `${c.id}:${c.customerId}`;
  names.asking = {
    convId: crmConvId('page', c.pageId, chatId),
    accountId: c.pageId,
    accountNick: c.pageName,
    chatId,
    chatTitle: c.realName ?? c.customerName,
    chatType: 'private',
  };
}
async function copyName(): Promise<void> {
  const { customerName } = take();
  try {
    await navigator.clipboard.writeText(customerName);
    toast.success('Đã sao chép tên khách');
  } catch {
    toast.error('Không sao chép được');
  }
}

async function moveToSpam(): Promise<void> {
  const c = take();
  const ok = await confirm.ask({
    title: `Chuyển ${c.customerName} vào spam?`,
    message:
      'Cuộc trò chuyện vào thư mục Spam của Trang trên Facebook. Muốn lấy lại thì vào hộp thư Trang trên Facebook để chuyển ra.',
    confirmText: 'Chuyển vào spam',
    variant: 'warning',
  });
  if (ok && (await fb.moderate(c, 'spam'))) toast.success('Đã chuyển vào spam');
}

async function toggleBlock(): Promise<void> {
  const blocked = Boolean(flags.value.blocked);
  const c = take();
  if (!blocked) {
    const ok = await confirm.ask({
      title: `Chặn ${c.customerName}?`,
      message: `Khách này và Trang ${c.pageName} sẽ không nhắn được cho nhau. Bỏ chặn lại được trong bảng này.`,
      confirmText: 'Chặn khách',
      variant: 'danger',
    });
    if (!ok) return;
  }
  if (await fb.moderate(c, blocked ? 'unblock' : 'block')) {
    toast.success(blocked ? 'Đã bỏ chặn khách' : 'Đã chặn khách');
  }
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !conv.value) return;
  // Esc chỉ đóng bảng này, không bỏ luôn tin đang trả lời trong khung chat
  e.stopImmediatePropagation();
  close();
}
onMounted(() => window.addEventListener('keydown', onKeydown, true));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true));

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
      v-if="conv"
      class="fixed inset-0 z-50"
      :class="sheet ? 'flex items-end bg-black/65' : ''"
      @click.self="close"
      @contextmenu.prevent="sheet || close()"
    >
      <div
        ref="panel"
        v-sheet-drag="close"
        role="menu"
        :aria-label="`Tuỳ chọn cho ${conv.customerName}`"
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
          <FacebookAvatar :src="fb.avatars[conv.customerId]" :name="conv.customerName" size="sm" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-xs font-bold text-white">{{ conv.customerName }}</p>
            <p class="truncate text-[11px] text-[#93a3b4]">{{ conv.pageName }}</p>
          </div>
        </div>

        <button
          v-if="fb.activeId !== conv.id"
          type="button"
          role="menuitem"
          :class="[itemClass, normal]"
          @click="openChat"
        >
          <MessageCircle class="h-4 w-4 shrink-0 text-(--chat-tick)" />
          Xem tin, không báo đã xem
        </button>
        <button
          v-if="fb.activeId === conv.id"
          type="button"
          role="menuitem"
          :class="[itemClass, normal]"
          @click="take(); fb.loadMessages()"
        >
          <RefreshCw class="h-4 w-4 shrink-0 text-(--chat-tick)" />
          Làm mới tin nhắn
        </button>
        <button type="button" role="menuitem" :class="[itemClass, normal]" @click="fb.markSeen(take())">
          <Eye class="h-4 w-4 shrink-0 text-emerald-400" />
          Báo "đã xem" cho khách
        </button>
        <button type="button" role="menuitem" :class="[itemClass, normal]" @click="toggleWaiting">
          <CheckCheck v-if="waiting" class="h-4 w-4 shrink-0 text-emerald-400" />
          <Mail v-else class="h-4 w-4 shrink-0 text-(--chat-tick)" />
          {{ waiting ? 'Đánh dấu đã xem' : 'Đánh dấu chưa rep' }}
        </button>
        <button
          type="button"
          role="menuitem"
          :class="[itemClass, normal]"
          @click="change({ pinned: !flags.pinned }, flags.pinned ? 'Đã bỏ ghim' : 'Đã ghim lên đầu')"
        >
          <PinOff v-if="flags.pinned" class="h-4 w-4 shrink-0 text-(--chat-tick)" />
          <Pin v-else class="h-4 w-4 shrink-0 text-slate-300" />
          {{ flags.pinned ? 'Bỏ ghim' : 'Ghim lên đầu' }}
        </button>

        <button
          v-if="muted"
          type="button"
          role="menuitem"
          :class="[itemClass, normal]"
          @click="change({ mutedUntil: 0 }, 'Đã bật lại thông báo')"
        >
          <Bell class="h-4 w-4 shrink-0 text-emerald-400" />
          Bật lại thông báo
        </button>
        <template v-else>
          <button
            type="button"
            role="menuitem"
            :aria-expanded="muteOpen"
            :class="[itemClass, normal]"
            @click="muteOpen = !muteOpen; fit()"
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
              :key="o.label"
              type="button"
              role="menuitem"
              class="rounded-lg bg-white/8 px-2 text-slate-200 transition hover:bg-(--chat-main)/20 hover:text-(--chat-tick)"
              :class="sheet ? 'py-2.5 text-sm' : 'py-1.5 text-xs'"
              @click="mute(o.ms, o.label)"
            >
              {{ o.label }}
            </button>
          </div>
        </template>

        <button
          type="button"
          role="menuitem"
          :class="[itemClass, normal]"
          @click="
            change(
              { archived: !flags.archived },
              flags.archived ? 'Đã đưa ra khỏi lưu trữ' : 'Đã lưu trữ'
            )
          "
        >
          <ArchiveRestore v-if="flags.archived" class="h-4 w-4 shrink-0 text-amber-300" />
          <Archive v-else class="h-4 w-4 shrink-0 text-slate-300" />
          {{ flags.archived ? 'Đưa ra khỏi lưu trữ' : 'Lưu trữ' }}
        </button>
        <button type="button" role="menuitem" :class="[itemClass, normal]" @click="rename">
          <PenLine class="h-4 w-4 shrink-0 text-slate-300" /> Đổi tên
        </button>
        <button type="button" role="menuitem" :class="[itemClass, normal]" @click="copyName">
          <Copy class="h-4 w-4 shrink-0 text-slate-300" />
          Sao chép tên khách
        </button>
        <a
          :href="facebookInboxUrl(conv.pageId)"
          target="_blank"
          rel="noopener noreferrer"
          role="menuitem"
          :class="[itemClass, normal]"
          @click="close"
        >
          <ExternalLink class="h-4 w-4 shrink-0 text-(--chat-tick)" />
          Mở hộp thư Trang trên Facebook
        </a>

        <div class="my-1 border-t border-white/10" />
        <button
          v-if="!flags.spam"
          type="button"
          role="menuitem"
          :class="itemClass"
          class="text-amber-300 hover:bg-amber-500/10"
          @click="moveToSpam"
        >
          <ShieldAlert class="h-4 w-4 shrink-0" />
          Chuyển vào spam
        </button>
        <button
          type="button"
          role="menuitem"
          :class="itemClass"
          class="text-rose-400 hover:bg-rose-500/10"
          @click="toggleBlock"
        >
          <Ban class="h-4 w-4 shrink-0" />
          {{ flags.blocked ? 'Bỏ chặn khách' : 'Chặn khách' }}
        </button>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>
