<script setup lang="ts">
import { computed, ref } from 'vue';
import { Layers, ShieldCheck, Shuffle, Timer, Zap } from 'lucide-vue-next';
import BulkDraft from '@/components/outreach/BulkDraft.vue';
import ChatBulkPeople from '@/components/outreach/ChatBulkPeople.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import PickDialog from '@/components/page/PickDialog.vue';
import PlainBar from '@/components/page/PlainBar.vue';
import PlainBubble from '@/components/page/PlainBubble.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useInboxStore } from '@/stores/inbox';
import { MANY, newVariant, useOutreachStore } from '@/stores/outreach';
import { useToastStore } from '@/stores/toast';
import {
  formatDuration,
  outreachApi,
  previewGreeting,
  readPeople,
  toOutreachFile,
  type OutreachPlatform,
} from '@/utils/outreachApi';
import { textOnlyName } from '@/utils/socialApi';
import { extractPlainText } from '@/utils/telegramFormat';

/** Soạn một đợt nhắn cho một nick, hoặc chia cho nhiều nick. */
const props = defineProps<{ platform: OutreachPlatform; account: string; nick: string }>();
const emit = defineEmits<{ created: [id: string]; back: [] }>();

const MAX_PEOPLE = 1000;
const MAX_GAP = 3600;
const SPEEDS = {
  person: [
    { label: 'Nhanh', min: 60, max: 120 },
    { label: 'Vừa', min: 120, max: 240 },
    { label: 'Chậm', min: 300, max: 600 },
  ],
  page: [
    { label: 'Nhanh', min: 5, max: 15 },
    { label: 'Vừa', min: 15, max: 40 },
    { label: 'Chậm', min: 60, max: 120 },
  ],
};
const CHIPS = [
  { label: 'Tên khách', token: '{ten}' },
  { label: 'Tên ngắn', token: '{ten_ngan}' },
  { label: 'Đổi chữ ngẫu nhiên', token: '{Chào|Hello|Hi}' },
];

const store = useOutreachStore();
const inbox = useInboxStore();
const toast = useToastStore();
const busy = ref(false);
const at = ref(0);
const panel = ref(false);
const quick = ref(false);
const other = ref(0);
const bar = ref<InstanceType<typeof PlainBar> | null>(null);

