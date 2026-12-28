<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Layers, ListTodo, Plus, Search, UserRound, X } from 'lucide-vue-next';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import NewsBell from '@/components/layout/NewsBell.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import PageWide from '@/components/page/PageWide.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import TodoCard from '@/components/todo/TodoCard.vue';
import TodoNickPick from '@/components/todo/TodoNickPick.vue';
import { useCrmStore } from '@/stores/crm';
import { useLayoutStore } from '@/stores/layout';
import { useOrdersStore } from '@/stores/orders';
import {
  useTodosStore,
  type TodoColumn,
  type TodoInput,
  type TodoItem,
  type TodoKind,
} from '@/stores/todos';
import { platformTabOf, type CrmPlatform } from '@/utils/crmTarget';
import { khoKey, type KhoNick } from '@/utils/kho';
import { foldText } from '@/utils/listChips';
import { useNoPlatformBar } from '@/utils/noPlatformBar';
import type { PlatformTab } from '@/utils/platform';
import { TODO_COLUMNS, TODO_KINDS } from '@/utils/todoLook';

/** Việc tự ghi, hẹn nhắc khách và đơn phải giao, xếp theo ba cột. */

/** Cột dài thì hiện dần, vẽ hết một lúc sẽ giật */
const STEP = 40;

const store = useTodosStore();
const crm = useCrmStore();
const orders = useOrdersStore();
const layout = useLayoutStore();
const route = useRoute();
const router = useRouter();
useNoPlatformBar();
onMounted(() => {
  void store.load();
  void orders.load();
  void crm.refreshState(Object.keys(crm.customers).length === 0);
});

/* Lọc */
const search = ref('');
const kind = ref<TodoKind | ''>('');
/** Rỗng = mọi nơi, "chung" = việc không của nick nào */
const place = ref<PlatformTab | 'chung' | ''>('');
const nick = ref<KhoNick | null>(null);
const PLACES: Array<{ id: PlatformTab; label: string }> = [
  { id: 'telegram', label: 'Telegram' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'zalo', label: 'Zalo' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'threads', label: 'Threads' },
  { id: 'whatsapp', label: 'WhatsApp' },
];
const KINDS = Object.entries(TODO_KINDS) as Array<[TodoKind, (typeof TODO_KINDS)[TodoKind]]>;
function setPlace(id: typeof place.value): void {
  place.value = place.value === id ? '' : id;
  nick.value = null;
}
function setNick(n: KhoNick | null): void {
  nick.value = n;
  place.value = n ? platformTabOf(n.platform) : '';
}
const tabOf = (p: CrmPlatform | ''): PlatformTab | '' => (p ? platformTabOf(p) : '');

const matched = computed(() => {
  const words = foldText(search.value).split(/\s+/).filter(Boolean);
  return store.items.filter((i) => {
    if (place.value === 'chung' ? i.platform : place.value && tabOf(i.platform) !== place.value) {
      return false;
    }
    if (nick.value && (i.platform !== nick.value.platform || i.accountId !== nick.value.id)) {
      return false;
    }
    if (!words.length) return true;
    const hay = foldText(
      `${i.title} ${i.whoName} ${i.nick} ${i.todo?.note || ''} ${i.todo?.steps.map((s) => s.text).join(' ') || ''} ${i.order?.address || ''} ${i.order?.phone || ''}`
    );
    return words.every((w) => hay.includes(w));
  });
});
const waiting = (list: TodoItem[]): TodoItem[] => list.filter((i) => i.column !== 'done');
const countOf = (k: TodoKind | ''): number =>
  waiting(matched.value).filter((i) => !k || i.kind === k).length;

const limits = ref<Record<string, number>>({});
const columns = computed(() =>
  TODO_COLUMNS.map((c) => {
    const all = matched.value.filter(
      (i) => i.column === c.id && (!kind.value || i.kind === kind.value)
    );
    return { ...c, total: all.length, items: all.slice(0, limits.value[c.id] || STEP) };
  })
);
const showMore = (id: string): void => {
  limits.value = { ...limits.value, [id]: (limits.value[id] || STEP) + STEP };
};
/** Điện thoại chỉ xem một cột một lúc */
const phoneColumn = ref<string>('todo');
const shownColumns = computed(() =>
  layout.isDesktop ? columns.value : columns.value.filter((c) => c.id === phoneColumn.value)
);
const phoneTabs = computed(() =>
  columns.value.map((c) => ({ id: c.id, label: c.label, count: c.total }))
);

