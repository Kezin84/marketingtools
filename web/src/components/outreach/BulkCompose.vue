<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRef } from 'vue';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Send,
  UserRound,
  UsersRound,
} from 'lucide-vue-next';
import BulkHow from '@/components/outreach/BulkHow.vue';
import BulkPeoplePanel from '@/components/outreach/BulkPeoplePanel.vue';
import BulkSee from '@/components/outreach/BulkSee.vue';
import BulkTest from '@/components/outreach/BulkTest.vue';
import BulkText from '@/components/outreach/BulkText.vue';
import BulkWho from '@/components/outreach/BulkWho.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import { useBulkDmStore } from '@/stores/bulkDm';
import { useToastStore } from '@/stores/toast';
import { bulkForm, clearPeople, isFilled, makeTarget, MANY, type BulkNick } from '@/utils/bulkForm';
import { useBulkPeople } from '@/utils/bulkPeople';
import { useBulkPlan, type BulkLimits } from '@/utils/bulkPlan';
import type { CrmPlatform } from '@/utils/crmTarget';
import { shortClock } from '@/utils/restTime';

/** Soạn một đợt nhắn hàng loạt: chọn khách, soạn tin, chọn cách gửi. */
const props = defineProps<{
  platform: CrmPlatform;
  /** Một nick, hoặc MANY là mọi nick */
  account: string;
  nicks: BulkNick[];
  limits: BulkLimits;
  modern: boolean;
  /** Nick Telegram có gói trả phí thì viết được dài hơn */
  premium: boolean;
}>();
const emit = defineEmits<{ created: [id: string] }>();

const toast = useToastStore();
const bulkDm = useBulkDmStore();
const [platform, account, nicks, modern] = [
  toRef(props, 'platform'),
  toRef(props, 'account'),
  toRef(props, 'nicks'),
  toRef(props, 'modern'),
];
const form = computed(() => bulkForm(props.platform, props.account));
const people = useBulkPeople(platform, account, nicks, form, modern);
const plan = useBulkPlan(
  platform,
  account,
  nicks,
  form,
  people,
  modern,
  toRef(props, 'limits'),
  toRef(props, 'premium')
);

// Rộng thì bày phần xem trước ở cột phải, hẹp thì cất vào bảng trượt
const root = ref<HTMLElement | null>(null);
const width = ref(0);
let watcher: ResizeObserver | null = null;
onMounted(() => {
  if (!root.value) return;
  width.value = root.value.clientWidth;
  watcher = new ResizeObserver(([e]) => (width.value = e.contentRect.width));
  watcher.observe(root.value);
});
onBeforeUnmount(() => watcher?.disconnect());
const wide = computed(() => width.value >= 800);

const panel = ref<'people' | 'see' | ''>('');
/** Đang xem trước tin của khách thứ mấy */
const turn = ref(0);
const SAMPLE = makeTarget({ to: '', name: 'Nguyễn Minh Anh', username: 'minhanh' });
const seen = computed(() => {
  const list = plan.list.value;
  return list.length ? list[((turn.value % list.length) + list.length) % list.length] : SAMPLE;
});
const current = computed(() => form.value.variants[form.value.at] || form.value.variants[0]);

const total = computed(() => plan.list.value.length);
const senderText = computed(() => {
  const n = plan.senders.value.length;
  if (n > 1 || props.account === MANY)
    return `${n} ${props.platform === 'page' ? 'Trang' : 'nick'}`;
  return props.nicks.find((x) => x.id === (plan.senders.value[0] || props.account))?.name || '';
});
const finish = computed(() => (total.value ? shortClock(plan.finishAt.value) : 'Chưa rõ'));
const sendText = computed(() =>
  plan.startAt.value
    ? `Hẹn gửi ${total.value} người`
    : total.value
      ? `Gửi ${total.value} người`
      : 'Gửi'
);