const draft = computed(() => store.draftOf(props.platform, props.account));
const info = computed(() => store.states[props.platform]);
const many = computed(() => props.account === MANY);
const isPage = computed(() => props.platform === 'page');
const textOnly = computed(() => Boolean(textOnlyName(props.platform)));
/** Chọn từ danh sách: khách của Trang, bạn bè hoặc người đã nhắn của đúng một nick */
const canPick = computed(
  () => isPage.value || (['zalo', 'whatsapp'].includes(props.platform) && !many.value)
);
const source = computed(() =>
  isPage.value ? 'pick' : canPick.value ? draft.value.source : 'paste'
);
/** Danh sách toàn người đã nhắn thì không có gì để bỏ qua */
const canSkipKnown = computed(
  () => !isPage.value && !(props.platform === 'whatsapp' && source.value === 'pick')
);
const nicks = computed(() => {
  const all = (info.value?.nicks || []).map((n) => n.id);
  return many.value ? draft.value.nicks.filter((id) => all.includes(id)) : [props.account];
});
const people = computed(() => {
  if (source.value !== 'paste') {
    const list = source.value === 'pick' ? draft.value.picked : draft.value.group?.people || [];
    return list.map(({ to, name, account, until }) => ({ to, name, account, until }));
  }
  return props.platform === 'page'
    ? []
    : readPeople(props.platform, draft.value.list).people.map((p) => ({
        ...p,
        account: '',
        until: 0,
      }));
});
const current = computed(() => draft.value.variants[at.value] || draft.value.variants[0]!);
const speeds = computed(() => SPEEDS[isPage.value ? 'page' : 'person']);
const gapOk = computed(() => {
  const [min, max] = [Number(draft.value.minSec), Number(draft.value.maxSec)];
  return min >= (info.value?.minGapSec || 5) && max >= min && max <= MAX_GAP;
});
const capOk = computed(() => {
  const n = Number(draft.value.perNick);
  return Number.isInteger(n) && n >= 1 && n <= (info.value?.dayMax || 100);
});
const problem = computed(() => {
  if (nicks.value.length === 0) return 'Chọn ít nhất một nick để gửi';
  if (people.value.length === 0) return 'Chưa có người nhận';
  if (people.value.length > MAX_PEOPLE) return `Mỗi đợt tối đa ${MAX_PEOPLE} người`;
  if (!draft.value.variants.some((v) => v.text.trim() || v.files.length)) {
    return 'Chưa soạn lời nhắn';
  }
  if (!gapOk.value) {
    return `Khoảng nghỉ phải từ ${info.value?.minGapSec} tới ${MAX_GAP} giây, số sau không nhỏ hơn số trước`;
  }
  return capOk.value ? '' : `Mỗi nick gửi từ 1 tới ${info.value?.dayMax} người`;
});
const hint = computed(() => {
  const turns = Math.ceil(people.value.length / Math.max(1, nicks.value.length)) - 1;
  const room = nicks.value.length * Number(draft.value.perNick);
  const time =
    turns > 0
      ? `Gửi hết khoảng ${formatDuration((turns * (Number(draft.value.minSec) + Number(draft.value.maxSec))) / 2)}`
      : 'Tắt web điện thoại vẫn gửi tiếp';
  return people.value.length > room ? `Sau ${room} người sẽ tạm dừng, bấm Gửi tiếp để đi tiếp` : time;
});
const sample = computed(() => people.value.find((p) => p.name)?.name || 'Nguyễn Minh Anh');
const quickReplies = computed(() => inbox.quickReplies.filter((q) => q.accountId === 'all'));
const skipText = computed(() => {
  const n = Number(draft.value.skipSent) + Number(canSkipKnown.value && draft.value.skipKnown);
  return n ? 'Bỏ người đã nhắn' : 'Không bỏ ai';
});

