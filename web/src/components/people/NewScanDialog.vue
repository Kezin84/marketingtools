<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Check,
  ChevronDown,
  Loader2,
  Newspaper,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  Users,
} from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import WaySwitch from '@/components/people/WaySwitch.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { normalizeGroupUrl, useGroupShareStore } from '@/stores/groupShare';
import { usePeopleStore } from '@/stores/people';
import { useToastStore } from '@/stores/toast';
import { facebookApi } from '@/utils/facebookApi';
import { foldText } from '@/utils/listChips';
import { PEOPLE_LIMITS, type PeopleWay, type PostWants } from '@/utils/peopleApi';

/** Quét mới: từ link bài viết hoặc từ nhóm mà nick đang ở trong. */
const emit = defineEmits<{ close: [] }>();
const store = usePeopleStore();
const personal = useFacebookPersonalStore();
const share = useGroupShareStore();
const toast = useToastStore();

const kind = ref('post');
const KINDS = [
  { id: 'post', label: 'Từ bài viết', icon: Newspaper },
  { id: 'group', label: 'Từ nhóm', icon: Users },
];

// ---- Nick ----
const NICK_KEY = 'telehub_people_scan_nick';
const saved = localStorage.getItem(NICK_KEY);
const nick = ref(
  personal.accounts.find((a) => a.id === saved)?.id ||
    personal.accounts.find((a) => a.status === 'live')?.id ||
    personal.accounts[0]?.id ||
    ''
);
watch(nick, (v) => localStorage.setItem(NICK_KEY, v));
const nickOpen = ref(false);
const way = ref<PeopleWay>('phone');
const trouble = computed(() => {
  const a = personal.accounts.find((x) => x.id === nick.value);
  if (!a || way.value === 'pc') return '';
  if (!a.hasCookie) return 'Nick này chưa có cookie nên điện thoại không quét được.';
  if (a.status === 'checkpoint') return 'Facebook đang đòi xác minh nick này.';
  if (a.status === 'expired') return 'Nick này đã bị đăng xuất.';
  return '';
});

// ---- Bài viết ----
const links = ref('');
const lines = computed(() => [
  ...new Set(
    links.value
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean)
  ),
]);
const badLines = computed(() =>
  lines.value.filter(
    (s) => !/^(?:https?:\/\/)?(?:[\w-]+\.)*(?:facebook\.com|fb\.watch|fb\.com)\/./i.test(s)
  )
);
const wants = ref<PostWants>({ comments: true, reactions: true, shares: true });
const WANTS = [
  { id: 'comments', label: 'Bình luận' },
  { id: 'reactions', label: 'Cảm xúc' },
  { id: 'shares', label: 'Chia sẻ' },
] as const;

