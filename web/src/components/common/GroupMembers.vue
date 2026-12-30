<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { AtSign, Download, Loader2, MessageCircle, RefreshCw, Search, X } from 'lucide-vue-next';
import ActiveBadge from '@/components/common/ActiveBadge.vue';
import GroupMembersExportDialog from '@/components/common/GroupMembersExportDialog.vue';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { useInboxStore } from '@/stores/inbox';
import { useSplitStore } from '@/stores/split';
import { useToastStore } from '@/stores/toast';
import type { ConversationDoc } from '@/types';
import { matchMembers } from '@/utils/chatMentions';
import { useChatPlatform } from '@/utils/chatPlatform';
import { dispatchWorkerCommand } from '@/utils/commands';
import { cleanMemberPhone } from '@/utils/exportMembers';
import { WorkerOutdatedError } from '@/utils/facebookApi';
import {
  privateChatOf,
  readPeople,
  type GroupPerson,
  type GroupPlatform,
} from '@/utils/groupMembers';
import { useOpenChat } from '@/utils/openChat';
import { usePane } from '@/utils/splitPane';

/** Danh sách thành viên của nhóm đang mở: tìm, tag, nhắn riêng. */
const props = defineProps<{
  platform: GroupPlatform;
  account: string;
  chat: string;
  groupName: string;
  nick: string;
  canTag: boolean;
}>();
const emit = defineEmits<{
  close: [];
  tag: [person: GroupPerson];
  /** Chỉ Telegram có trang hồ sơ */
  profile: [person: GroupPerson];
}>();

const SEARCH_WAIT = 350;
const isTelegram = props.platform === 'telegram';

const inbox = useInboxStore();
const split = useSplitStore();
const toast = useToastStore();
const pane = usePane();
const openChat = useOpenChat();
const photoOf = props.platform === 'telegram' ? null : useChatPlatform(props.platform).mediaUrl;

const people = ref<GroupPerson[]>([]);
const total = ref(0);
const next = ref<number | null>(null);
const hidden = ref(false);
const loading = ref(false);
const error = ref('');
const search = ref('');
const opening = ref('');
const exportOpen = ref(false);
/** Chữ đang tìm trên máy chủ Telegram */
const asked = ref('');
let run = 0;

async function load(more = false): Promise<void> {
  const mine = ++run;
  loading.value = true;
  error.value = '';
  if (!more) next.value = null;
  try {
    const page = await readPeople(
      props.platform,
      props.account,
      props.chat,
      asked.value,
      more ? next.value || 0 : 0
    );
    if (mine !== run) return;
    const known = new Set(more ? people.value.map((p) => p.id) : []);
    const fresh = page.members.filter((p) => !known.has(p.id));
    people.value = more ? [...people.value, ...fresh] : fresh;
    if (!asked.value) total.value = page.total || total.value;
    next.value = page.next;
    if (!more) hidden.value = page.hidden;
  } catch (err) {
    if (mine !== run) return;
    error.value =
      err instanceof WorkerOutdatedError
        ? 'Cần cài gói mới trên điện thoại thì mới xem được thành viên.'
        : (err as Error).message;
  } finally {
    if (mine === run) loading.value = false;
  }
}

watch(
  () => [props.account, props.chat],
  () => {
    people.value = [];
    total.value = 0;
    search.value = asked.value = '';
    exportOpen.value = false;
    void load();
  },
  { immediate: true }
);

let typing: number | undefined;
watch(search, (q) => {
  if (!isTelegram) return;
  window.clearTimeout(typing);
  typing = window.setTimeout(() => {
    if (asked.value === q.trim()) return;
    asked.value = q.trim();
    void load();
  }, SEARCH_WAIT);
});
onBeforeUnmount(() => {
  run++;
  window.clearTimeout(typing);
});

const shown = computed(() => {
  if (isTelegram || !search.value.trim()) return people.value;
  const found = new Set(
    matchMembers(
      people.value.map((p) => ({ id: p.id, name: p.name, avatar: '' })),
      search.value,
      people.value.length
    ).map((m) => m.id)
  );
  return people.value.filter((p) => found.has(p.id));
});

