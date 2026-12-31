<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ArrowLeft,
  Check,
  Contact,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Square,
  Trash2,
  UserPlus,
} from 'lucide-vue-next';
import WordChips from '@/components/browser/WordChips.vue';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import InvitePick from '@/components/people/InvitePick.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePeopleStore } from '@/stores/people';
import { timeAgo } from '@/utils/clock';
import { splitWords } from '@/utils/pcSteps';
import { foldText } from '@/utils/listChips';
import type { MoreItem } from '@/utils/moreMenu';
import type { FoundPerson, PersonFrom } from '@/utils/peopleApi';
import { BADGE, FROM_ICONS, hasWord, personBadge, personLine } from '@/utils/peopleLook';
import { usePeopleSave } from '@/utils/peopleSave';
import { shortClock } from '@/utils/restTime';

/** Kết quả một lần quét: lọc, tick chọn người, đưa vào hàng chờ kết bạn. */
defineEmits<{ back: [] }>();
const PAGE = 200;
const store = usePeopleStore();
const confirm = useConfirmStore();
const { saveCustomers, saving, downloadPeople } = usePeopleSave();

const scan = computed(() => store.opened!);
const live = computed(() => ['running', 'waiting'].includes(scan.value.state));
const people = computed(() => store.detail?.people || []);

// ---- Lọc ----
const from = ref<'all' | PersonFrom>('all');
const search = ref('');
const showHidden = ref(false);
const shownCount = ref(PAGE);
const words = computed(() => splitWords(store.words));
const hasComments = computed(() => people.value.some((p) => p.from.includes('comment')));
watch(
  () => scan.value.id,
  () => {
    from.value = 'all';
    search.value = '';
    showHidden.value = false;
  }
);
watch([from, search, showHidden, words, () => scan.value.id], () => (shownCount.value = PAGE));

const useWords = computed(
  () => hasComments.value && (from.value === 'all' || from.value === 'comment')
);
/** Bạn bè, quản trị viên: không mời được nên mặc định ẩn */
const isHidden = (p: FoundPerson): boolean => p.relation === 'friends' || p.admin;
const hiddenCount = computed(() => people.value.filter(isHidden).length);
const seen = computed(() =>
  showHidden.value ? people.value : people.value.filter((p) => !isHidden(p))
);
const tabs = computed(() => {
  const count = (f: PersonFrom): number => seen.value.filter((p) => p.from.includes(f)).length;
  return [
    { id: 'all' as const, label: 'Tất cả', count: seen.value.length },
    ...(
      [
        ['comment', 'Bình luận'],
        ['reaction', 'Cảm xúc'],
        ['share', 'Chia sẻ'],
      ] as const
    )
      .map(([id, label]) => ({ id, label, count: count(id) }))
      .filter((t) => t.count),
  ];
});
const matched = computed(() => {
  const needle = foldText(search.value.trim());
  const ok = hasWord(useWords.value ? words.value : []);
  return seen.value.filter(
    (p) =>
      (from.value === 'all' || p.from.includes(from.value)) &&
      (!useWords.value || !words.value.length || (p.text && ok(p.text))) &&
      (!needle || foldText(p.name).includes(needle) || p.uid === needle)
  );
});

// ---- Tick chọn ----
const free = computed(() => matched.value.filter(store.canInvite));
const allOn = computed(
  () => free.value.length > 0 && free.value.every((p) => store.picked.has(p.uid))
);
const chosen = computed(() => store.pickedPeople);
const toggleAll = (): void =>
  store.flip(
    free.value.map((p) => p.uid),
    !allOn.value
  );
const toggle = (p: FoundPerson): void => {
  if (store.canInvite(p)) store.flip([p.uid], !store.picked.has(p.uid));
};

// ---- Đầu trang ----
const sub = computed(() => {
  const s = scan.value;
  const by = `${s.way === 'pc' ? 'Quét bằng Trình duyệt ảo, nick' : 'Quét bằng nick'} ${store.nickName(s.nick)}`;
  if (s.state === 'running') return `${s.step || 'Đang quét'}, được ${s.count} người`;
  return s.finishedAt ? `${by}, lúc ${shortClock(s.finishedAt)}` : by;
});
const renaming = ref(false);
const newTitle = ref('');
const menu = computed<MoreItem[]>(() => [
  ...(scan.value.sources.length === 1
    ? [
        {
          label: scan.value.kind === 'group' ? 'Mở nhóm trên Facebook' : 'Mở bài trên Facebook',
          icon: ExternalLink,
          run: () => void window.open(scan.value.sources[0]!.url, '_blank', 'noopener'),
        },
      ]
    : []),
  {
    label: 'Đổi tên',
    icon: Pencil,
    run: () => {
      newTitle.value = scan.value.title;
      renaming.value = true;
    },
  },
  { label: 'Xoá lần quét này', icon: Trash2, run: () => void remove() },
]);
async function rename(): Promise<void> {
  const title = newTitle.value.trim();
  if (title && (await store.controlScan(scan.value.id, 'rename', title))) renaming.value = false;
}
async function remove(): Promise<void> {
  const ok = await confirm.ask({
    title: `Xoá "${scan.value.title}"?`,
    message: 'Danh sách người quét được sẽ mất. Người đã đưa vào hàng chờ kết bạn vẫn giữ nguyên.',
    confirmText: 'Xoá',
    variant: 'danger',
  });
  if (ok) await store.controlScan(scan.value.id, 'delete');
}

