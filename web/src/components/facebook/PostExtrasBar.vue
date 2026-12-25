<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { Loader2, MapPin, Search, Smile, UserPlus, X } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useMessengerStore } from '@/stores/messenger';
import { facebookApi, facebookPagePicture, type FoundPage, type PostExtras } from '@/utils/facebookApi';
import { FEELINGS, plainText } from '@/utils/postExtras';

/** Ba nút Gắn thẻ, Cảm xúc, Vị trí của ô soạn bài và bảng chọn đi kèm. */
const props = defineProps<{
  /** Nick đang soạn, rỗng = đang soạn cho Trang */
  accountId?: string;
  /** Lý do chưa dùng được cảm xúc */
  feelingBlocked?: string;
  placeBlocked?: string;
}>();
const extras = defineModel<PostExtras>({ required: true });
/** Trang gắn thẻ bằng cách chèn "@Tên" vào chỗ con trỏ */
const emit = defineEmits<{ mention: [name: string] }>();

type Panel = 'tag' | 'feeling' | 'place';
const RECENT_KEY = 'telehub_facebook_places';

const fb = useFacebookStore();
const messenger = useMessengerStore();
const panel = ref<Panel | ''>('');
const q = ref('');
const found = ref<FoundPage[]>([]);
const note = ref('');
const searching = ref(false);
const searchRef = ref<HTMLInputElement | null>(null);
let turn = 0;

const TOOLS = [
  { id: 'tag', label: 'Gắn thẻ', icon: UserPlus, tone: 'text-blue-400' },
  { id: 'feeling', label: 'Cảm xúc', icon: Smile, tone: 'text-amber-400' },
  { id: 'place', label: 'Vị trí', icon: MapPin, tone: 'text-rose-400' },
] as const;

const active = computed<Record<Panel, boolean>>(() => ({
  tag: extras.value.tags.length > 0,
  feeling: Boolean(extras.value.feeling),
  place: Boolean(extras.value.place),
}));
const title = computed(
  () =>
    ({
      tag: props.accountId ? 'Gắn thẻ bạn bè' : 'Gắn thẻ Trang khác',
      feeling: 'Đang cảm thấy thế nào?',
      place: 'Đang ở đâu?',
      '': '',
    })[panel.value]
);
const blocked = computed(() => {
  if (fb.extrasOutdated) return 'Worker trên điện thoại chưa có phần này. Cài gói worker mới (v25) rồi mở lại.';
  if (panel.value === 'feeling') return props.feelingBlocked || '';
  if (panel.value === 'place') return props.placeBlocked || '';
  return '';
});

const match = (name: string) => plainText(name).includes(plainText(q.value.trim()));

