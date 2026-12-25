<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Loader2, RefreshCw, Search } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import { useZaloPostsStore } from '@/stores/zaloPosts';
import type { ZaloGroup, ZaloPostGroup } from '@/utils/zaloApi';

/** Chọn nhiều nhóm Zalo, của một hoặc nhiều nick. */
const props = defineProps<{
  /** Chỉ dùng nick này, bỏ trống = mọi nick */
  account?: string;
  /** Không đưa nhóm này ra, vì tin đang nằm ở đó */
  except?: string;
}>();
const picked = defineModel<ZaloPostGroup[]>({ required: true });

const zalo = useZaloStore();
const chat = useZaloChatStore();
const store = useZaloPostsStore();
const search = ref('');
const adminOnly = ref(false);
const nickId = ref('');

const nicks = computed(() =>
  zalo.accounts
    .filter((a) => !props.account || a.id === props.account)
    .map((a) => ({
      id: a.id,
      name: chat.nickName(a.id),
      avatarUrl: a.avatarUrl,
      count: picked.value.filter((t) => t.account === a.id).length,
      ready: chat.states[a.id]?.phase === 'connected',
    }))
);
const nick = computed(
  () => nicks.value.find((n) => n.id === nickId.value) || nicks.value.find((n) => n.ready) || nicks.value[0]
);
watch(
  () => nick.value?.id,
  (id) => id && void store.loadGroups(id),
  { immediate: true }
);
const source = computed(() => (nick.value ? store.groups[nick.value.id] : undefined));
const all = computed(() => (source.value?.list || []).filter((g) => g.chat !== props.except));

const normalize = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
const shown = computed(() => {
  const q = normalize(search.value.trim());
  return all.value.filter((g) => (!adminOnly.value || g.admin) && (!q || normalize(g.name).includes(q)));
});
const mine = computed(
  () => new Set(picked.value.filter((t) => t.account === nick.value?.id).map((t) => t.chat))
);
/** Nhóm đã chọn bằng nick khác, chọn nữa là nhóm đó nhận hai lần */
const others = computed(
  () => new Map(picked.value.filter((t) => t.account !== nick.value?.id).map((t) => [t.chat, t.account]))
);
/** Nhóm mà nick khác đã nhận thì bỏ qua, muốn gửi trùng thì bấm từng nhóm */
const free = computed(() => shown.value.filter((g) => mine.value.has(g.chat) || !others.value.has(g.chat)));
const allOn = computed(() => free.value.length > 0 && free.value.every((g) => mine.value.has(g.chat)));

const toTarget = (g: ZaloGroup): ZaloPostGroup => ({ account: nick.value!.id, chat: g.chat, name: g.name });
function toggle(g: ZaloGroup): void {
  picked.value = mine.value.has(g.chat)
    ? picked.value.filter((t) => t.account !== nick.value?.id || t.chat !== g.chat)
    : [...picked.value, toTarget(g)];
}
function toggleAll(): void {
  const chats = new Set(free.value.map((g) => g.chat));
  const rest = picked.value.filter((t) => t.account !== nick.value?.id || !chats.has(t.chat));
  picked.value = allOn.value ? rest : [...rest, ...free.value.map(toTarget)];
}
</script>

<template>
  <div class="flex min-h-0 flex-col gap-3">
    <div v-if="nicks.length > 1" class="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Nick gửi">
      <button
        v-for="n in nicks"
        :key="n.id"
        type="button"
        :aria-pressed="nick?.id === n.id"
        class="flex max-w-48 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border py-1 pr-3 pl-1 text-xs font-semibold transition"
        :class="
          nick?.id === n.id
            ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
            : 'border-slate-700 text-slate-300 hover:bg-slate-800'
        "
        @click="nickId = n.id"
      >
        <AccountPicture :src="n.avatarUrl" :name="n.name" size="badge" />
        <span class="truncate">{{ n.name }}</span>
        <span v-if="n.count" class="rounded-full bg-sky-500 px-1.5 text-[10px] leading-4 text-white">{{ n.count }}</span>
      </button>
    </div>

    <div class="flex gap-2">
      <label
        class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 focus-within:border-blue-500"
      >
        <Search class="h-4 w-4 shrink-0 text-slate-500" />
        <input
          v-model="search"
          type="search"
          placeholder="Tìm nhóm..."
          class="w-full min-w-0 bg-transparent text-base text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm"
        />
      </label>
      <button
        type="button"
        title="Tải lại danh sách nhóm"
        aria-label="Tải lại danh sách nhóm"
        :disabled="!nick || source?.loading"
        class="cursor-pointer rounded-xl border border-slate-700 px-3 text-slate-300 transition hover:bg-slate-800 disabled:opacity-50"
        @click="nick && store.loadGroups(nick.id, true)"
      >
        <RefreshCw class="h-4 w-4" :class="source?.loading ? 'animate-spin' : ''" />
      </button>
    </div>

    <div v-if="all.length" class="flex flex-wrap items-center justify-between gap-2 text-xs">
      <button
        type="button"
        :disabled="!free.length"
        class="cursor-pointer py-1 font-semibold text-sky-300 transition hover:text-sky-200 disabled:cursor-default disabled:text-slate-500"
        @click="toggleAll"
      >
        {{ allOn ? 'Bỏ chọn tất cả' : `Chọn tất cả ${free.length} nhóm` }}
      </button>
      <label class="flex cursor-pointer items-center gap-2 text-slate-300">
        <input v-model="adminOnly" type="checkbox" class="h-4 w-4 cursor-pointer accent-sky-500" /> Nhóm mình quản lý
      </label>
    </div>

    <div class="min-h-40 flex-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/50">
      <p v-if="source?.loading && !all.length" class="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
        <Loader2 class="h-4 w-4 animate-spin text-sky-400" /> Đang đọc danh sách nhóm...
      </p>
      <p v-else-if="source?.error" role="alert" class="m-2 rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
        {{ source.error }}
        <button type="button" class="ml-1 cursor-pointer font-semibold underline" @click="nick && store.loadGroups(nick.id, true)">
          Thử lại
        </button>
      </p>
      <p v-else-if="!shown.length" class="py-12 text-center text-xs text-slate-400">
        {{ !nick ? 'Chưa có nick Zalo nào.' : all.length ? 'Không có nhóm nào khớp.' : 'Nick này chưa có nhóm nào.' }}
      </p>
      <label
        v-for="g in shown"
        :key="g.chat"
        class="flex cursor-pointer items-center gap-3 px-3 py-2 transition hover:bg-slate-800/60"
        :class="mine.has(g.chat) ? 'bg-sky-500/10' : ''"
        style="content-visibility: auto; contain-intrinsic-size: auto 52px"
      >
        <input
          type="checkbox"
          class="h-4 w-4 shrink-0 cursor-pointer accent-sky-500"
          :checked="mine.has(g.chat)"
          @change="toggle(g)"
        />
        <AccountPicture :src="g.avatar" :name="g.name" size="sm" />
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm font-semibold text-slate-100">{{ g.name }}</span>
          <span class="block truncate text-[11px] text-slate-400">
            {{ g.total }} người<template v-if="g.admin"> · mình quản lý</template
            ><span v-if="others.has(g.chat)" class="text-amber-200">
              · đã chọn ở {{ chat.nickName(others.get(g.chat)!) }}</span
            >
          </span>
        </span>
      </label>
    </div>
  </div>
</template>
