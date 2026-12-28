<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { AlarmClock, Check, Search, Send, Tag, Users, X } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import PlatformIcon from '@/components/common/PlatformIcon.vue';
import CustomerProfile from '@/components/crm/CustomerProfile.vue';
import NewsBell from '@/components/layout/NewsBell.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import PageWide from '@/components/page/PageWide.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useChatNamesStore } from '@/stores/chatNames';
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
  customerName,
  customerUid,
  isStage,
  openCrmChat,
  stageOf,
} from '@/utils/crmTarget';
import { digitsOf } from '@/utils/customerText';
import { useNoPlatformBar } from '@/utils/noPlatformBar';
import { platformOf, type PlatformTab } from '@/utils/platform';
import { plainText } from '@/utils/postExtras';
import { formatDateTimeVN } from '@/utils/time';

/** Khách của mọi nền tảng, xếp theo bước. */

/** Cột dài thì hiện dần, vẽ hết một lúc sẽ giật */
const STEP = 40;

const crm = useCrmStore();
const names = useChatNamesStore();
const ordersStore = useOrdersStore();
const accounts = useAccountsStore();
const facebook = useFacebookStore();
const personal = useFacebookPersonalStore();
const zalo = useZaloStore();
const layout = useLayoutStore();
const toast = useToastStore();
const route = useRoute();
const router = useRouter();
useNoPlatformBar();

onMounted(() => {
  void crm.refreshState(Object.keys(crm.customers).length === 0);
  void ordersStore.load();
});

const TABS: Array<{ id: PlatformTab | 'all'; label: string }> = [
  { id: 'all', label: 'Mọi nền tảng' },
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
const labelName = computed(() => labelChoices.value.find((t) => t.id === label.value)?.label || '');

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
      const hay = plainText(
        `${c.name || ''} ${c.username || c.chatUsername || ''} ${c.uid || customerUid(c)} ${c.chatTitle} ${names.own(c.convId)} ${c.birthday || ''} ${c.phone} ${c.address} ${c.note} ${about}`
      );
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
const targetOf = (c: CrmCustomerDoc): CrmCustomerDoc & { accountNick: string } => ({
  ...c,
  accountNick: nickOf(c),
});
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
  e.dataTransfer?.setData('text/plain', customerName(x.c));
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
}
function onDrop(stageId: string): void {
  const c = crm.customers[dragging.value];
  dragging.value = '';
  over.value = '';
  if (c) void move(c, stageId);
}
const open = (c: CrmCustomerDoc | CrmReminderDoc): void => openCrmChat(router, c);

/** Xem và sửa hồ sơ ngay tại đây, khỏi mở cuộc trò chuyện */
const viewing = ref<ReturnType<typeof targetOf> | null>(null);
const viewingName = computed(() => {
  const c = viewing.value;
  return c ? customerName(crm.customers[c.convId] || c) : '';
});
const viewingWhere = computed(() => {
  const c = viewing.value;
  if (!c) return '';
  return [CRM_PLATFORM_NAMES[crmPlatformOf(c.convId)], c.accountNick].filter(Boolean).join(', ');
});

const empty = computed(() => Object.keys(crm.customers).length === 0);
const here = computed(() => platformOf(route.path));