function add(): void {
  draft.value.variants.push(newVariant());
  at.value = draft.value.variants.length - 1;
}
function remove(i: number): void {
  draft.value.variants.splice(i, 1);
  at.value = Math.min(at.value, draft.value.variants.length - 1);
}
function useQuick(id: string): void {
  const q = quickReplies.value.find((x) => x.id === id);
  if (q) {
    current.value.text = extractPlainText(q.content);
    current.value.files = textOnly.value ? [] : (q.attachments || []).slice(0, 10).map(toOutreachFile);
  }
  quick.value = false;
}
async function start(): Promise<void> {
  if (busy.value || problem.value) return;
  const d = draft.value;
  busy.value = true;
  try {
    const { id, ignored } = await outreachApi.create({
      platform: props.platform,
      name: d.name.trim(),
      nicks: nicks.value,
      recipients: people.value,
      variants: d.variants.map(({ text, files }) => ({ text, files })),
      order: d.order,
      minSec: Number(d.minSec),
      maxSec: Number(d.maxSec),
      perNick: Number(d.perNick),
      skipSent: d.skipSent,
      skipKnown: canSkipKnown.value && d.skipKnown,
    });
    if (source.value === 'pick') d.picked = [];
    else if (source.value === 'group') d.group = null;
    else d.list = '';
    d.name = '';
    toast.success(ignored ? `Đã bắt đầu, bỏ ${ignored} người trùng hoặc sai` : 'Đã bắt đầu gửi');
    emit('created', id);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <BulkDraft
    v-model:name="draft.name"
    v-model:at="at"
    v-model:panel="panel"
    :random="draft.order === 'random'"
    :by="many ? `${nicks.length} nick chia nhau` : nick"
    :people="people.length"
    :variants="draft.variants.map((_, i) => `Mẫu ${i + 1}`)"
    :max-variants="6"
    :busy="busy"
    :problem="problem"
    :hint="hint"
    :menu="
      quickReplies.length
        ? [{ label: 'Lấy từ mẫu trả lời nhanh', icon: Zap, run: () => (quick = true) }]
        : []
    "
    :filled="Boolean(current.text.trim() || current.files.length)"
    @update:random="draft.order = $event ? 'random' : 'round'"
    @back="emit('back')"
    @add="add"
    @remove="remove"
    @send="start"
  >
    <PlainBubble :text="previewGreeting(current.text, sample, other)" :files="current.files" />
    <template #tools>
      <button
        v-for="c in CHIPS"
        :key="c.token"
        type="button"
        class="chip"
        @mousedown.prevent
        @click="bar?.insert(c.token)"
      >
        {{ c.label }}
      </button>
      <button
        v-if="/\{[^{}]*\|/.test(current.text)"
        type="button"
        class="chip ml-auto"
        @click="other++"
      >
        <Shuffle class="h-3.5 w-3.5" /> Xem câu khác
      </button>
    </template>
    <template #editor>
      <PlainBar
        ref="bar"
        :key="current.key"
        v-model="current.text"
        v-model:files="current.files"
        label="Nội dung lời nhắn"
        placeholder="Chào {ten_ngan}, bên mình đang có..."
        :text-only="textOnly"
      />
    </template>
    <template #options>
      <ChipPop :label="`Cách nhau ${draft.minSec} tới ${draft.maxSec} giây`" :icon="Timer">
        <p class="font-semibold text-white">Nghỉ giữa hai người</p>
        <div class="mt-2.5 flex flex-wrap gap-1.5">
          <button
            v-for="s in speeds"
            :key="s.label"
            type="button"
            class="chip"
            :class="draft.minSec === s.min && draft.maxSec === s.max ? 'is-on' : ''"
            @click="Object.assign(draft, { minSec: s.min, maxSec: s.max })"
          >
            {{ s.label }}
          </button>
        </div>
        <div class="mt-3 flex items-center gap-2 text-[13px]">
          Từ
          <input
            v-model.number="draft.minSec"
            type="number"
            inputmode="numeric"
            aria-label="Ít nhất bao nhiêu giây"
            class="field !w-20 text-center"
          />
          tới
          <input
            v-model.number="draft.maxSec"
            type="number"
            inputmode="numeric"
            aria-label="Nhiều nhất bao nhiêu giây"
            class="field !w-20 text-center"
          />
          giây
        </div>
        <label class="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
          Mỗi {{ isPage ? 'Trang' : 'nick' }} gửi tối đa
          <input
            v-model.number="draft.perNick"
            type="number"
            inputmode="numeric"
            class="field !w-20 text-center"
          />
          người rồi dừng
        </label>
        <p v-if="!isPage" class="mt-3 text-xs text-slate-400">
          Nhắn nhiều người lạ dễ bị hạn chế nick. Nên bắt đầu ít người, để khoảng nghỉ dài và soạn vài
          mẫu khác nhau.
        </p>
      </ChipPop>
      <ChipPop :label="skipText" :icon="ShieldCheck">
        <p class="mb-3 font-semibold text-white">Bỏ qua những ai</p>
        <div class="space-y-3.5">
          <div class="flex items-center justify-between gap-3">
            <span>Người đã nhắn ở đợt trước</span>
            <SwitchToggle v-model="draft.skipSent" label="Bỏ người đã nhắn đợt trước" />
          </div>
          <div v-if="canSkipKnown" class="flex items-center justify-between gap-3">
            <span>Người đã từng trò chuyện</span>
            <SwitchToggle v-model="draft.skipKnown" label="Bỏ người đã từng trò chuyện" />
          </div>
        </div>
      </ChipPop>
      <button v-if="many" type="button" class="chip" @click="panel = true">
        <Layers class="h-3.5 w-3.5" /> {{ nicks.length }} nick gửi
      </button>
    </template>
    <template #people>
      <ChatBulkPeople
        :draft="draft"
        :platform="platform"
        :account="account"
        :many="many"
        :nicks="info?.nicks || []"
        :source="source"
        :can-pick="canPick"
      />
    </template>
  </BulkDraft>
  <PickDialog
    v-if="quick"
    title="Chọn mẫu trả lời nhanh"
    :rows="
      quickReplies.map((q) => ({
        id: q.id,
        title: `/${q.shortcut} ${q.title}`,
        sub: extractPlainText(q.content),
      }))
    "
    @close="quick = false"
    @pick="useQuick"
  />
</template>