const count = computed(() => {
  if (total.value) return `${total.value.toLocaleString('vi-VN')} người`;
  if (hidden.value || !people.value.length) return props.groupName;
  return `${people.value.length.toLocaleString('vi-VN')} người, không tính nick của bạn`;
});
const nameless = computed(() => people.value.filter((p) => !p.name).length);
const nameOf = (p: GroupPerson): string => p.name || 'Chưa đọc được tên';
const roleOf = (p: GroupPerson): string =>
  p.title || { owner: 'Trưởng nhóm', admin: 'Quản trị', '': '' }[p.role || ''];
const noteOf = (p: GroupPerson): string => {
  const phone = cleanMemberPhone(props.platform, p);
  return [
    p.me ? 'Nick này' : p.status,
    p.username && `@${p.username}`,
    phone && phone !== p.name ? phone : '',
  ]
    .filter(Boolean)
    .join(', ');
};

function onExportLoaded(payload: {
  members: GroupPerson[];
  total: number;
  next: number | null;
  hidden: boolean;
}): void {
  if (search.value.trim()) return;
  people.value = payload.members;
  if (payload.total) total.value = payload.total;
  next.value = payload.next;
  hidden.value = payload.hidden;
}

async function message(p: GroupPerson): Promise<void> {
  if (opening.value) return;
  opening.value = p.id;
  const { platform, account } = props;
  try {
    let chat = p.id;
    if (platform === 'telegram') {
      const res = await dispatchWorkerCommand<{ conversation?: ConversationDoc }>(
        'fetch_history',
        { chatId: p.id, limit: 40 },
        account,
        30_000
      );
      if (res.conversation) inbox.upsertLocalConversation(res.conversation);
    } else {
      chat = await privateChatOf(platform, account, p);
      await useChatPlatform(platform).store.openNew(account, {
        chat,
        name: nameOf(p),
        avatar: p.avatar,
      });
    }
    emit('close');
    if (pane) {
      split.open({ platform, account, chat, name: nameOf(p), nick: props.nick }, pane.index.value);
    } else openChat({ platform, account, chat });
  } catch (err) {
    toast.error(
      err instanceof WorkerOutdatedError
        ? 'Cần cài gói mới trên điện thoại thì mới nhắn riêng từ đây được'
        : (err as Error).message
    );
  } finally {
    opening.value = '';
  }
}

/** Cuộn gần cuối thì tải thêm */
const end = ref<HTMLElement | null>(null);
let watcher: IntersectionObserver | null = null;
watch(end, (el) => {
  watcher?.disconnect();
  watcher = null;
  if (!el) return;
  watcher = new IntersectionObserver(
    (seen) => {
      if (seen.some((s) => s.isIntersecting) && !loading.value && !error.value) void load(true);
    },
    { rootMargin: '300px' }
  );
  watcher.observe(el);
});
onBeforeUnmount(() => watcher?.disconnect());
</script>