const busy = ref(false);
async function send(): Promise<void> {
  if (busy.value || plan.problem.value) return;
  busy.value = true;
  const later = plan.startAt.value;
  try {
    const { id, n } = await plan.send();
    clearPeople(form.value);
    toast.success(
      later
        ? `Đã hẹn gửi cho ${n} người lúc ${shortClock(later)}.`
        : `Đang gửi cho ${n} người. Tắt web, điện thoại vẫn gửi tiếp.`
    );
    emit('created', id);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}

// ---- Gửi thử ----
const testing = ref(false);
const asking = ref(false);
const testNicks = computed(() => {
  const ready = props.nicks.filter((n) => !n.offline);
  if (props.account !== MANY) return ready.filter((n) => n.id === props.account);
  const first = ready.filter((n) => plan.senders.value.includes(n.id));
  return first.length ? first : ready;
});
async function test(): Promise<void> {
  if (!isFilled(props.platform, current.value)) {
    toast.info('Soạn nội dung trước rồi mới gửi thử được.');
    return;
  }
  const nick = testNicks.value[0];
  if (!nick) {
    toast.error('Nick này đang tắt, chưa gửi thử được.');
    return;
  }
  if (props.platform !== 'telegram') {
    asking.value = true;
    return;
  }
  testing.value = true;
  try {
    const { text: _text, files: _files, ...variant } = current.value;
    await bulkDm.sendTest({
      accountId: nick.id,
      variant,
      name: seen.value.name,
      username: seen.value.username,
    });
    toast.success(`Đã gửi thử vào Tin đã lưu của ${nick.name}.`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    testing.value = false;
  }
}
const canTest = computed(() => props.modern && props.platform !== 'page');
</script>

<template>
  <div ref="root" class="relative flex min-h-0 flex-1" :class="wide ? '' : 'flex-col'">
    <div class="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto p-3 lg:p-4">
      <BulkWho
        :platform="platform"
        :account="account"
        :nicks="nicks"
        :form="form"
        :people="people"
        :plan="plan"
        :modern="modern"
        :wide="width >= 560"
        :icons="width >= 940"
        @list="panel = 'people'"
      />
      <BulkText
        :platform="platform"
        :account="account"
        :nicks="nicks"
        :form="form"
        :premium="premium"
        :preview="!wide"
        @preview="panel = 'see'"
      />
      <BulkHow
        :platform="platform"
        :account="account"
        :nicks="nicks"
        :form="form"
        :plan="plan"
        :limits="limits"
        :modern="modern"
      />
      <label class="flex items-center gap-3 rounded-2xl bg-[#17212b] px-4 py-3">
        <span class="shrink-0 text-[13px] text-[#93a3b4]">Tên đợt</span>
        <input
          v-model="form.name"
          maxlength="80"
          placeholder="Không bắt buộc, ví dụ Áo khoác mới về"
          class="min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-[#7f8fa0] lg:text-sm"
        />
      </label>
    </div>

    <aside
      v-if="wide"
      aria-label="Xem trước và gửi"
      class="flex shrink-0 flex-col border-l border-black/30 bg-[#17212b]"
      :style="{ width: width >= 940 ? '340px' : '290px' }"
    >
      <header class="flex h-[53px] shrink-0 items-center gap-1 pr-2 pl-4">
        <span class="flex-1 truncate text-[13px] text-[#93a3b4]">Khách sẽ thấy</span>
        <button type="button" class="icon-btn" aria-label="Khách trước" @click="turn--">
          <ChevronLeft class="h-4.5 w-4.5" />
        </button>
        <b class="max-w-36 truncate text-white">{{ seen.name || seen.to }}</b>
        <button type="button" class="icon-btn" aria-label="Khách sau" @click="turn++">
          <ChevronRight class="h-4.5 w-4.5" />
        </button>
      </header>
      <BulkSee
        :platform="platform"
        :variant="current"
        :person="seen"
        :turn="turn"
        :at="plan.startAt.value"
      />
      <footer class="shrink-0 space-y-2.5 p-4">
        <dl class="space-y-2.5">
          <div class="flex items-center gap-2.5">
            <UsersRound class="h-4 w-4 shrink-0 text-[#93a3b4]" />
            <dt class="flex-1 text-[#93a3b4]">Người nhận</dt>
            <dd class="font-semibold text-white">{{ total }} người</dd>
          </div>
          <div class="flex items-center gap-2.5">
            <UserRound class="h-4 w-4 shrink-0 text-[#93a3b4]" />
            <dt class="flex-1 whitespace-nowrap text-[#93a3b4]">
              {{ platform === 'page' ? 'Trang' : 'Nick' }} gửi
            </dt>
            <dd class="min-w-0 truncate font-semibold text-white">{{ senderText }}</dd>
          </div>
          <div class="flex items-center gap-2.5">
            <Clock class="h-4 w-4 shrink-0 text-[#93a3b4]" />
            <dt class="flex-1 whitespace-nowrap text-[#93a3b4]">Gửi xong khoảng</dt>
            <dd class="font-semibold text-white">{{ finish }}</dd>
          </div>
        </dl>
        <p
          v-if="total && (plan.problem.value || plan.hint.value)"
          class="flex gap-2 text-[13px] text-[#ffc857]"
        >
          <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
          <span class="min-w-0 break-words">{{ plan.problem.value || plan.hint.value }}</span>
        </p>
        <div class="flex gap-2 pt-1">
          <button
            v-if="canTest"
            type="button"
            class="pbtn !min-h-11 !px-3"
            :disabled="testing"
            @click="test"
          >
            <Loader2 v-if="testing" class="h-4 w-4 animate-spin" />
            {{ width >= 940 ? 'Gửi thử cho tôi' : 'Gửi thử' }}
          </button>
          <button
            type="button"
            class="pbtn is-main !min-h-11 min-w-0 flex-1 !px-2.5"
            :disabled="busy || Boolean(plan.problem.value)"
            :title="plan.problem.value"
            @click="send"
          >
            <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
            <Send v-else class="h-4 w-4 shrink-0" />
            <span class="truncate">{{ sendText }}</span>
          </button>
        </div>
      </footer>
    </aside>

    <footer
      v-else
      class="flex shrink-0 items-center gap-3 border-t border-black/30 bg-[#17212b] px-4 py-2.5"
    >
      <p
        v-if="total && (plan.problem.value || plan.hint.value)"
        class="min-w-0 flex-1 text-[13px] leading-snug text-[#ffc857]"
      >
        {{ plan.problem.value || plan.hint.value }}
      </p>
      <p v-else class="min-w-0 flex-1 leading-snug">
        <span class="block text-[13px] text-[#93a3b4]">Gửi xong khoảng</span>
        <b class="block text-white">{{ finish }}</b>
      </p>
      <button
        type="button"
        class="pbtn is-main !min-h-11 shrink-0"
        :disabled="busy || Boolean(plan.problem.value)"
        @click="send"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        <Send v-else class="h-4 w-4" /> {{ sendText }}
      </button>
    </footer>

    <BulkPeoplePanel
      v-if="panel === 'people'"
      :platform="platform"
      :people="people"
      :nicks="nicks"
      :many="account === MANY"
      @close="panel = ''"
    />
    <SidePanel
      v-else-if="panel === 'see'"
      title="Khách sẽ thấy"
      :sub="seen.name || seen.to"
      @close="panel = ''"
    >
      <template #actions>
        <button type="button" class="icon-btn" aria-label="Khách trước" @click="turn--">
          <ChevronLeft class="h-5 w-5" />
        </button>
        <button type="button" class="icon-btn" aria-label="Khách sau" @click="turn++">
          <ChevronRight class="h-5 w-5" />
        </button>
      </template>
      <div class="-m-4 flex h-[calc(100%+2rem)]">
        <BulkSee
          :platform="platform"
          :variant="current"
          :person="seen"
          :turn="turn"
          :at="plan.startAt.value"
        />
      </div>
      <template v-if="canTest" #foot>
        <button type="button" class="pbtn w-full" :disabled="testing" @click="test">
          <Loader2 v-if="testing" class="h-4 w-4 animate-spin" /> Gửi thử cho tôi
        </button>
      </template>
    </SidePanel>
  </div>
  <BulkTest
    v-if="asking && platform !== 'telegram' && platform !== 'page'"
    :platform="platform"
    :nicks="testNicks"
    :variant="current"
    @close="asking = false"
  />
</template>