function recentPlaces(): FoundPage[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
/** Mã phòng chat hai người của Messenger có sẵn mã Facebook của người kia */
const friends = computed<FoundPage[]>(() =>
  (messenger.chats[props.accountId || ''] || []).flatMap((c) => {
    const id = c.dm ? c.id.match(/^!(\d{5,25})\./)?.[1] : '';
    return id && id !== props.accountId ? [{ id, name: c.name, address: '' }] : [];
  })
);
const inboxOff = computed(
  () => Boolean(props.accountId) && !messenger.enabledIds.includes(props.accountId || '')
);
const rows = computed<FoundPage[]>(() => {
  const local =
    panel.value === 'place'
      ? recentPlaces()
      : props.accountId
        ? friends.value
        : fb.enabledPages.map((p) => ({ id: p.id, name: p.name, address: '' }));
  const all = [...local.filter((x) => match(x.name)), ...found.value];
  return all.filter((x, i) => all.findIndex((y) => y.id === x.id) === i);
});
const canSearch = computed(() => panel.value === 'place' || !props.accountId);

function open(next: Panel): void {
  panel.value = next;
  q.value = '';
  found.value = [];
  note.value = '';
  if (blocked.value) return;
  if (next === 'place') void search();
  void nextTick(() => searchRef.value?.focus());
}
async function search(): Promise<void> {
  if (!canSearch.value) return;
  const mine = ++turn;
  searching.value = true;
  note.value = '';
  try {
    const res = await facebookApi.findPages(q.value.trim(), panel.value === 'place');
    if (mine !== turn) return;
    found.value = res.items;
    note.value = res.note;
  } catch (err) {
    if (mine === turn) note.value = (err as Error).message;
  } finally {
    if (mine === turn) searching.value = false;
  }
}

function pick(item: FoundPage): void {
  const chosen = { id: item.id, name: item.name };
  if (panel.value === 'place') {
    extras.value = { ...extras.value, place: chosen };
    const recent = [item, ...recentPlaces().filter((x) => x.id !== item.id)].slice(0, 8);
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    panel.value = '';
    return;
  }
  const has = extras.value.tags.some((t) => t.id === item.id);
  if (props.accountId) {
    const others = extras.value.tags.filter((t) => t.id !== item.id);
    extras.value = { ...extras.value, tags: has ? others : [...others, chosen] };
    return;
  }
  if (!has) extras.value = { ...extras.value, tags: [...extras.value.tags, chosen] };
  panel.value = '';
  emit('mention', item.name);
}
function pickFeeling(id: string): void {
  extras.value = { ...extras.value, feeling: extras.value.feeling === id ? '' : id };
  panel.value = '';
}
const isPicked = (id: string): boolean =>
  panel.value === 'place'
    ? extras.value.place?.id === id
    : Boolean(props.accountId) && extras.value.tags.some((t) => t.id === id);
</script>

<template>
  <div class="flex items-center">
    <button
      v-for="t in TOOLS"
      :key="t.id"
      type="button"
      class="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-slate-800"
      :class="[t.tone, active[t.id] ? 'bg-slate-800' : '']"
      :title="t.label"
      :aria-label="t.label"
      @click="open(t.id)"
    >
      <component :is="t.icon" class="h-4.5 w-4.5" />
    </button>

    <Teleport to="body">
      <div
        v-if="panel"
        class="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-5"
        @click.self="panel = ''"
        @keydown.esc="panel = ''"
      >
        <section
          role="dialog"
          :aria-label="title"
          class="flex max-h-[80dvh] w-full max-w-md flex-col rounded-t-3xl border border-slate-700 bg-slate-900 text-sm text-slate-200 sm:rounded-3xl"
          style="padding-bottom: env(safe-area-inset-bottom)"
        >
          <header class="flex items-center justify-between gap-2 px-4 pt-4 pb-2">
            <h2 class="font-bold text-white">{{ title }}</h2>
            <button
              type="button"
              class="flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label="Đóng"
              @click="panel = ''"
            >
              <X class="h-4 w-4" />
            </button>
          </header>

          <p v-if="blocked" class="px-4 pt-2 pb-6 text-xs leading-relaxed text-amber-200">{{ blocked }}</p>

          <div v-else-if="panel === 'feeling'" class="grid grid-cols-2 gap-1 overflow-y-auto px-3 pb-4">
            <button
              v-for="f in FEELINGS"
              :key="f.id"
              type="button"
              class="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-medium transition"
              :class="extras.feeling === f.id ? 'bg-sky-500/20 text-white' : 'hover:bg-slate-800'"
              :aria-pressed="extras.feeling === f.id"
              @click="pickFeeling(f.id)"
            >
              <span class="text-lg leading-none">{{ f.emoji }}</span>{{ f.label }}
            </button>
          </div>

          <template v-else>
            <form class="flex gap-2 px-4 pb-2" @submit.prevent="search">
              <label
                class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3 focus-within:border-blue-500"
              >
                <Search class="h-4 w-4 shrink-0 text-slate-500" />
                <input
                  ref="searchRef"
                  v-model="q"
                  type="text"
                  :placeholder="canSearch ? 'Tên, link hoặc mã số của Trang' : 'Tìm tên...'"
                  :aria-label="canSearch ? 'Tìm Trang' : 'Tìm bạn bè'"
                  class="w-full min-w-0 bg-transparent py-2.5 text-base outline-none placeholder:text-slate-500 lg:text-xs"
                />
              </label>
              <button
                v-if="canSearch"
                type="submit"
                :disabled="searching || !q.trim()"
                class="flex w-14 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                <Loader2 v-if="searching" class="h-4 w-4 animate-spin" />
                <template v-else>Tìm</template>
              </button>
            </form>
            <p v-if="note" class="px-4 pb-2 text-xs text-amber-200">{{ note }}</p>
            <p v-if="panel === 'tag' && accountId" class="px-4 pb-2 text-[11px] text-slate-400">
              <template v-if="inboxOff">
                Danh sách lấy từ tin nhắn của nick, mà nick này chưa bật tin nhắn trong SUPER SONAI.
              </template>
              <template v-else>
                Lấy từ những người đã nhắn tin với nick. Facebook chỉ nhận người đang là bạn bè.
              </template>
            </p>

            <div class="min-h-24 flex-1 overflow-y-auto px-2 pb-3">
              <button
                v-for="x in rows"
                :key="x.id"
                type="button"
                class="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition"
                :class="isPicked(x.id) ? 'bg-sky-500/20' : 'hover:bg-slate-800'"
                :aria-pressed="isPicked(x.id)"
                @click="pick(x)"
              >
                <span
                  v-if="panel === 'place'"
                  class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-800 text-rose-400"
                  ><MapPin class="h-4 w-4"
                /></span>
                <FacebookAvatar
                  v-else
                  :src="accountId ? '' : facebookPagePicture(x.id)"
                  :name="x.name"
                  size="sm"
                />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-[13px] font-semibold text-slate-100">{{ x.name }}</span>
                  <span v-if="x.address" class="block truncate text-[11px] text-slate-400">{{ x.address }}</span>
                </span>
              </button>
              <p v-if="rows.length === 0 && !searching" class="px-4 py-6 text-center text-xs text-slate-400">
                {{
                  panel === 'place'
                    ? 'Các Trang của bạn chưa có địa chỉ. Dán link Trang của địa điểm vào ô trên.'
                    : 'Không có ai khớp.'
                }}
              </p>
            </div>
          </template>
        </section>
      </div>
    </Teleport>
  </div>
</template>
