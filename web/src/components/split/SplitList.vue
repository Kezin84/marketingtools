<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Check, PanelLeftClose, PanelLeftOpen, Search, Users, X } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import ReadTicks from '@/components/common/ReadTicks.vue';
import SeenFaces from '@/components/common/SeenFaces.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { useInboxStore } from '@/stores/inbox';
import { useLayoutStore } from '@/stores/layout';
import { paneKey, useSplitStore } from '@/stores/split';
import { useTelegramPresenceStore } from '@/stores/telegramPresence';
import { useTelegramReads } from '@/stores/telegramReads';
import { timeAgo } from '@/utils/clock';
import { foldText } from '@/utils/listChips';
import type { PlatformTab } from '@/utils/platform';
import { usePlatformTabs } from '@/utils/platformTabs';
import { useSplitChats, type SplitRow } from '@/utils/splitChats';

/** Cột trái của trang chia màn hình: khách của mọi nền tảng, bấm hoặc kéo vào ô. */
const split = useSplitStore();
const layout = useLayoutStore();
const inbox = useInboxStore();
const presence = useTelegramPresenceStore();
const { rows, waiting, skip, toPane } = useSplitChats();
const { tabs } = usePlatformTabs();

const PAGE = 60;
/** Chờ quá mức này thì đổi màu cho dễ thấy */
const LONG_WAIT_MS = 30 * 60_000;

const tab = ref<'all' | 'waiting'>('all');
const platform = ref<PlatformTab | ''>('');
const search = ref('');
const limit = ref(PAGE);
const thin = computed(() => layout.isDesktop && split.listThin);
/** Chỉ hiện nền tảng đang có nick */
const platforms = computed(() => tabs.value.filter((t) => t.running.all > 0));

const places = computed(
  () => new Map(split.shown.flatMap((p, i) => (p ? [[paneKey(p), i + 1] as const] : [])))
);
const found = computed(() => {
  const words = foldText(search.value.trim());
  const source = tab.value === 'waiting' ? waiting.value : rows.value;
  return source.filter(
    (r) =>
      (!platform.value || r.tab === platform.value) &&
      (words ? foldText(`${r.name} ${r.nick} ${r.text}`).includes(words) : !r.aside)
  );
});
const visible = computed(() => found.value.slice(0, limit.value));
watch([tab, platform, search], () => (limit.value = PAGE));
useTelegramReads(() =>
  visible.value.flatMap((r) => (r.telegram && inbox.findConversation(r.key)) || [])
);

const waitText = (since: number): string => {
  const ago = timeAgo(since);
  return ago.endsWith(' trước') ? `chờ ${ago.slice(0, -6)}` : 'mới nhắn';
};

function onScroll(e: Event): void {
  const el = e.target as HTMLElement;
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 400 && limit.value < found.value.length) {
    limit.value += PAGE;
  }
}

// Hỏi trạng thái hoạt động của khách Telegram đang mở trong các ô
watch(
  () => split.shown.flatMap((p) => (p?.platform === 'telegram' ? [paneKey(p)] : [])).join('|'),
  (keys) => {
    presence.listed = keys.split('|').flatMap((k) => inbox.findConversation(k) || []);
  },
  { immediate: true }
);

function openRow(r: SplitRow): void {
  if (layout.isDesktop) split.open(toPane(r));
  else split.openMore(toPane(r));
}
function onDragStart(e: DragEvent, r: SplitRow): void {
  split.dragged = toPane(r);
  e.dataTransfer?.setData('text/plain', r.name);
}
const endDrag = (): void => {
  split.dragged = null;
};
onBeforeUnmount(endDrag);
</script>