/** "Nhắn hôm nay", "Mai", "Thứ năm", xa hơn thì ghi ngày */
function dueText(r?: CrmReminderDoc): string {
  if (!r) return 'Chưa hẹn';
  const days = Math.round(
    (new Date(r.dueAt).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000
  );
  if (days < 0) return 'Đã quá hẹn';
  if (days === 0) return 'Nhắn hôm nay';
  if (days === 1) return 'Mai';
  if (days < 7) {
    const day = new Date(r.dueAt).toLocaleDateString('vi-VN', { weekday: 'long' });
    return day.charAt(0).toUpperCase() + day.slice(1).toLowerCase();
  }
  return new Date(r.dueAt).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}
const isSoon = (r?: CrmReminderDoc): boolean =>
  Boolean(r) && r!.dueAt <= new Date().setHours(23, 59, 59, 999);
const total = computed(() => Object.keys(crm.customers).length);
</script>

<template>
  <PageWide
    title="Khách hàng"
    :sub="`${total} khách, ${today.length ? `${today.length} người cần nhắn hôm nay` : 'hôm nay không cần nhắn ai'}`"
  >
    <template #actions>
      <label
        class="flex h-[38px] items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1 max-lg:order-last max-lg:mr-2 max-lg:h-[42px] max-lg:w-full lg:w-[260px]"
      >
        <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
        <input
          v-model="search"
          type="search"
          placeholder="Tên, số điện thoại"
          aria-label="Tìm khách"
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
    </template>

    <template #filters>
      <div
        class="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 lg:-mx-5 lg:px-5 [&>*]:shrink-0"
      >
        <button
          v-if="today.length"
          type="button"
          class="chip !bg-[#8a5d10] !text-[#ffe2a6] hover:!bg-[#9c6b16]"
          @click="todayOpen = true"
        >
          <AlarmClock class="h-4 w-4" /> Cần nhắn hôm nay {{ today.length }}
        </button>
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          class="chip"
          :class="tab === t.id ? 'is-on' : ''"
          :aria-pressed="tab === t.id"
          @click="tab = t.id"
        >
          <PlatformIcon v-if="t.id !== 'all'" :name="t.id" class="h-4 w-4" />
          {{ t.label }}
        </button>
        <ChipPop
          v-if="labelChoices.length"
          v-slot="{ close }"
          :label="labelName || 'Nhãn'"
          :icon="Tag"
          :on="Boolean(label)"
          title="Lọc theo nhãn"
        >
          <div class="flex flex-wrap gap-1.5">
            <button
              type="button"
              class="chip"
              :class="label ? '' : 'is-on'"
              @click="
                label = '';
                close();
              "
            >
              Mọi nhãn
            </button>
            <button
              v-for="t in labelChoices"
              :key="t.id"
              type="button"
              class="chip"
              :class="label === t.id ? 'is-on' : ''"
              @click="
                label = t.id;
                close();
              "
            >
              <span class="h-2.5 w-2.5 rounded-full" :style="{ backgroundColor: t.color }" />
              {{ t.label }}
            </button>
          </div>
        </ChipPop>
      </div>
      <div
        v-if="!layout.isDesktop && !empty"
        role="tablist"
        aria-label="Bước"
        class="no-scrollbar -mx-3 mt-3 flex gap-1 overflow-x-auto border-b border-black/40 px-3"
      >
        <button
          v-for="s in columns"
          :key="s.id"
          type="button"
          role="tab"
          :aria-selected="shownStage === s.id"
          class="flex h-10 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-2.5 text-sm font-semibold"
          :class="
            shownStage === s.id
              ? 'border-(--chat-tick) text-white'
              : 'border-transparent text-[#93a3b4]'
          "
          @click="phoneStage = s.id"
        >
          <span class="h-2.5 w-2.5 rounded-full" :style="{ backgroundColor: s.color }" />
          {{ s.label }} <span class="tabular-nums opacity-75">{{ s.total }}</span>
        </button>
      </div>
    </template>

    <div v-if="empty" class="m-auto max-w-sm space-y-2 p-6 text-center">
      <Users class="mx-auto h-10 w-10 text-[#42525f]" />
      <p class="font-semibold text-white">
        {{ crm.loading ? 'Đang tải khách hàng...' : 'Chưa có khách nào' }}
      </p>
      <template v-if="!crm.loading">
        <p class="text-[#93a3b4]">
          Mở một cuộc trò chuyện, bấm hình chiếc nhãn ở góc trên rồi chọn khách đang ở bước nào.
          Khách sẽ hiện ở đây.
        </p>
        <RouterLink
          :to="here === 'telegram' ? '/inbox' : here === 'facebook' ? '/facebook' : `/${here}/chat`"
          class="pbtn is-main !mt-4"
          >Mở tin nhắn</RouterLink
        >
      </template>
    </div>

    <div v-else class="flex min-h-0 flex-1 gap-2.5 overflow-x-auto p-3 lg:px-5 lg:pb-5">
      <section
        v-for="s in shownColumns"
        :key="s.id"
        :aria-label="s.label"
        class="flex min-h-0 w-full min-w-0 flex-col rounded-2xl lg:min-w-[200px] lg:flex-1 lg:bg-[#17212b]"
        :class="over === s.id ? 'ring-2 ring-(--chat-accent)' : ''"
        @dragover.prevent="over = s.id"
        @dragleave.self="over = ''"
        @drop.prevent="onDrop(s.id)"
      >
        <h2 class="hidden items-center gap-2 px-3.5 pt-3.5 pb-2.5 font-bold text-white lg:flex">
          <span class="h-2.5 w-2.5 rounded-full" :style="{ backgroundColor: s.color }" />
          <span class="min-w-0 flex-1 truncate">{{ s.label }}</span>
          <span class="count is-mute">{{ s.total }}</span>
        </h2>
        <div class="min-h-0 flex-1 space-y-2 overflow-y-auto lg:px-2.5 lg:pb-2.5">
          <article
            v-for="x in s.cards"
            :key="x.c.convId"
            :draggable="layout.isDesktop"
            class="rounded-2xl bg-[#17212b] p-3 transition lg:bg-[#0e1621] lg:hover:bg-[#131e2a]"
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
              :title="`Xem hồ sơ ${customerName(x.c)}`"
              @click="viewing = targetOf(x.c)"
            >
              <span class="relative shrink-0" style="--av: 40px">
                <FacebookAvatar :name="customerName(x.c)" size="rail" />
                <PlatformIcon
                  :name="x.platform"
                  class="absolute -right-1 -bottom-1 h-4.5 w-4.5 rounded-full ring-2 ring-[#17212b] lg:ring-[#0e1621]"
                />
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-semibold text-white">{{
                  customerName(x.c)
                }}</span>
                <span class="block truncate text-[13px] text-[#93a3b4]">{{
                  x.about || x.where
                }}</span>
              </span>
            </button>
            <p v-if="x.about" class="mt-2 truncate text-xs text-[#7f8fa0]">{{ x.where }}</p>
            <p v-if="x.labels.length" class="mt-2 flex flex-wrap gap-1.5">
              <span
                v-for="t in x.labels.slice(0, 3)"
                :key="t.id"
                class="rounded-full px-2 py-0.5 text-xs font-semibold"
                :style="{ backgroundColor: `${t.color}24`, color: t.color }"
                >{{ t.label }}</span
              >
            </p>
            <div class="mt-2 flex items-center gap-2">
              <span
                class="flex min-w-0 flex-1 items-center gap-1.5 truncate text-[13px] font-semibold"
                :class="isSoon(x.reminder) ? 'text-[#ffc857]' : 'text-[#93a3b4]'"
                :title="
                  x.reminder
                    ? `${formatDateTimeVN(x.reminder.dueAt)} ${x.reminder.note}`
                    : 'Đặt lời hẹn trong khung chat, phần Khách hàng'
                "
              >
                <AlarmClock class="h-4 w-4 shrink-0" /> {{ dueText(x.reminder) }}
              </span>
              <select
                v-if="!layout.isDesktop"
                :value="x.stage"
                class="field !w-auto !py-1.5"
                :aria-label="`Bước của ${customerName(x.c)}`"
                @change="move(x.c, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="o in CRM_STAGES" :key="o.id" :value="o.id">{{ o.label }}</option>
              </select>
              <button
                type="button"
                class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-(--chat-main) text-white transition hover:brightness-110"
                :title="`Nhắn ${customerName(x.c)}`"
                :aria-label="`Nhắn ${customerName(x.c)}`"
                @click="open(x.c)"
              >
                <Send class="h-4 w-4" />
              </button>
            </div>
          </article>
          <button
            v-if="s.total > s.cards.length"
            type="button"
            class="w-full cursor-pointer rounded-xl py-2.5 text-[13px] font-semibold text-(--chat-tick) hover:bg-white/5"
            @click="showMore(s.id)"
          >
            Xem thêm {{ s.total - s.cards.length }} khách
          </button>
          <p v-if="!s.total" class="px-3 py-8 text-center text-[13px] text-[#7f8fa0]">
            {{ search || label || tab !== 'all' ? 'Không có khách khớp' : 'Chưa có khách' }}
          </p>
        </div>
      </section>
    </div>

    <SidePanel v-if="viewing" :title="viewingName" :sub="viewingWhere" @close="viewing = null">
      <div class="-mx-4 -mt-1">
        <CustomerProfile :key="viewing.convId" :target="viewing" :lines="[]" bare />
      </div>
      <template #foot>
        <button type="button" class="pbtn is-main w-full" @click="open(viewing)">
          <Send class="h-4 w-4" /> Mở tin nhắn
        </button>
      </template>
    </SidePanel>
    <SidePanel
      v-if="todayOpen"
      title="Cần nhắn hôm nay"
      :sub="`${today.length} khách`"
      @close="todayOpen = false"
    >
      <p v-if="!today.length" class="py-8 text-center text-[#93a3b4]">Đã nhắn hết, không còn ai.</p>
      <ul class="-mx-2 space-y-0.5">
        <li
          v-for="r in today"
          :key="r.id"
          class="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-white/5"
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
            @click="open(r)"
          >
            <span class="relative shrink-0" style="--av: 40px">
              <FacebookAvatar :name="names.of(r.convId, r.chatTitle)" size="rail" />
              <PlatformIcon
                :name="crmTabOf(r.convId)"
                class="absolute -right-1 -bottom-1 h-4.5 w-4.5 rounded-full ring-2 ring-[#17212b]"
              />
            </span>
            <span class="min-w-0 flex-1">
              <span class="flex items-baseline gap-2">
                <span class="min-w-0 flex-1 truncate font-semibold text-white">{{
                  names.of(r.convId, r.chatTitle)
                }}</span>
                <span
                  class="shrink-0 text-xs"
                  :class="r.status === 'due' ? 'text-[#ffc857]' : 'text-[#93a3b4]'"
                  >{{ timeOf(r.dueAt) }}</span
                >
              </span>
              <span class="block truncate text-[13px] text-[#93a3b4]">{{ r.note }}</span>
            </span>
          </button>
          <button
            type="button"
            class="icon-btn hover:!text-[#7ee0a0]"
            title="Đã nhắn xong"
            :aria-label="`Đã nhắn xong ${names.of(r.convId, r.chatTitle)}`"
            @click="finish(r)"
          >
            <Check class="h-4.5 w-4.5" />
          </button>
        </li>
      </ul>
    </SidePanel>
  </PageWide>
</template>