<template>
  <div class="text-[13px] text-slate-200">
    <div class="sticky top-0 z-10 bg-[#17212b] px-3 pt-3 pb-2">
      <header class="flex items-center gap-1 pl-1">
        <div class="min-w-0 flex-1">
          <h2 class="truncate text-[15px] font-bold text-white">Thành viên</h2>
          <p class="truncate text-xs text-[#93a3b4]" :title="groupName">{{ count }}</p>
        </div>
        <button
          type="button"
          class="icon-btn"
          title="Xuất danh sách thành viên"
          aria-label="Xuất danh sách thành viên"
          :disabled="loading && !people.length"
          @click="exportOpen = true"
        >
          <Download class="h-4.5 w-4.5" />
        </button>
        <button
          type="button"
          class="icon-btn"
          title="Tải lại"
          aria-label="Tải lại danh sách"
          :disabled="loading"
          @click="load()"
        >
          <RefreshCw class="h-4.5 w-4.5" :class="loading && 'animate-spin'" />
        </button>
        <button type="button" class="icon-btn" aria-label="Đóng danh sách" @click="emit('close')">
          <X class="h-5 w-5" />
        </button>
      </header>
      <label
        class="mt-2 flex h-10 items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
      >
        <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
        <input
          v-model="search"
          type="search"
          placeholder="Tìm người trong nhóm"
          aria-label="Tìm người trong nhóm"
          class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
        />
      </label>
    </div>

    <p v-if="hidden" class="mx-3 mb-2 rounded-xl bg-white/6 px-3 py-2 text-xs text-slate-300">
      Nhóm này ẩn danh sách, ở đây chỉ có người đã nhắn gần đây{{
        isTelegram ? ' và quản trị' : ''
      }}.
    </p>
    <p
      v-else-if="nameless && !loading"
      class="mx-3 mb-2 rounded-xl bg-white/6 px-3 py-2 text-xs text-slate-300"
    >
      Còn {{ nameless }} người chưa đọc được tên, bấm nút tải lại để đọc tiếp.
    </p>

    <ul class="px-1.5 pb-3">
      <li
        v-for="p in shown"
        :key="p.id"
        class="group flex items-center gap-1 rounded-xl pr-1.5 transition hover:bg-white/5"
      >
        <component
          :is="isTelegram ? 'button' : 'div'"
          :type="isTelegram ? 'button' : undefined"
          class="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2 text-left"
          :class="isTelegram && 'cursor-pointer'"
          :title="isTelegram ? 'Xem hồ sơ' : undefined"
          @click="isTelegram && emit('profile', p)"
        >
          <span class="relative shrink-0">
            <TelegramAvatar
              v-if="!photoOf"
              :account-id="account"
              :entity-id="p.id"
              :has-photo="p.hasPhoto"
              :name="nameOf(p)"
              size="sm"
            />
            <FacebookAvatar
              v-else
              :src="photoOf(account, p.avatar, p.name)"
              :name="nameOf(p)"
              size="sm"
            />
            <ActiveBadge v-if="p.online" online />
          </span>
          <span class="min-w-0 flex-1">
            <span class="flex items-center gap-2">
              <span
                class="truncate text-[13.5px] font-semibold"
                :class="p.name ? 'text-white' : 'text-[#93a3b4]'"
                >{{ nameOf(p) }}</span
              >
              <span
                v-if="roleOf(p)"
                class="max-w-[45%] shrink-0 truncate text-[11px] font-medium text-(--chat-tick)"
                >{{ roleOf(p) }}</span
              >
            </span>
            <span
              v-if="noteOf(p)"
              class="block truncate text-xs"
              :class="p.online ? 'text-emerald-400' : 'text-[#93a3b4]'"
              >{{ noteOf(p) }}</span
            >
          </span>
        </component>
        <template v-if="!p.me">
          <button
            v-if="canTag && p.name"
            type="button"
            class="icon-btn"
            title="Tag vào ô nhắn"
            :aria-label="`Tag ${nameOf(p)}`"
            @click="emit('tag', p)"
          >
            <AtSign class="h-4 w-4" />
          </button>
          <button
            type="button"
            class="icon-btn"
            title="Nhắn riêng"
            :aria-label="`Nhắn riêng ${nameOf(p)}`"
            :disabled="Boolean(opening)"
            @click="message(p)"
          >
            <Loader2 v-if="opening === p.id" class="h-4 w-4 animate-spin" />
            <MessageCircle v-else class="h-4 w-4" />
          </button>
        </template>
      </li>
    </ul>

    <p v-if="error" class="mx-3 mb-3 rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
      {{ error }}
      <button type="button" class="ml-1 cursor-pointer font-semibold underline" @click="load()">
        Thử lại
      </button>
    </p>
    <p
      v-else-if="loading"
      class="flex items-center justify-center gap-2 pb-6 text-xs text-[#93a3b4]"
      :class="!people.length && 'pt-8'"
    >
      <Loader2 class="h-4 w-4 animate-spin" /> Đang tải thành viên
    </p>
    <p v-else-if="!shown.length" class="px-4 pt-6 pb-8 text-center text-xs text-[#93a3b4]">
      {{ search.trim() ? 'Không có ai khớp tên này.' : 'Chưa đọc được thành viên nhóm này.' }}
    </p>
    <div v-if="next !== null && !loading" ref="end" class="h-px" />

    <GroupMembersExportDialog
      v-if="exportOpen"
      :platform="platform"
      :account="account"
      :chat="chat"
      :group-name="groupName"
      :people="people"
      :shown="shown"
      :total="total"
      :next="next"
      :hidden="hidden"
      :search-active="Boolean(search.trim())"
      @close="exportOpen = false"
      @loaded="onExportLoaded"
    />
  </div>
</template>
