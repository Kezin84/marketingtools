<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { AlarmClock, Check, ChevronDown, MessageCircle, Search, Users } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useCrmStore } from '@/stores/crm';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useLayoutStore } from '@/stores/layout';
import { orderConvId, useOrdersStore, type OrderDoc } from '@/stores/orders';
import { useSocialStore } from '@/stores/social';
import { useToastStore } from '@/stores/toast';
import { useZaloStore } from '@/stores/zalo';
import type { CrmCustomerDoc, CrmReminderDoc } from '@/types';
import {
  CRM_PLATFORM_NAMES,
  CRM_STAGES,
  crmPlatformOf,
  crmTabOf,
  isStage,
  openCrmChat,
  stageOf,
  type CrmTarget,
} from '@/utils/crmTarget';
import { digitsOf } from '@/utils/customerText';
import { platformOf, type PlatformTab } from '@/utils/platform';
import { plainText } from '@/utils/postExtras';
import { formatDateTimeVN } from '@/utils/time';

/** Khách của mọi nền tảng, xếp theo bước. */

/** Cột dài thì hiện dần, vẽ hết một lúc sẽ giật */
const STEP = 40;

const crm = useCrmStore();
const ordersStore = useOrdersStore();
const accounts = useAccountsStore();
const facebook = useFacebookStore();
const personal = useFacebookPersonalStore();
const zalo = useZaloStore();
const layout = useLayoutStore();
const toast = useToastStore();
const route = useRoute();
const router = useRouter();

onMounted(() => {
  void crm.refreshState(Object.keys(crm.customers).length === 0);
  void ordersStore.load();
});

const TABS: Array<{ id: PlatformTab | 'all'; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'zalo', label: 'Zalo' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'threads', label: 'Threads' },
  { id: 'whatsapp', label: 'WhatsApp' },
];
const tab = ref<PlatformTab | 'all'>('all');
const search = ref('');
const label = ref('');
const labelChoices = computed(() => crm.tags.filter((t) => !isStage(t.id)));

const lastOrder = computed(() => {
  const map = new Map<string, OrderDoc>();
  // Danh sách đơn xếp mới nhất trước
  for (const o of ordersStore.orders) if (!map.has(orderConvId(o))) map.set(orderConvId(o), o);
  return map;
});
const firstReminder = computed(() => {
  const map = new Map<string, CrmReminderDoc>();
  for (const r of crm.activeReminders) if (!map.has(r.convId)) map.set(r.convId, r);
  return map;
});

/** Tên nick của mình đang nói chuyện với khách */
function nickOf(c: CrmCustomerDoc): string {
  const platform = crmPlatformOf(c.convId);
  if (platform === 'telegram') return accounts.getAccountById(c.accountId)?.nick || '';
  const nicks =
    platform === 'page'
      ? facebook.enabledPages
      : platform === 'messenger'
        ? personal.accounts
        : platform === 'zalo'
          ? zalo.accounts
          : useSocialStore(platform).accounts;
  return nicks.find((n) => n.id === c.accountId)?.name || '';
}

