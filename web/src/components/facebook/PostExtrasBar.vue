<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { Loader2, MapPin, SmilePlus, UserPlus } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useMessengerStore } from '@/stores/messenger';
import {
  facebookApi,
  facebookPagePicture,
  type FoundPage,
  type PostExtras,
} from '@/utils/facebookApi';
import { FEELINGS, plainText } from '@/utils/postExtras';

/** Ba nút Gắn thẻ, Cảm xúc, Vị trí của ô soạn bài và bảng chọn đi kèm. */
const props = defineProps<{
  /** Có đăng lên Trang */
  pages: boolean;
  /** Các nick cũng đăng bài này */
  nicks: Array<{ id: string; name: string }>;
  /** Lý do chưa dùng được cảm xúc */
  feelingBlocked?: string;
  placeBlocked?: string;
}>();
const extras = defineModel<PostExtras>({ required: true });
/** Bạn bè được gắn thẻ của từng nick */
const friendTags = defineModel<Record<string, PostExtras['tags']>>('friends', { required: true });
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

/** Gắn thẻ cho bài của Trang (rỗng) hay của nick nào */
const who = ref('');
const whos = computed(() => [
  ...(props.pages || !props.nicks.length ? [{ id: '', name: 'Bài của Trang' }] : []),
  ...props.nicks,
]);
const accountId = computed(() => (panel.value === 'tag' ? who.value : ''));
const mine = computed(() => friendTags.value[accountId.value] || []);

const TOOLS = [
  { id: 'tag', label: 'Gắn thẻ', icon: UserPlus },
  { id: 'feeling', label: 'Cảm xúc', icon: SmilePlus },
  { id: 'place', label: 'Vị trí', icon: MapPin },
] as const;

