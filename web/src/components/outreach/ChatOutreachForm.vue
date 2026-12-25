<script setup lang="ts">
import { computed, ref } from 'vue';
import { Loader2, ScanSearch, Send, Upload } from 'lucide-vue-next';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import ChatOutreachMessages from '@/components/outreach/ChatOutreachMessages.vue';
import ChatOutreachPeople from '@/components/outreach/ChatOutreachPeople.vue';
import { MANY, useOutreachStore } from '@/stores/outreach';
import { useToastStore } from '@/stores/toast';
import {
  formatDuration,
  outreachApi,
  readPeople,
  type OutreachPlatform,
} from '@/utils/outreachApi';
import { textOnlyName } from '@/utils/socialApi';

/** Soạn một chiến dịch chào khách cho một nick, hoặc chia cho nhiều nick. */
const props = defineProps<{ platform: OutreachPlatform; account: string }>();
const emit = defineEmits<{ created: [id: string] }>();

const MAX_PEOPLE = 1000;
const MAX_GAP = 3600;
const HOW: Record<Exclude<OutreachPlatform, 'page'>, { label: string; hint: string }> = {
  zalo: { label: 'Số điện thoại', hint: '0912345678, Nguyễn An' },
  messenger: { label: 'Link Facebook hoặc UID', hint: 'facebook.com/nguyen.an, Nguyễn An' },
  instagram: { label: 'Link hoặc tên người dùng Instagram', hint: '@nguyen.an, Nguyễn An' },
  threads: { label: 'Link hoặc tên người dùng Threads', hint: '@nguyen.an, Nguyễn An' },
  whatsapp: { label: 'Số điện thoại', hint: '0912345678, Nguyễn An' },
};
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

const store = useOutreachStore();
const toast = useToastStore();
const busy = ref(false);
const error = ref('');
const fileInput = ref<HTMLInputElement | null>(null);

const draft = computed(() => store.draftOf(props.platform, props.account));
const info = computed(() => store.states[props.platform]);
const many = computed(() => props.account === MANY);
const isPage = computed(() => props.platform === 'page');
/** Chọn từ danh sách: khách của Trang, bạn bè hoặc người đã nhắn của đúng một nick */
const canPick = computed(
  () => isPage.value || (['zalo', 'whatsapp'].includes(props.platform) && !many.value)
);
const source = computed(() =>
  isPage.value ? 'pick' : canPick.value ? draft.value.source : 'paste'
);
const sources = computed(() =>
  props.platform === 'whatsapp'
    ? ([
        { id: 'paste', label: 'Số điện thoại' },
        { id: 'pick', label: 'Đã nhắn' },
      ] as const)
    : ([
        { id: 'paste', label: 'Số điện thoại' },
        { id: 'pick', label: 'Bạn bè' },
        { id: 'group', label: 'Từ nhóm' },
      ] as const)
);
/** Danh sách toàn người đã nhắn thì không có gì để bỏ qua */
const canSkipKnown = computed(
  () => !isPage.value && !(props.platform === 'whatsapp' && source.value === 'pick')
);

const nicks = computed(() => {
  const all = (info.value?.nicks || []).map((n) => n.id);
  return many.value ? draft.value.nicks.filter((id) => all.includes(id)) : [props.account];
});
const parsed = computed(() =>
  props.platform === 'page'
    ? { people: [], bad: [], repeated: 0 }
    : readPeople(props.platform, draft.value.list)
);
const people = computed(() =>
  source.value !== 'paste'
    ? (source.value === 'pick' ? draft.value.picked : draft.value.group?.people || []).map(
        ({ to, name, account, until }) => ({ to, name, account, until })
      )
    : parsed.value.people.map((p) => ({ ...p, account: '', until: 0 }))
);
const speeds = computed(() => SPEEDS[isPage.value ? 'page' : 'person']);
const gapOk = computed(() => {
  const [min, max] = [Number(draft.value.minSec), Number(draft.value.maxSec)];
  return min >= (info.value?.minGapSec || 5) && max >= min && max <= MAX_GAP;
});
const capOk = computed(() => {
  const n = Number(draft.value.perNick);
  return Number.isInteger(n) && n >= 1 && n <= (info.value?.dayMax || 100);
});
const hasText = computed(() => draft.value.variants.some((v) => v.text.trim() || v.files.length));
const problem = computed(() => {
  if (nicks.value.length === 0) return 'Chọn ít nhất một nick để gửi.';
  if (people.value.length === 0) return 'Chưa có người nhận.';
  if (people.value.length > MAX_PEOPLE) return `Mỗi lần tối đa ${MAX_PEOPLE} người.`;
  if (!hasText.value) return 'Chưa soạn lời chào.';
  if (!gapOk.value) {
    return `Khoảng cách phải từ ${info.value?.minGapSec} tới ${MAX_GAP} giây, số sau không nhỏ hơn số trước.`;
  }
  return capOk.value ? '' : `Mỗi nick gửi từ 1 tới ${info.value?.dayMax} người.`;
});
const estimate = computed(() => {
  const turns = Math.ceil(people.value.length / Math.max(1, nicks.value.length)) - 1;
  return gapOk.value && turns > 0
    ? formatDuration((turns * (Number(draft.value.minSec) + Number(draft.value.maxSec))) / 2)
    : '';
});
const room = computed(() => nicks.value.length * Number(draft.value.perNick));