const sub = computed(() => {
  const d = new Date(store.now);
  const day = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'][
    d.getDay()
  ];
  const left = waiting(store.items).length;
  return `${day} ${d.getDate()}/${d.getMonth() + 1}, ${left ? `còn ${left} việc chưa xong` : 'không còn việc nào'}`;
});
const filtered = computed(() => Boolean(search.value || kind.value || place.value));
const EMPTY: Record<TodoColumn, string> = {
  todo: 'Không còn việc nào phải làm',
  doing: 'Kéo việc đang làm vào đây',
  done: 'Việc xong trong 7 ngày hiện ở đây',
};

/** Đang lọc nick nào thì việc mới thuộc nick đó */
function add(status: TodoColumn = 'todo'): void {
  const preset: TodoInput = { status };
  if (nick.value) {
    preset.platform = nick.value.platform;
    preset.accountId = nick.value.id;
    preset.accountNick = nick.value.name;
  } else if (place.value && place.value !== 'chung') {
    preset.platform = place.value === 'facebook' ? 'messenger' : place.value;
  }
  store.add(preset);
}

/* Kéo thả */
const dragging = ref('');
const over = ref('');
function onDrag(e: DragEvent, i: TodoItem): void {
  dragging.value = i.key;
  e.dataTransfer?.setData('text/plain', i.title);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
}
function onDrop(to: TodoColumn): void {
  const item = store.items.find((i) => i.key === dragging.value);
  dragging.value = '';
  over.value = '';
  if (item) void store.move(item, to);
}

// Bấm thông báo thì mở đúng việc đó
watch(
  [() => route.query.id, () => store.items.length],
  ([id]) => {
    if (typeof id !== 'string') return;
    const found = store.items.find((i) => i.todo?.id === id);
    if (!found) return;
    store.open(found.key);
    void router.replace({ path: route.path });
  },
  { immediate: true }
);
</script>