const active = computed<Record<Panel, boolean>>(() => ({
  tag:
    (props.pages && extras.value.tags.length > 0) ||
    props.nicks.some((n) => friendTags.value[n.id]?.length),
  feeling: Boolean(extras.value.feeling),
  place: Boolean(extras.value.place),
}));
const title = computed(
  () =>
    ({
      tag: accountId.value ? 'Gắn thẻ bạn bè' : 'Gắn thẻ Trang khác',
      feeling: 'Đang cảm thấy thế nào?',
      place: 'Đang ở đâu?',
      '': '',
    })[panel.value]
);
const blocked = computed(() => {
  if (fb.extrasOutdated) return 'Điện thoại chưa có phần này. Cài gói cập nhật mới rồi mở lại.';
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
  (messenger.chats[accountId.value] || []).flatMap((c) => {
    const id = c.dm ? c.id.match(/^!(\d{5,25})\./)?.[1] : '';
    return id && id !== accountId.value ? [{ id, name: c.name, address: '' }] : [];
  })
);
const inboxOff = computed(
  () => Boolean(accountId.value) && !messenger.enabledIds.includes(accountId.value)
);
const rows = computed<FoundPage[]>(() => {
  const local =
    panel.value === 'place'
      ? recentPlaces()
      : accountId.value
        ? friends.value
        : fb.enabledPages.map((p) => ({ id: p.id, name: p.name, address: '' }));
  const all = [...local.filter((x) => match(x.name)), ...found.value];
  return all.filter((x, i) => all.findIndex((y) => y.id === x.id) === i);
});
const canSearch = computed(() => panel.value === 'place' || !accountId.value);

function open(next: Panel, forWho = whos.value[0]!.id): void {
  panel.value = next;
  who.value = forWho;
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
  if (accountId.value) {
    const others = mine.value.filter((t) => t.id !== item.id);
    friendTags.value = {
      ...friendTags.value,
      [accountId.value]: others.length < mine.value.length ? others : [...others, chosen],
    };
    return;
  }
  if (!extras.value.tags.some((t) => t.id === item.id))
    extras.value = { ...extras.value, tags: [...extras.value.tags, chosen] };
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
    : Boolean(accountId.value) && mine.value.some((t) => t.id === id);
</script>

<template>
  <div class="contents">
    <button
      v-for="t in TOOLS"
      :key="t.id"
      type="button"
      class="chip"
      :class="active[t.id] ? 'is-on' : ''"
      @click="open(t.id)"
    >
      <component :is="t.icon" class="h-3.5 w-3.5" /> {{ t.label }}
    </button>

    <PageDialog v-if="panel" :title="title" @close="panel = ''">
      <p v-if="blocked" class="text-[#ffd685]">{{ blocked }}</p>
      <div v-else-if="panel === 'feeling'" class="grid grid-cols-2 gap-1">
        <button
          v-for="f in FEELINGS"
          :key="f.id"
          type="button"
          class="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-left font-medium transition"
          :class="extras.feeling === f.id ? 'bg-(--chat-own) text-white' : 'hover:bg-white/6'"
          :aria-pressed="extras.feeling === f.id"
          @click="pickFeeling(f.id)"
        >
          <span class="text-lg leading-none">{{ f.emoji }}</span>{{ f.label }}
        </button>
      </div>
      <template v-else>
        <div v-if="panel === 'tag' && whos.length > 1" class="mb-3 flex flex-wrap gap-1.5">
          <button
            v-for="w in whos"
            :key="w.id"
            type="button"
            class="chip"
            :class="who === w.id ? 'is-on' : ''"
            :aria-pressed="who === w.id"
            @click="open('tag', w.id)"
          >
            {{ w.name }}
          </button>
        </div>
        <form class="flex gap-2" @submit.prevent="search">
          <input
            ref="searchRef"
            v-model="q"
            type="text"
            :placeholder="canSearch ? 'Tên, link hoặc mã số của Trang' : 'Tìm tên'"
            :aria-label="canSearch ? 'Tìm Trang' : 'Tìm bạn bè'"
            class="field min-w-0 flex-1"
          />
          <button
            v-if="canSearch"
            type="submit"
            class="pbtn is-main w-16"
            :disabled="searching || !q.trim()"
          >
            <Loader2 v-if="searching" class="h-4 w-4 animate-spin" />
            <template v-else>Tìm</template>
          </button>
        </form>
        <p v-if="note" class="mt-2.5 text-[13px] text-[#ffd685]">{{ note }}</p>
        <p v-if="panel === 'tag' && accountId" class="mt-2.5 text-[13px] text-[#93a3b4]">
          {{
            inboxOff
              ? 'Danh sách lấy từ tin nhắn của nick, mà nick này chưa bật tin nhắn trong SUPER SONAI.'
              : 'Lấy từ những người đã nhắn tin với nick. Facebook chỉ nhận người đang là bạn bè.'
          }}
        </p>
        <div class="-mx-2 mt-2.5 min-h-24">
          <button
            v-for="x in rows"
            :key="x.id"
            type="button"
            class="flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-left transition"
            :class="isPicked(x.id) ? 'bg-(--chat-own) text-white' : 'hover:bg-white/6'"
            :aria-pressed="isPicked(x.id)"
            @click="pick(x)"
          >
            <span
              v-if="panel === 'place'"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/8"
              ><MapPin class="h-4 w-4"
            /></span>
            <FacebookAvatar
              v-else
              :src="accountId ? '' : facebookPagePicture(x.id)"
              :name="x.name"
              size="sm"
            />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-semibold text-white">{{ x.name }}</span>
              <span v-if="x.address" class="block truncate text-[13px] opacity-75">{{
                x.address
              }}</span>
            </span>
          </button>
          <p v-if="!rows.length && !searching" class="px-4 py-6 text-center text-[#93a3b4]">
            {{
              panel === 'place'
                ? 'Các Trang của mình chưa có địa chỉ. Dán link Trang của địa điểm vào ô trên.'
                : 'Không có ai khớp.'
            }}
          </p>
        </div>
      </template>
    </PageDialog>
  </div>
</template>