const cards = computed(() => {
  const words = plainText(search.value).split(/\s+/).filter(Boolean);
  const digits = digitsOf(search.value);
  return Object.values(crm.customers)
    .filter((c) => tab.value === 'all' || crmTabOf(c.convId) === tab.value)
    .filter((c) => !label.value || c.tags.includes(label.value))
    .map((c) => {
      const order = lastOrder.value.get(c.convId);
      return {
        c,
        stage: stageOf(c.tags)?.id || 'new',
        platform: crmTabOf(c.convId),
        where: [CRM_PLATFORM_NAMES[crmPlatformOf(c.convId)], nickOf(c)].filter(Boolean).join(', '),
        about: order?.item
          ? [order.item, order.quantity].filter(Boolean).join(', ')
          : c.note || c.phone || c.address,
        labels: crm.getCustomerTags(c.convId).filter((t) => !isStage(t.id)),
        reminder: firstReminder.value.get(c.convId),
      };
    })
    .filter(({ c, about }) => {
      if (words.length === 0) return true;
      if (digits.length >= 4 && digitsOf(c.phone).includes(digits)) return true;
      const hay = plainText(`${c.chatTitle} ${c.phone} ${c.address} ${c.note} ${about}`);
      return words.every((w) => hay.includes(w));
    })
    .sort(
      (a, b) =>
        (a.reminder?.dueAt ?? Infinity) - (b.reminder?.dueAt ?? Infinity) ||
        b.c.updatedAt - a.c.updatedAt
    );
});
type Card = (typeof cards.value)[number];
const limits = ref<Record<string, number>>({});
const columns = computed(() =>
  CRM_STAGES.map((s) => {
    const all = cards.value.filter((x) => x.stage === s.id);
    return { ...s, total: all.length, cards: all.slice(0, limits.value[s.id] || STEP) };
  })
);
const showMore = (id: string): void => {
  limits.value = { ...limits.value, [id]: (limits.value[id] || STEP) + STEP };
};
/** Điện thoại chỉ xem một cột một lúc */
const phoneStage = ref('');
const shownStage = computed(
  () => phoneStage.value || columns.value.find((c) => c.total > 0)?.id || 'new'
);
const shownColumns = computed(() =>
  layout.isDesktop ? columns.value : columns.value.filter((c) => c.id === shownStage.value)
);

// ---- Hôm nay cần nhắn ----
const today = computed(() => {
  const end = new Date().setHours(23, 59, 59, 999);
  return crm.activeReminders.filter(
    (r) => r.dueAt <= end && (tab.value === 'all' || crmTabOf(r.convId) === tab.value)
  );
});
const todayOpen = ref(false);
const timeOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// ---- Đổi bước ----
const targetOf = (c: CrmCustomerDoc): CrmTarget => ({ ...c, accountNick: nickOf(c) });
const moving = ref('');
async function move(c: CrmCustomerDoc, stageId: string): Promise<void> {
  if (stageOf(c.tags)?.id === stageId || moving.value) return;
  moving.value = c.convId;
  try {
    await crm.setStage(targetOf(c), stageId);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    moving.value = '';
  }
}
async function finish(r: CrmReminderDoc): Promise<void> {
  try {
    await crm.markReminderDone(r.id);
  } catch (err) {
    toast.error((err as Error).message);
  }
}
const dragging = ref('');
const over = ref('');
function onDrag(e: DragEvent, x: Card): void {
  dragging.value = x.c.convId;
  e.dataTransfer?.setData('text/plain', x.c.chatTitle);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
}
function onDrop(stageId: string): void {
  const c = crm.customers[dragging.value];
  dragging.value = '';
  over.value = '';
  if (c) void move(c, stageId);
}
const open = (c: CrmCustomerDoc | CrmReminderDoc): void => openCrmChat(router, c);

const empty = computed(() => Object.keys(crm.customers).length === 0);
const here = computed(() => platformOf(route.path));
const pill =
  'inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition lg:min-h-8';
</script>