<template>
  <PageWide title="Việc cần làm" :sub="sub">
    <template #actions>
      <label
        class="flex h-[38px] items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1 max-lg:order-last max-lg:mr-2 max-lg:h-[42px] max-lg:w-full lg:w-[220px]"
      >
        <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
        <input
          v-model="search"
          type="search"
          placeholder="Tìm việc"
          aria-label="Tìm việc"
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
      <NewsBell class="max-lg:hidden" />
      <button type="button" class="pbtn is-main lg:mr-2" @click="add()">
        <Plus class="h-4 w-4" /> <span class="max-sm:hidden">Thêm việc</span>
        <span class="sr-only sm:hidden">Thêm việc</span>
      </button>
    </template>

    <template #filters>
      <p
        v-if="store.loadError"
        role="alert"
        class="mb-3 rounded-xl bg-[#a03434]/30 px-3.5 py-2.5 text-[13px] text-[#ffb4a8]"
      >
        {{ store.loadError }}
      </p>
      <SegTabs
        v-if="!layout.isDesktop"
        v-model="phoneColumn"
        :tabs="phoneTabs"
        label="Cột"
        class="mb-3 !bg-[#17212b]"
      />
      <div
        class="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 lg:-mx-5 lg:flex-wrap lg:px-5 [&>*]:shrink-0"
      >
        <button
          type="button"
          class="chip"
          :class="kind ? '' : 'is-on'"
          :aria-pressed="!kind"
          @click="kind = ''"
        >
          Tất cả <span class="tabular-nums opacity-85">{{ countOf('') }}</span>
        </button>
        <button
          v-for="[id, k] in KINDS"
          :key="id"
          type="button"
          class="chip"
          :class="kind === id ? 'is-on' : ''"
          :aria-pressed="kind === id"
          @click="kind = kind === id ? '' : id"
        >
          <component :is="k.icon" class="h-4 w-4" :class="k.ink" /> {{ k.label }}
          <span class="tabular-nums opacity-85">{{ countOf(id) }}</span>
        </button>
        <span class="mx-1.5 h-[30px] w-px bg-white/10" aria-hidden="true" />
        <button
          type="button"
          class="chip"
          :class="place ? '' : 'is-on'"
          :aria-pressed="!place"
          @click="setNick(null)"
        >
          Mọi nơi
        </button>
        <button
          type="button"
          class="chip"
          :class="place === 'chung' ? 'is-on' : ''"
          :aria-pressed="place === 'chung'"
          @click="setPlace('chung')"
        >
          <Layers class="h-4 w-4" /> Việc chung
        </button>
        <button
          v-for="p in PLACES"
          :key="p.id"
          type="button"
          class="chip !px-2.5"
          :class="place === p.id ? 'is-on' : ''"
          :aria-pressed="place === p.id"
          :aria-label="`Chỉ xem ${p.label}`"
          :title="p.label"
          @click="setPlace(p.id)"
        >
          <PlatformIcon :name="p.id" class="h-4.5 w-4.5" />
        </button>
        <ChipPop
          v-slot="{ close }"
          :label="nick?.name || 'Chọn nick'"
          :icon="UserRound"
          :on="Boolean(nick)"
          title="Chỉ xem việc của một nick"
          class="max-w-56"
        >
          <button
            v-if="nick"
            type="button"
            class="chip mb-2"
            @click="
              setNick(null);
              close();
            "
          >
            <X class="h-4 w-4" /> Bỏ chọn nick
          </button>
          <TodoNickPick
            :picked="nick ? khoKey(nick.platform, nick.id) : ''"
            :tab="place === 'chung' ? '' : place"
            @pick="
              (n) => {
                setNick(n);
                close();
              }
            "
          />
        </ChipPop>
      </div>
    </template>

    <div
      v-if="!store.items.length && !store.loadError"
      class="m-auto max-w-sm space-y-2 p-6 text-center"
    >
      <ListTodo class="mx-auto h-10 w-10 text-[#42525f]" />
      <p class="font-semibold text-white">
        {{ store.loaded ? 'Chưa có việc nào' : 'Đang tải việc cần làm...' }}
      </p>
      <template v-if="store.loaded">
        <p class="text-[#93a3b4]">
          Tự ghi việc của mình, hoặc trong khung chat mở menu của một tin nhắn rồi chọn Thêm vào
          Việc cần làm. Hẹn nhắc khách và đơn đã xếp giờ giao cũng tự hiện ở đây.
        </p>
        <button type="button" class="pbtn is-main !mt-4" @click="add()">
          <Plus class="h-4 w-4" /> Thêm việc
        </button>
      </template>
    </div>

    <div v-else class="flex min-h-0 flex-1 gap-3.5 overflow-x-auto p-3 lg:px-5 lg:pb-5">
      <section
        v-for="c in shownColumns"
        :key="c.id"
        :aria-label="c.label"
        class="flex min-h-0 w-full min-w-0 flex-col rounded-2xl lg:min-w-[250px] lg:flex-1 lg:bg-[#0a1018]"
        :class="over === c.id ? 'ring-2 ring-(--chat-accent)' : ''"
        @dragover.prevent="over = c.id"
        @dragleave.self="over = ''"
        @drop.prevent="onDrop(c.id)"
      >
        <h2
          class="hidden items-center gap-2.5 py-2 pr-2 pl-4 text-[15px] font-bold text-white lg:flex"
        >
          <span class="h-2.5 w-2.5 rounded-full" :style="{ backgroundColor: c.color }" />
          {{ c.label }}
          <span class="flex-1 text-[13px] font-normal text-[#93a3b4] tabular-nums">{{
            c.total
          }}</span>
          <button
            v-if="c.id !== 'done'"
            type="button"
            class="icon-btn"
            :title="`Thêm việc vào ${c.label}`"
            :aria-label="`Thêm việc vào ${c.label}`"
            @click="add(c.id)"
          >
            <Plus class="h-4.5 w-4.5" />
          </button>
          <span v-else class="h-9" />
        </h2>
        <div class="min-h-0 flex-1 space-y-2.5 overflow-y-auto lg:px-3 lg:pb-3">
          <TodoCard
            v-for="i in c.items"
            :key="i.key"
            :item="i"
            :draggable="layout.isDesktop"
            :class="[
              layout.isDesktop ? 'cursor-grab active:cursor-grabbing' : '',
              dragging === i.key ? 'opacity-40' : '',
            ]"
            @dragstart="onDrag($event, i)"
            @dragend="
              dragging = '';
              over = '';
            "
          />
          <button
            v-if="c.total > c.items.length"
            type="button"
            class="w-full cursor-pointer rounded-xl py-2.5 text-[13px] font-semibold text-(--chat-tick) hover:bg-white/5"
            @click="showMore(c.id)"
          >
            Xem thêm {{ c.total - c.items.length }} việc
          </button>
          <p v-if="!c.total" class="px-3 py-8 text-center text-[13px] text-[#93a3b4]">
            {{ filtered ? 'Không có việc nào khớp' : EMPTY[c.id] }}
          </p>
        </div>
      </section>
    </div>
  </PageWide>
</template>