<template>
  <section
    aria-label="Khách của mọi nền tảng"
    class="flex h-full min-h-0 w-full min-w-0 flex-col border-r border-black/30 bg-[#17212b]"
  >
    <header class="shrink-0">
      <div class="flex h-12 items-center gap-1" :class="thin ? 'justify-center' : 'pr-1.5 pl-4'">
        <h1 v-if="!thin" class="min-w-0 flex-1 truncate text-[15.5px] font-bold text-white">
          Tin nhắn
        </h1>
        <button
          v-if="layout.isDesktop"
          type="button"
          class="icon-btn"
          :title="thin ? 'Mở rộng cột khách' : 'Thu gọn cột khách'"
          :aria-label="thin ? 'Mở rộng cột khách' : 'Thu gọn cột khách'"
          @click="split.listThin = !split.listThin"
        >
          <component :is="thin ? PanelLeftOpen : PanelLeftClose" class="h-4.5 w-4.5" />
        </button>
      </div>
      <template v-if="!thin">
        <label
          class="mx-3 mb-2.5 flex h-[38px] items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1 max-lg:h-[42px]"
        >
          <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
          <input
            v-model="search"
            type="search"
            placeholder="Tìm khách ở mọi nền tảng"
            class="w-full min-w-0 bg-transparent text-base text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px] [&::-webkit-search-cancel-button]:hidden"
          />
          <button
            v-if="search"
            type="button"
            class="shrink-0 cursor-pointer text-[#93a3b4] hover:text-white"
            aria-label="Xoá ô tìm"
            @click.prevent="search = ''"
          >
            <X class="h-4 w-4" />
          </button>
        </label>
        <div class="flex gap-1.5 px-3 pb-2">
          <button
            type="button"
            class="chip"
            :class="tab === 'all' ? 'is-on' : ''"
            :aria-pressed="tab === 'all'"
            @click="tab = 'all'"
          >
            Tất cả
          </button>
          <button
            type="button"
            class="chip"
            :class="tab === 'waiting' ? 'is-on' : ''"
            :aria-pressed="tab === 'waiting'"
            title="Khách nhắn riêng mà chưa được trả lời trong 3 ngày qua"
            @click="tab = 'waiting'"
          >
            Chờ trả lời
            <span v-if="waiting.length" class="tabular-nums opacity-85">{{ waiting.length }}</span>
          </button>
        </div>
        <div
          v-if="platforms.length > 1"
          role="group"
          aria-label="Lọc theo nền tảng"
          class="flex gap-1 px-3 pb-2.5"
        >
          <button
            v-for="p in platforms"
            :key="p.id"
            type="button"
            class="flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-[10px] transition"
            :class="platform === p.id ? 'bg-(--chat-accent)' : 'bg-white/5 hover:bg-white/10'"
            :aria-pressed="platform === p.id"
            :aria-label="`Chỉ xem ${p.label}`"
            :title="platform === p.id ? 'Bấm lần nữa để xem tất cả' : `Chỉ xem ${p.label}`"
            @click="platform = platform === p.id ? '' : p.id"
          >
            <PlatformIcon :name="p.id" class="h-5 w-5" />
          </button>
        </div>
      </template>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2" @scroll.passive="onScroll">
      <div
        v-for="r in visible"
        :key="r.key"
        :data-chat="r.platform"
        class="side-row group relative flex items-center"
        :class="places.has(r.key) ? 'is-held' : ''"
        draggable="true"
        @dragstart="onDragStart($event, r)"
        @dragend="endDrag"
      >
        <button
          type="button"
          class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-2 py-2 text-left"
          :class="thin ? 'justify-center' : ''"
          :style="{ '--av': '42px' }"
          :title="thin ? `${r.name} (${r.nick})` : undefined"
          @click="openRow(r)"
        >
          <span class="relative shrink-0">
            <TelegramAvatar
              v-if="r.telegram"
              :account-id="r.account"
              :entity-id="r.chat"
              :has-photo="r.telegram.hasPhoto"
              :name="r.name"
              :fallback-color="r.telegram.color"
              size="rail"
            />
            <FacebookAvatar v-else :src="r.src" :faces="r.faces" :name="r.name" size="rail" />
            <PlatformIcon
              :name="r.tab"
              class="absolute -right-1 -bottom-0.5 h-[18px] w-[18px] rounded-md ring-2 ring-(--row-bg)"
            />
            <span
              v-if="thin && (r.unread || r.someUnread)"
              class="count is-corner absolute -top-1.5 -right-2"
              :class="r.muted ? 'is-mute' : ''"
              >{{ r.unread > 99 ? '99+' : r.unread || '' }}</span
            >
          </span>
          <span v-if="!thin" class="min-w-0 flex-1">
            <span class="flex items-center gap-1.5">
              <Users v-if="r.group" class="h-3.5 w-3.5 shrink-0 text-(--dim)" aria-label="Nhóm" />
              <span class="truncate text-sm font-semibold">{{ r.name }}</span>
              <span
                v-if="tab === 'waiting'"
                class="ml-auto shrink-0 text-xs font-semibold"
                :class="
                  Date.now() - r.waitingSince > LONG_WAIT_MS ? 'text-rose-300' : 'text-amber-300'
                "
                >{{ waitText(r.waitingSince) }}</span
              >
              <span v-else class="ml-auto flex shrink-0 items-center gap-1 text-xs text-(--dim)">
                <ReadTicks v-if="r.read" :seen="r.read.seen" />
                {{ timeAgo(r.at) }}
              </span>
            </span>
            <span class="mt-0.5 flex min-h-[21px] items-center gap-2">
              <span
                class="min-w-0 flex-1 truncate text-[13px]"
                :class="r.unread || r.someUnread ? 'text-[#dbe4ec]' : 'text-(--dim)'"
                ><template v-if="r.sender">{{ r.sender }}: </template>{{ r.text }}</span
              >
              <SeenFaces
                v-if="r.read?.viewers.length"
                :viewers="r.read.viewers"
                :count="r.read.count"
                class="text-(--dim)"
              />
              <span
                v-if="places.has(r.key)"
                class="shrink-0 rounded-md bg-white/10 px-1.5 text-[11.5px] leading-[18px] font-semibold text-(--hi)"
                >Ô {{ places.get(r.key) }}</span
              >
              <span
                v-if="r.unread || r.someUnread"
                class="count"
                :class="[r.muted ? 'is-mute' : '', r.unread ? '' : 'is-dot']"
                >{{ r.unread > 99 ? '99+' : r.unread || '' }}</span
              >
            </span>
            <span class="block truncate text-xs text-(--dim)">{{ r.nick }}</span>
          </span>
        </button>
        <button
          v-if="tab === 'waiting' && !thin"
          type="button"
          class="absolute right-2 bottom-1.5 flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-(--row-bg) text-(--hi) transition hover:brightness-125 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
          title="Khỏi trả lời, bỏ khỏi danh sách chờ. Khách nhắn thêm thì hiện lại"
          :aria-label="`Khỏi trả lời ${r.name}`"
          @click="skip(r)"
        >
          <Check class="h-4 w-4" />
        </button>
      </div>
      <p v-if="!visible.length && !thin" class="px-6 py-10 text-center text-xs text-slate-400">
        {{
          search
            ? 'Không tìm thấy khách nào.'
            : tab === 'waiting'
              ? 'Đã trả lời hết khách.'
              : 'Chưa có tin nhắn nào.'
        }}
      </p>
    </div>
  </section>
</template>