<template>
  <div class="flex h-full w-full flex-col overflow-hidden bg-slate-950 text-sm text-slate-200">
    <div class="shrink-0 space-y-3 px-3 pt-3 lg:px-5 lg:pt-5">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <h1 class="text-lg font-bold text-white">Khách hàng</h1>
        <div class="no-scrollbar flex min-w-0 gap-1.5 overflow-x-auto max-lg:order-3 max-lg:w-full">
          <button
            v-for="t in TABS"
            :key="t.id"
            type="button"
            :class="[
              pill,
              tab === t.id
                ? 'bg-sky-500 text-white'
                : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800',
            ]"
            :aria-pressed="tab === t.id"
            @click="tab = t.id"
          >
            {{ t.label }}
          </button>
        </div>
        <div class="flex flex-1 items-center justify-end gap-2">
          <select
            v-if="labelChoices.length"
            v-model="label"
            aria-label="Lọc theo nhãn"
            class="h-9 max-w-32 cursor-pointer rounded-xl border border-slate-800 bg-slate-900 px-2.5 text-xs text-slate-200 outline-none focus:border-sky-500"
          >
            <option value="">Mọi nhãn</option>
            <option v-for="t in labelChoices" :key="t.id" :value="t.id">{{ t.label }}</option>
          </select>
          <label
            class="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-3 focus-within:border-sky-500 lg:max-w-64"
          >
            <Search class="h-4 w-4 shrink-0 text-slate-500" />
            <input
              v-model="search"
              type="search"
              placeholder="Tên, số điện thoại..."
              aria-label="Tìm khách"
              class="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-slate-500 lg:text-[13px]"
            />
          </label>
        </div>
      </div>

      <section v-if="today.length" class="rounded-2xl bg-amber-500/10 text-amber-100">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left"
          :aria-expanded="todayOpen"
          @click="todayOpen = !todayOpen"
        >
          <AlarmClock class="h-4.5 w-4.5 shrink-0 text-amber-300" />
          <span class="shrink-0 font-semibold">Hôm nay cần nhắn {{ today.length }} khách</span>
          <span v-if="!todayOpen" class="min-w-0 flex-1 truncate text-xs text-amber-200/80">
            {{ today.map((r) => `${r.chatTitle} ${timeOf(r.dueAt)}`).join(', ') }}
          </span>
          <ChevronDown
            class="ml-auto h-4 w-4 shrink-0 transition-transform"
            :class="todayOpen ? 'rotate-180' : ''"
          />
        </button>
        <ul v-if="todayOpen" class="max-h-64 space-y-0.5 overflow-y-auto px-2 pb-2">
          <li
            v-for="r in today"
            :key="r.id"
            class="flex items-center gap-2 rounded-xl px-2 py-1 hover:bg-amber-500/10"
          >
            <PlatformIcon :name="crmTabOf(r.convId)" class="h-4 w-4 shrink-0" />
            <button
              type="button"
              class="min-w-0 flex-1 cursor-pointer truncate py-1 text-left"
              @click="open(r)"
            >
              <b class="font-semibold">{{ r.chatTitle }}</b>
              <span class="text-xs text-amber-200/80">
                {{ r.status === 'due' ? 'đã tới giờ' : '' }} {{ timeOf(r.dueAt) }}, {{ r.note }}
              </span>
            </button>
            <button
              type="button"
              class="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-emerald-500/20 hover:text-emerald-300"
              title="Đã nhắn xong"
              :aria-label="`Đã nhắn xong ${r.chatTitle}`"
              @click="finish(r)"
            >
              <Check class="h-4 w-4" />
            </button>
          </li>
        </ul>
      </section>

      <div v-if="!layout.isDesktop && !empty" class="no-scrollbar flex gap-1.5 overflow-x-auto">
        <button
          v-for="s in columns"
          :key="s.id"
          type="button"
          :class="[pill, shownStage === s.id ? 'text-slate-950' : 'bg-slate-900 text-slate-300']"
          :style="shownStage === s.id ? { backgroundColor: s.color } : undefined"
          :aria-pressed="shownStage === s.id"
          @click="phoneStage = s.id"
        >
          {{ s.label }} <span class="opacity-70">{{ s.total }}</span>
        </button>
      </div>
    </div>

    <div v-if="empty" class="m-auto max-w-sm space-y-2 p-6 text-center">
      <Users class="mx-auto h-10 w-10 text-slate-600" />
      <p class="font-semibold text-slate-200">
        {{ crm.loading ? 'Đang tải khách hàng...' : 'Chưa có khách nào' }}
      </p>
      <template v-if="!crm.loading">
        <p class="text-xs text-slate-400">
          Mở một cuộc trò chuyện, bấm hình chiếc nhãn ở góc trên rồi chọn khách đang ở bước nào.
          Khách sẽ hiện ở đây.
        </p>
        <RouterLink
          :to="here === 'telegram' ? '/inbox' : here === 'facebook' ? '/facebook' : `/${here}/chat`"
          class="inline-block pt-1 text-xs font-semibold text-sky-300 hover:underline"
        >
          Mở tin nhắn
        </RouterLink>
      </template>
    </div>

    <div v-else class="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3 lg:px-5 lg:pb-5">
      <section
        v-for="s in shownColumns"
        :key="s.id"
        :aria-label="s.label"
        class="flex min-h-0 w-full min-w-0 flex-col rounded-2xl transition lg:min-w-52 lg:flex-1 lg:bg-slate-900/60"
        :class="over === s.id ? 'ring-2 ring-sky-500/70' : ''"
        @dragover.prevent="over = s.id"
        @dragleave.self="over = ''"
        @drop.prevent="onDrop(s.id)"
      >
        <h2
          class="hidden items-center gap-2 px-3.5 pt-3 pb-2 text-[13px] font-bold text-white lg:flex"
        >
          <span class="h-2.5 w-2.5 rounded-full" :style="{ backgroundColor: s.color }" />{{
            s.label
          }}
          <span class="ml-auto font-semibold text-slate-400">{{ s.total }}</span>
        </h2>
        <div class="min-h-0 flex-1 space-y-2 overflow-y-auto lg:px-2 lg:pb-2">
          <article
            v-for="x in s.cards"
            :key="x.c.convId"
            :draggable="layout.isDesktop"
            class="rounded-xl bg-slate-900 p-3 transition lg:bg-slate-800/60 lg:hover:bg-slate-800"
            :class="[
              layout.isDesktop ? 'cursor-grab active:cursor-grabbing' : '',
              dragging === x.c.convId || moving === x.c.convId ? 'opacity-50' : '',
            ]"
            @dragstart="onDrag($event, x)"
            @dragend="
              dragging = '';
              over = '';
            "
          >
            <button
              type="button"
              class="flex w-full cursor-pointer items-center gap-2.5 text-left"
              @click="open(x.c)"
            >
              <span class="relative shrink-0">
                <FacebookAvatar :name="x.c.chatTitle" size="sm" />
                <PlatformIcon
                  :name="x.platform"
                  class="absolute -right-1 -bottom-1 h-4 w-4 rounded-full ring-2 ring-slate-900"
                />
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[13px] font-semibold text-white">{{
                  x.c.chatTitle
                }}</span>
                <span class="block truncate text-[11px] text-slate-400">{{ x.where }}</span>
              </span>
              <MessageCircle class="h-4 w-4 shrink-0 text-slate-500" />
            </button>
            <p v-if="x.about" class="mt-2 line-clamp-2 text-xs break-words text-slate-300">
              {{ x.about }}
            </p>
            <div
              v-if="x.labels.length || x.reminder"
              class="mt-2 flex flex-wrap items-center gap-1.5"
            >
              <span
                v-for="t in x.labels.slice(0, 3)"
                :key="t.id"
                class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                :style="{ backgroundColor: `${t.color}24`, color: t.color }"
              >
                {{ t.label }}
              </span>
              <span
                v-if="x.reminder"
                class="flex items-center gap-1 text-[11px] font-semibold"
                :class="x.reminder.status === 'due' ? 'text-rose-300' : 'text-amber-300'"
                :title="x.reminder.note"
              >
                <AlarmClock class="h-3.5 w-3.5" />{{ formatDateTimeVN(x.reminder.dueAt) }}
              </span>
            </div>
            <label
              v-if="!layout.isDesktop"
              class="mt-2.5 flex items-center gap-2 text-xs text-slate-400"
            >
              Bước
              <select
                :value="x.stage"
                class="h-9 flex-1 rounded-lg bg-slate-800 px-2 text-base text-slate-200 outline-none"
                @change="move(x.c, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="o in CRM_STAGES" :key="o.id" :value="o.id">{{ o.label }}</option>
              </select>
            </label>
          </article>
          <button
            v-if="s.total > s.cards.length"
            type="button"
            class="w-full cursor-pointer rounded-xl py-2.5 text-xs font-semibold text-sky-300 hover:bg-slate-800/60"
            @click="showMore(s.id)"
          >
            Xem thêm {{ s.total - s.cards.length }} khách
          </button>
          <p v-if="!s.total" class="px-3 py-8 text-center text-xs text-slate-500">
            {{ search || label || tab !== 'all' ? 'Không có khách khớp' : 'Chưa có khách' }}
          </p>
        </div>
      </section>
    </div>
  </div>
</template>