// ---- Nhóm ----
const search = ref('');
const picked = ref<Array<{ url: string; name: string }>>([]);
const groups = computed(() => share.groups.filter((g) => g.accountIds?.includes(nick.value)));
const shown = computed(() => {
  const needle = foldText(search.value.trim());
  return groups.value.filter((g) => foldText(g.name).includes(needle));
});
const pasted = computed(() => normalizeGroupUrl(search.value));
/** Nhóm thêm bằng link, không nằm trong danh sách của nick */
const extra = computed(() =>
  picked.value.filter((p) => !groups.value.some((g) => g.url === p.url))
);
const isOn = (url: string): boolean => picked.value.some((g) => g.url === url);
function flip(g: { url: string; name: string }): void {
  picked.value = isOn(g.url)
    ? picked.value.filter((x) => x.url !== g.url)
    : [...picked.value, { url: g.url, name: g.name }];
}
function addLink(): void {
  if (!pasted.value) return;
  const known = share.groups.find((g) => g.url === pasted.value);
  if (!isOn(pasted.value)) flip({ url: pasted.value, name: known?.name || '' });
  search.value = '';
}
const slugOf = (url: string): string => url.split('/').filter(Boolean).pop() || url;
const loading = ref(false);
async function loadGroups(): Promise<void> {
  if (loading.value) return;
  loading.value = true;
  const id = nick.value;
  try {
    const found = await facebookApi.personalGroups(id);
    await share.importGroups(id, `Nick ${store.nickName(id)}`, found);
    toast.success(`Nick này đang ở trong ${found.groups.length} nhóm`);
    if (!found.complete) toast.info(`Có thể còn thiếu nhóm, dán link để thêm. ${found.note}`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    loading.value = false;
  }
}
const limit = ref<number | ''>(PEOPLE_LIMITS.people);
const limitOk = computed(
  () =>
    Number(limit.value) >= PEOPLE_LIMITS.minPeople && Number(limit.value) <= PEOPLE_LIMITS.maxPeople
);

// ---- Bắt đầu ----
const max = computed(() => (kind.value === 'group' ? PEOPLE_LIMITS.groups : PEOPLE_LIMITS.links));
const count = computed(() => (kind.value === 'group' ? picked.value.length : lines.value.length));
const problem = computed(() => {
  if (trouble.value) return trouble.value;
  if (count.value > max.value) {
    return `Mỗi lần quét tối đa ${max.value} ${kind.value === 'group' ? 'nhóm' : 'bài'}.`;
  }
  if (kind.value === 'post' && badLines.value.length) {
    return `Không phải link Facebook: ${badLines.value[0]!.slice(0, 60)}`;
  }
  if (kind.value === 'group' && !limitOk.value) {
    return `Số người mỗi nhóm từ ${PEOPLE_LIMITS.minPeople} tới ${PEOPLE_LIMITS.maxPeople}.`;
  }
  return '';
});
const ready = computed(
  () =>
    Boolean(nick.value) &&
    count.value > 0 &&
    !problem.value &&
    (kind.value === 'group' || Object.values(wants.value).some(Boolean))
);
const button = computed(() => {
  if (kind.value === 'group') return count.value ? `Quét ${count.value} nhóm` : 'Chọn nhóm để quét';
  return count.value > 1 ? `Quét ${count.value} bài` : 'Bắt đầu quét';
});
async function start(): Promise<void> {
  const made = await store.startScan({
    kind: kind.value === 'group' ? 'group' : 'post',
    nick: nick.value,
    way: way.value,
    sources: kind.value === 'group' ? picked.value : lines.value.map((url) => ({ url, name: '' })),
    wants: wants.value,
    limit: Number(limit.value) || PEOPLE_LIMITS.people,
  });
  if (made) emit('close');
}
</script>

<template>
  <PageDialog title="Quét mới" sub="Chỉ quét khi bạn bấm" wide @close="emit('close')">
    <div class="space-y-4">
      <SegTabs v-model="kind" :tabs="KINDS" label="Quét từ đâu" />

      <template v-if="kind === 'post'">
        <label class="block">
          <span class="mb-1.5 block font-semibold text-white"
            >Link bài viết, mỗi dòng một link</span
          >
          <textarea
            v-model="links"
            rows="3"
            class="field resize-y"
            placeholder="https://www.facebook.com/groups/.../posts/..."
          />
        </label>
        <div>
          <p class="mb-1.5 font-semibold text-white">Lấy ai</p>
          <div class="grid grid-cols-3 gap-2">
            <button
              v-for="w in WANTS"
              :key="w.id"
              type="button"
              role="checkbox"
              :aria-checked="wants[w.id]"
              class="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl px-3 font-semibold text-white max-sm:gap-1.5 max-sm:px-2 max-sm:text-[13px]"
              :class="wants[w.id] ? 'bg-(--chat-own)/60' : 'bg-[#0e1621]'"
              @click="wants[w.id] = !wants[w.id]"
            >
              <span
                class="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full"
                :class="wants[w.id] ? 'bg-(--chat-main) text-white' : 'border-2 border-white/25'"
                ><Check v-if="wants[w.id]" class="h-3.5 w-3.5"
              /></span>
              {{ w.label }}
            </button>
          </div>
          <p v-if="wants.shares" class="mt-1.5 text-[13px] text-[#93a3b4]">
            Facebook chỉ cho thấy những người chia sẻ công khai.
          </p>
        </div>
      </template>

      <div>
        <p class="mb-1.5 font-semibold text-white">Quét bằng nick</p>
        <div class="overflow-hidden rounded-xl bg-[#0e1621]">
          <button
            type="button"
            class="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left hover:bg-white/5"
            :aria-expanded="nickOpen"
            @click="nickOpen = !nickOpen"
          >
            <MessengerNickAvatar :id="nick" size="sm" />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-semibold text-white">{{
                store.nickName(nick)
              }}</span>
              <span class="block truncate text-[13px] text-[#93a3b4]">{{
                kind === 'group' ? 'Phải ở trong nhóm muốn quét' : 'Phải xem được bài viết đó'
              }}</span>
            </span>
            <ChevronDown
              class="h-4.5 w-4.5 shrink-0 text-[#93a3b4] transition"
              :class="nickOpen ? 'rotate-180' : ''"
            />
          </button>
          <div
            v-if="nickOpen"
            role="listbox"
            aria-label="Chọn nick"
            class="max-h-56 overflow-y-auto border-t border-white/8 p-1.5"
          >
            <button
              v-for="a in personal.accounts"
              :key="a.id"
              type="button"
              role="option"
              :aria-selected="a.id === nick"
              class="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-white/5"
              @click="
                nick = a.id;
                nickOpen = false;
              "
            >
              <MessengerNickAvatar :id="a.id" size="sm" />
              <span class="min-w-0 flex-1 truncate font-semibold text-white">{{
                store.nickName(a.id)
              }}</span>
              <Check v-if="a.id === nick" class="h-4 w-4 text-(--chat-tick)" />
            </button>
          </div>
        </div>
      </div>

      <template v-if="kind === 'group'">
        <div>
          <div class="mb-1.5 flex items-center gap-2">
            <p class="flex-1 font-semibold text-white">Chọn nhóm</p>
            <button
              type="button"
              class="flex cursor-pointer items-center gap-1.5 text-[13px] font-semibold text-(--chat-tick) disabled:opacity-50"
              :disabled="loading"
              @click="loadGroups"
            >
              <RefreshCw class="h-3.5 w-3.5" :class="loading ? 'animate-spin' : ''" />
              {{ loading ? 'Đang lấy' : 'Lấy nhóm của nick này' }}
            </button>
          </div>
          <div class="rounded-xl bg-[#0e1621] p-2">
            <label
              class="flex h-9.5 items-center gap-2.5 rounded-full bg-white/6 px-3.5 ring-(--chat-accent) focus-within:ring-1"
            >
              <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
              <input
                v-model="search"
                type="text"
                placeholder="Tìm nhóm hoặc dán link nhóm"
                aria-label="Tìm nhóm hoặc dán link nhóm"
                class="w-full min-w-0 bg-transparent text-base text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-[13.5px]"
                @keydown.enter.prevent="addLink"
              />
            </label>
            <div class="mt-1.5 max-h-60 space-y-0.5 overflow-y-auto">
              <button
                v-if="pasted"
                type="button"
                class="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left font-semibold text-(--chat-tick) hover:bg-white/5"
                @click="addLink"
              >
                <Plus class="h-5.5 w-5.5 shrink-0" />
                <span class="min-w-0 truncate">Thêm nhóm {{ slugOf(pasted) }}</span>
              </button>
              <button
                v-for="g in pasted ? extra : [...extra, ...shown]"
                :key="g.url"
                type="button"
                role="checkbox"
                :aria-checked="isOn(g.url)"
                class="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-white/5"
                @click="flip(g)"
              >
                <span
                  class="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full"
                  :class="isOn(g.url) ? 'bg-(--chat-main) text-white' : 'border-2 border-white/25'"
                  ><Check v-if="isOn(g.url)" class="h-3.5 w-3.5"
                /></span>
                <FacebookAvatar :name="g.name || slugOf(g.url)" size="sm" />
                <span class="min-w-0 flex-1 truncate font-semibold text-white">{{
                  g.name || slugOf(g.url)
                }}</span>
              </button>
              <p
                v-if="!pasted && !shown.length && !extra.length"
                class="px-3 py-5 text-center text-[13px] text-[#93a3b4]"
              >
                {{
                  groups.length
                    ? 'Không có nhóm nào khớp.'
                    : 'Chưa có danh sách nhóm của nick này. Bấm Lấy nhóm của nick này, hoặc dán link nhóm vào ô trên.'
                }}
              </p>
            </div>
          </div>
        </div>
        <label class="flex items-center gap-3">
          <span class="min-w-0 flex-1">
            <span class="block font-semibold text-white">Lấy tối đa mỗi nhóm</span>
            <span class="block text-[13px] text-[#93a3b4]"
              >Nhóm đông Facebook không cho xem hết</span
            >
          </span>
          <input
            v-model.number="limit"
            type="number"
            class="field !w-22 text-center tabular-nums"
            :min="PEOPLE_LIMITS.minPeople"
            :max="PEOPLE_LIMITS.maxPeople"
            step="100"
          />
        </label>
      </template>

      <WaySwitch v-model="way" />
    </div>
    <template #foot>
      <p v-if="problem" role="alert" class="mb-2.5 text-[13px] text-[#ffc857]">{{ problem }}</p>
      <button
        type="button"
        class="pbtn is-main w-full"
        :disabled="!ready || store.acting"
        @click="start"
      >
        <Loader2 v-if="store.acting" class="h-4 w-4 animate-spin" />
        <ScanSearch v-else class="h-4 w-4" /> {{ button }}
      </button>
    </template>
  </PageDialog>
</template>