// ---- Cuối danh sách ----
const inviteOpen = ref(false);
async function invite(): Promise<void> {
  const done = await store.invite(chosen.value, store.pickedNicks, scan.value.title);
  if (!done) return;
  store.flip([...store.picked], false);
  inviteOpen.value = false;
}
const ready = computed(() => chosen.value.length > 0 && store.pickedNicks.length > 0);
const download = (): void =>
  downloadPeople(scan.value.title, chosen.value.length ? chosen.value : matched.value);
</script>

<template>
  <div class="flex min-h-0 min-w-0 flex-1">
    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <div class="shrink-0 border-b border-black/30 bg-[#17212b] px-4 pt-3 pb-3 max-lg:px-3">
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="icon-btn -ml-1.5 lg:hidden"
            aria-label="Quay lại danh sách"
            @click="$emit('back')"
          >
            <ArrowLeft class="h-5 w-5" />
          </button>
          <div class="min-w-0 flex-1">
            <h2 class="truncate text-[15.5px] leading-snug font-bold text-white">
              {{ scan.title }}
            </h2>
            <p class="truncate text-xs text-[#93a3b4]">{{ sub }}</p>
          </div>
          <button
            type="button"
            class="pbtn max-lg:!px-3"
            :disabled="store.acting"
            :aria-label="live ? 'Dừng quét' : 'Quét lại'"
            @click="store.controlScan(scan.id, live ? 'stop' : 'again')"
          >
            <component :is="live ? Square : RefreshCw" class="h-4 w-4" />
            <span class="max-lg:hidden">{{ live ? 'Dừng' : 'Quét lại' }}</span>
          </button>
          <MoreMenu :items="menu" label="Thêm" />
        </div>
        <template v-if="people.length">
          <div
            class="-mx-1 mt-2.5 flex items-center gap-1.5 overflow-x-auto px-1 [scrollbar-width:none]"
          >
            <button
              v-for="t in tabs"
              :key="t.id"
              type="button"
              class="chip"
              :class="from === t.id ? 'is-on' : ''"
              :aria-pressed="from === t.id"
              @click="from = t.id"
            >
              {{ t.label }} <span class="tabular-nums opacity-75">{{ t.count }}</span>
            </button>
            <label
              class="flex h-[30px] min-w-36 flex-1 items-center gap-2 rounded-full bg-[#0e1621] px-3 ring-(--chat-accent) focus-within:ring-1 max-lg:h-9 lg:max-w-56"
            >
              <Search class="h-3.5 w-3.5 shrink-0 text-[#7f8fa0]" />
              <input
                v-model="search"
                type="search"
                placeholder="Tìm tên"
                aria-label="Tìm tên"
                class="w-full min-w-0 bg-transparent text-base text-slate-100 outline-none placeholder:text-[#7f8fa0] lg:text-[13px] [&::-webkit-search-cancel-button]:hidden"
              />
            </label>
          </div>
          <div v-if="useWords" class="mt-2.5 flex flex-wrap items-center gap-2 text-[13px]">
            <span class="font-semibold text-white">Bình luận có chữ</span>
            <WordChips v-model="store.words" tone="good" label="Bình luận có chữ" />
          </div>
        </template>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto bg-[#0e1621] p-2 text-sm lg:p-2.5">
        <p
          v-if="scan.error"
          role="alert"
          class="mb-2 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[#ffb4a8]"
        >
          {{ scan.error }}
        </p>
        <p
          v-if="scan.state === 'waiting' && scan.offline"
          class="mb-2 rounded-xl bg-[#8a5d10]/25 px-3 py-2.5 text-[#ffd685]"
        >
          {{ scan.offline }}. Mở lên là tự quét tiếp.
        </p>
        <p
          v-if="scan.hidden || scan.notes.length"
          class="mb-1 px-2.5 pt-1 text-[13px] leading-relaxed text-[#93a3b4]"
        >
          <template v-if="scan.hidden"
            >Có {{ scan.hidden }} người dùng tên ẩn danh nên không mời được.
          </template>
          {{ scan.notes.join(' ') }}
        </p>

        <p v-if="store.detailError && !people.length" class="py-14 text-center text-[#ffb4a8]">
          {{ store.detailError }}
          <button type="button" class="pbtn mx-auto mt-3 !flex" @click="store.loadDetail()">
            Thử lại
          </button>
        </p>
        <p v-else-if="!store.detail" class="py-16 text-center">
          <Loader2 class="mx-auto h-6 w-6 animate-spin text-(--chat-tick)" />
        </p>
        <p v-else-if="!people.length" class="py-16 text-center text-[#93a3b4]">
          <template v-if="live">
            <Loader2 class="mx-auto mb-3 h-6 w-6 animate-spin text-(--chat-tick)" />
            {{ scan.step || 'Đang chờ tới lượt' }}
          </template>
          <template v-else>Lần quét này không lấy được ai.</template>
        </p>
        <template v-else>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 text-[13px]">
            <button
              type="button"
              role="checkbox"
              :aria-checked="allOn"
              class="flex cursor-pointer items-center gap-3 text-[#b7c4d1] hover:text-white disabled:cursor-default disabled:opacity-45"
              :disabled="!free.length"
              @click="toggleAll"
            >
              <span
                class="flex h-5.5 w-5.5 items-center justify-center rounded-full"
                :class="allOn ? 'bg-(--chat-main) text-white' : 'border-2 border-white/25'"
                ><Check v-if="allOn" class="h-3.5 w-3.5"
              /></span>
              Chọn hết {{ free.length }} người chưa mời
            </button>
            <button
              v-if="hiddenCount"
              type="button"
              class="ml-auto flex cursor-pointer items-center gap-1.5 text-[#93a3b4] hover:text-white"
              @click="showHidden = !showHidden"
            >
              <component :is="showHidden ? Eye : EyeOff" class="h-3.5 w-3.5" />
              {{ showHidden ? 'Đang hiện' : 'Đã ẩn' }} {{ hiddenCount }} người là bạn hoặc quản trị
              viên
            </button>
          </div>
          <p v-if="!matched.length" class="py-14 text-center text-[#93a3b4]">Không có ai khớp.</p>
          <div
            v-for="p in matched.slice(0, shownCount)"
            :key="p.uid"
            role="checkbox"
            :tabindex="store.canInvite(p) ? 0 : -1"
            :aria-checked="store.picked.has(p.uid)"
            :aria-disabled="!store.canInvite(p)"
            :aria-label="p.name"
            class="mb-0.5 flex items-center gap-3 rounded-xl px-2.5 py-2"
            :class="[
              store.canInvite(p) ? 'cursor-pointer' : '',
              store.picked.has(p.uid) && store.canInvite(p)
                ? 'bg-(--chat-own)/45'
                : store.canInvite(p)
                  ? 'hover:bg-white/5'
                  : '',
            ]"
            style="content-visibility: auto; contain-intrinsic-size: auto 58px"
            @click="toggle(p)"
            @keydown.space.self.prevent="toggle(p)"
            @keydown.enter.self.prevent="toggle(p)"
          >
            <span
              class="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full"
              :class="
                !store.canInvite(p)
                  ? 'opacity-0'
                  : store.picked.has(p.uid)
                    ? 'bg-(--chat-main) text-white'
                    : 'border-2 border-white/25'
              "
              ><Check v-if="store.picked.has(p.uid)" class="h-3.5 w-3.5"
            /></span>
            <span class="relative shrink-0">
              <FacebookAvatar :src="p.avatar" :name="p.name" />
              <span
                v-if="p.from[0] && p.from[0] !== 'member'"
                class="absolute -right-1 -bottom-1 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-[#17212b]"
              >
                <component
                  :is="FROM_ICONS[p.from[0]].icon"
                  class="h-3 w-3"
                  :class="FROM_ICONS[p.from[0]].color"
                />
              </span>
            </span>
            <span class="min-w-0 flex-1">
              <span class="block truncate font-semibold text-white">{{ p.name || p.uid }}</span>
              <span
                class="block truncate text-[13px]"
                :class="p.text ? 'text-slate-200' : 'text-[#93a3b4]'"
                :title="p.text"
                >{{ personLine(p) }}</span
              >
            </span>
            <span
              v-if="p.at"
              class="shrink-0 text-[13px] text-[#93a3b4] tabular-nums max-xl:hidden"
              >{{ timeAgo(p.at) }}</span
            >
            <span
              v-for="b in [personBadge(p, store.states.get(p.uid)?.state)]"
              :key="b.label"
              class="shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold"
              :class="[BADGE[b.tone], b.label === 'Chưa mời' ? 'max-lg:hidden' : '']"
              :title="
                store.states.get(p.uid)
                  ? `Nick ${store.nickName(store.states.get(p.uid)!.nick)}`
                  : undefined
              "
              >{{ b.label }}</span
            >
            <a
              :href="p.url"
              target="_blank"
              rel="noopener noreferrer"
              class="icon-btn max-lg:hidden"
              title="Xem trang cá nhân trên Facebook"
              :aria-label="`Xem trang cá nhân của ${p.name}`"
              @click.stop
            >
              <ExternalLink class="h-4 w-4" />
            </a>
          </div>
          <button
            v-if="matched.length > shownCount"
            type="button"
            class="pbtn mx-auto my-2 !flex"
            @click="shownCount += PAGE"
          >
            Hiện thêm, còn {{ (matched.length - shownCount).toLocaleString('vi-VN') }} người
          </button>
        </template>
      </div>

      <footer
        v-if="people.length"
        class="flex shrink-0 items-center gap-1.5 border-t border-black/30 bg-[#17212b] px-3 py-2.5 pb-[calc(10px+env(safe-area-inset-bottom))] xl:hidden"
      >
        <p class="min-w-0 flex-1 truncate font-semibold text-white">
          {{ chosen.length ? `Đã chọn ${chosen.length}` : 'Chưa chọn ai' }}
        </p>
        <button
          type="button"
          class="icon-btn"
          title="Lưu khách"
          aria-label="Lưu khách"
          :disabled="!chosen.length || saving"
          @click="saveCustomers(chosen, scan)"
        >
          <Loader2 v-if="saving" class="h-5 w-5 animate-spin" />
          <Contact v-else class="h-5 w-5" />
        </button>
        <button
          type="button"
          class="icon-btn"
          title="Tải Excel"
          aria-label="Tải Excel"
          @click="download"
        >
          <Download class="h-5 w-5" />
        </button>
        <button
          type="button"
          class="pbtn is-main"
          :disabled="!chosen.length"
          @click="inviteOpen = true"
        >
          <UserPlus class="h-4 w-4" /> Mời kết bạn
        </button>
      </footer>
    </div>

    <aside
      v-if="people.length"
      aria-label="Mời kết bạn"
      class="flex w-[290px] shrink-0 flex-col border-l border-black/30 bg-[#17212b] text-sm max-xl:hidden"
    >
      <div class="min-h-0 flex-1 overflow-y-auto p-4">
        <h3 class="mb-3 text-[15px] font-bold text-white">
          {{ chosen.length ? `Đã chọn ${chosen.length} người` : 'Chưa chọn ai' }}
        </h3>
        <InvitePick :count="chosen.length" />
      </div>
      <div class="shrink-0 space-y-2 p-4 pt-2">
        <button
          type="button"
          class="pbtn is-main w-full"
          :disabled="!ready || store.acting"
          @click="invite"
        >
          <Loader2 v-if="store.acting" class="h-4 w-4 animate-spin" />
          <UserPlus v-else class="h-4 w-4" />
          {{ chosen.length ? `Đưa ${chosen.length} người vào hàng chờ` : 'Đưa vào hàng chờ' }}
        </button>
        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            class="pbtn !px-2"
            :disabled="!chosen.length || saving"
            title="Lưu những người đã chọn vào mục Khách hàng"
            @click="saveCustomers(chosen, scan)"
          >
            <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
            <Contact v-else class="h-4 w-4" /> Lưu khách
          </button>
          <button type="button" class="pbtn !px-2" @click="download">
            <Download class="h-4 w-4" /> Tải Excel
          </button>
        </div>
      </div>
    </aside>

    <PageDialog
      v-if="inviteOpen"
      :title="`Mời ${chosen.length} người kết bạn`"
      @close="inviteOpen = false"
    >
      <InvitePick :count="chosen.length" />
      <template #foot>
        <button
          type="button"
          class="pbtn is-main w-full"
          :disabled="!ready || store.acting"
          @click="invite"
        >
          <Loader2 v-if="store.acting" class="h-4 w-4 animate-spin" />
          <UserPlus v-else class="h-4 w-4" /> Đưa {{ chosen.length }} người vào hàng chờ
        </button>
      </template>
    </PageDialog>
    <PageDialog v-if="renaming" title="Đổi tên lần quét" @close="renaming = false">
      <input
        v-model="newTitle"
        type="text"
        class="field"
        maxlength="80"
        aria-label="Tên lần quét"
        @keydown.enter="rename"
      />
      <template #foot>
        <button
          type="button"
          class="pbtn is-main w-full"
          :disabled="!newTitle.trim() || store.acting"
          @click="rename"
        >
          Lưu
        </button>
      </template>
    </PageDialog>
  </div>
</template>