function toggleNick(id: string): void {
  const list = draft.value.nicks;
  draft.value.nicks = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}
async function readFile(e: Event): Promise<void> {
  const el = e.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    toast.error('Tệp danh sách tối đa 2 MB');
    return;
  }
  const text = (await file.text()).replace(/^\uFEFF/, '');
  // Tệp Excel đọc ra toàn ký tự lạ
  if (text.includes('\0')) {
    toast.error('Chỉ đọc được tệp .txt hoặc .csv. Với Excel, hãy lưu lại thành CSV.');
    return;
  }
  draft.value.list = [draft.value.list.trim(), text.trim()].filter(Boolean).join('\n');
}

async function start(): Promise<void> {
  if (busy.value || problem.value) return;
  const d = draft.value;
  busy.value = true;
  error.value = '';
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
    toast.success(
      ignored ? `Đã bắt đầu, bỏ ${ignored} người trùng hoặc sai` : 'Đã bắt đầu chào khách'
    );
    emit('created', id);
  } catch (err) {
    error.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}

const card = 'space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4';
const small =
  'w-20 rounded-lg border border-slate-700 bg-slate-900 py-1.5 text-center text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm';
const tab = (on: boolean): string =>
  `cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${on ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'}`;
</script>

<template>
  <div class="space-y-4">
    <section v-if="many" :class="card">
      <h2 class="text-sm font-bold text-white">Gửi bằng nick nào</h2>
      <div class="flex flex-wrap gap-2">
        <button
          v-for="n in info?.nicks"
          :key="n.id"
          type="button"
          :aria-pressed="draft.nicks.includes(n.id)"
          class="flex max-w-56 cursor-pointer items-center gap-2 rounded-xl border py-1.5 pr-3 pl-2 text-left transition"
          :class="
            draft.nicks.includes(n.id)
              ? 'border-emerald-500/50 bg-emerald-500/12 text-white'
              : 'border-slate-800 text-slate-400 hover:bg-slate-800'
          "
          @click="toggleNick(n.id)"
        >
          <AiNickAvatar :id="n.id" :platform="platform" :name="n.name" />
          <span class="min-w-0">
            <span class="block truncate text-xs font-semibold">{{ n.name }}</span>
            <span v-if="n.offline" class="block text-[11px] text-amber-300">Mất kết nối</span>
          </span>
        </button>
      </div>
    </section>

    <section :class="card">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-sm font-bold text-white">Người nhận</h2>
        <div v-if="canPick && !isPage" class="flex gap-1 rounded-xl bg-slate-950/70 p-1">
          <button
            v-for="s in sources"
            :key="s.id"
            type="button"
            :aria-pressed="source === s.id"
            :class="tab(source === s.id)"
            @click="draft.source = s.id"
          >
            {{ s.label }}
          </button>
        </div>
      </div>
      <template v-if="source === 'pick'">
        <p v-if="isPage" class="text-xs text-slate-400">
          Facebook chỉ cho Trang nhắn khách đã nhắn cho Trang trong 24 giờ qua.
        </p>
        <ChatOutreachPeople
          :key="`${platform}:${account}`"
          v-model="draft.picked"
          :platform="platform"
          :account="account"
        />
      </template>
      <div v-else-if="source === 'group'" class="space-y-3">
        <template v-if="draft.group">
          <p class="text-slate-300">
            <b class="text-white">{{ draft.group.people.length }}</b> người từ nhóm
            <b class="text-white">{{ draft.group.name }}</b>
          </p>
          <p class="line-clamp-2 text-xs text-slate-400">
            {{ draft.group.people.slice(0, 20).map((p) => p.name || 'Chưa rõ tên').join(', ') }}
          </p>
        </template>
        <p v-else class="text-xs text-slate-400">Quét một nhóm rồi chọn người muốn chào.</p>
        <RouterLink
          to="/zalo/groups"
          class="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
        >
          <ScanSearch class="h-3.5 w-3.5" /> {{ draft.group ? 'Quét lại hoặc chọn nhóm khác' : 'Quét nhóm' }}
        </RouterLink>
      </div>
      <template v-else-if="platform !== 'page'">
        <textarea
          v-model="draft.list"
          rows="6"
          :aria-label="HOW[platform].label"
          :placeholder="`Mỗi dòng một người, thêm tên sau dấu phẩy nếu có\n${HOW[platform].hint}`"
          class="w-full resize-y rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm"
        />
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span>
            <b class="text-slate-100">{{ parsed.people.length }}</b> người<template
              v-if="parsed.repeated"
              >, bỏ {{ parsed.repeated }} người trùng</template
            >
          </span>
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 font-semibold text-slate-200 hover:bg-slate-800"
            @click="fileInput?.click()"
          >
            <Upload class="h-3.5 w-3.5" /> Tải tệp .txt, .csv
          </button>
          <input ref="fileInput" type="file" accept=".txt,.csv,text/plain,text/csv" class="hidden" @change="readFile" />
        </div>
        <p v-if="parsed.bad.length" class="text-xs break-words text-amber-200">
          {{ parsed.bad.length }} dòng không đọc được, sẽ bị bỏ qua:
          {{ parsed.bad.slice(0, 3).map((b) => b.slice(0, 40)).join(' · ') }}
        </p>
      </template>
    </section>

    <section :class="card">
      <h2 class="text-sm font-bold text-white">Lời chào</h2>
      <ChatOutreachMessages
        :key="`${platform}:${account}`"
        :draft="draft"
        :text-only="Boolean(textOnlyName(platform))"
        :sample-name="people.find((p) => p.name)?.name || 'Nguyễn Minh Anh'"
      />
    </section>

    <section :class="card">
      <h2 class="text-sm font-bold text-white">Cách gửi</h2>
      <div class="flex flex-wrap items-center gap-2 text-sm text-slate-300">
        <span>Mỗi người cách nhau từ</span>
        <input v-model.number="draft.minSec" type="number" inputmode="numeric" aria-label="Ít nhất bao nhiêu giây" :class="small" />
        <span>đến</span>
        <input v-model.number="draft.maxSec" type="number" inputmode="numeric" aria-label="Nhiều nhất bao nhiêu giây" :class="small" />
        <span>giây</span>
        <span class="flex gap-1">
          <button
            v-for="s in speeds"
            :key="s.label"
            type="button"
            :class="tab(draft.minSec === s.min && draft.maxSec === s.max)"
            @click="Object.assign(draft, { minSec: s.min, maxSec: s.max })"
          >
            {{ s.label }}
          </button>
        </span>
      </div>
      <label class="flex flex-wrap items-center gap-2 text-sm text-slate-300">
        Mỗi {{ isPage ? 'Trang' : 'nick' }} gửi tối đa
        <input v-model.number="draft.perNick" type="number" inputmode="numeric" :class="small" />
        người rồi dừng
      </label>
      <label class="flex cursor-pointer items-center gap-2.5 text-sm text-slate-300">
        <input v-model="draft.skipSent" type="checkbox" class="accent-sky-500" /> Bỏ qua người đã chào lần
        trước
      </label>
      <label v-if="canSkipKnown" class="flex cursor-pointer items-center gap-2.5 text-sm text-slate-300">
        <input v-model="draft.skipKnown" type="checkbox" class="accent-sky-500" /> Bỏ qua người đã từng trò
        chuyện
      </label>
      <p v-if="!isPage" class="text-xs text-slate-400">
        Nhắn nhiều người lạ dễ bị hạn chế nick. Nên bắt đầu ít người, để khoảng cách dài và soạn vài mẫu khác nhau.
      </p>
      <input
        v-model="draft.name"
        maxlength="80"
        placeholder="Tên chiến dịch (không bắt buộc)"
        aria-label="Tên chiến dịch"
        class="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm"
      />
    </section>

    <p v-if="error" role="alert" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
      {{ error }}
    </p>
    <div class="space-y-2 pb-2">
      <button
        type="button"
        :disabled="busy || Boolean(problem)"
        class="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-default disabled:opacity-40"
        @click="start"
      >
        <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
        <Send v-else class="h-4 w-4" />
        {{ people.length ? `Bắt đầu chào ${people.length} người` : 'Bắt đầu chào khách' }}
      </button>
      <p class="text-center text-xs text-slate-400">
        <template v-if="problem">{{ problem }}</template>
        <template v-else>
          <template v-if="estimate">Gửi hết khoảng {{ estimate }}. </template>
          <template v-if="people.length > room"
            >Sau {{ room }} người sẽ tạm dừng, bấm Chạy tiếp để gửi lượt nữa.</template
          >
          <template v-else>Tắt web điện thoại vẫn gửi tiếp.</template>
        </template>
      </p>
    </div>
  </div>
</template>
