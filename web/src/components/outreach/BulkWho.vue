<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Check,
  ClipboardPaste,
  Contact,
  Loader2,
  MessagesSquare,
  ShieldCheck,
  Upload,
  UsersRound,
} from 'lucide-vue-next';
import BulkFace from '@/components/outreach/BulkFace.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import PickDialog from '@/components/page/PickDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import { makeTarget, MANY, type BulkForm, type BulkNick, type BulkSource } from '@/utils/bulkForm';
import type { BulkPeople } from '@/utils/bulkPeople';
import type { BulkPlan } from '@/utils/bulkPlan';
import { useChatPlatform } from '@/utils/chatPlatform';
import type { CrmPlatform } from '@/utils/crmTarget';
import { readPeople, type GroupPerson } from '@/utils/groupMembers';

/** Bước 1: lấy khách từ đâu, chọn nhóm khách nào, bỏ qua ai. */
const props = defineProps<{
  platform: CrmPlatform;
  account: string;
  nicks: BulkNick[];
  form: BulkForm;
  people: BulkPeople;
  plan: BulkPlan;
  modern: boolean;
  /** Đủ rộng để bày hết các mục thành một hàng */
  wide: boolean;
  icons: boolean;
}>();
const emit = defineEmits<{ list: [] }>();

const inbox = useInboxStore();
const toast = useToastStore();
const { source, chips, result, pasted, loading, error } = props.people;

const SOURCES: Record<BulkSource, { label: string; icon: typeof Contact }> = {
  crm: { label: 'Khách hàng', icon: Contact },
  chats: { label: 'Cuộc trò chuyện', icon: MessagesSquare },
  group: { label: 'Trong nhóm', icon: UsersRound },
  paste: { label: 'Dán danh sách', icon: ClipboardPaste },
};
const SINCE = [
  { days: 0, label: 'Từ trước tới giờ' },
  { days: 7, label: '7 ngày qua' },
  { days: 30, label: '30 ngày qua' },
];

// Nhiều nhãn quá thì chỉ bày vài nhãn đầu, nhãn đang bật luôn hiện
const MAX_CHIPS = 10;
const allChips = ref(false);
const shownChips = computed(() =>
  allChips.value || chips.value.length <= MAX_CHIPS + 2
    ? chips.value
    : chips.value.filter((c, i) => i < MAX_CHIPS || props.people.pick.value.chips.includes(c.id))
);

const dropped = computed(() => {
  const { same, sent, bad } = result.value;
  const parts = [
    same && `${same} người trùng`,
    sent && `${sent} người nhắn ở đợt trước`,
    bad && `${bad} khách bom hàng`,
  ].filter(Boolean);
  return parts.length ? `Đã bỏ ${parts.join(', ')}` : '';
});
const note = computed(() => {
  const n = result.value.people.length;
  if (n) return dropped.value || 'Không bị trùng ai';
  if (dropped.value) return dropped.value;
  if (source.value === 'paste') return 'Mỗi dòng một người, có kèm tên cũng được';
  if (source.value === 'group' && !props.form.group) return 'Chọn một nhóm để lấy thành viên';
  return 'Bấm các nhãn ở trên, hoặc mở danh sách để chọn từng người';
});
const skips = computed(() => {
  const f = props.form;
  return [f.skipSent, props.plan.strangers.value && f.skipKnown, canBad.value && f.skipBad].filter(
    Boolean
  ).length;
});
const canBad = computed(() => props.modern || props.platform === 'telegram');

// ---- Trong nhóm ----
const MAX_MEMBERS = 3000;
const picking = ref(false);
const reading = ref(0);
const scope = computed(
  () => new Set(props.account === MANY ? props.nicks.map((n) => n.id) : [props.account])
);
const nickName = (id: string): string => props.nicks.find((n) => n.id === id)?.name || '';
const groups = computed(() => {
  const by = (id: string): string => (props.account === MANY ? nickName(id) : '');
  if (props.platform === 'page') return [];
  if (props.platform === 'telegram') {
    return inbox.conversations
      .filter(
        (c) => c.category !== 'dm' && c.chatType !== 'private' && scope.value.has(c.accountId)
      )
      .map((c) => ({ id: `${c.accountId}|${c.chatId}`, title: c.chatTitle, sub: by(c.accountId) }));
  }
  return useChatPlatform(props.platform)
    .store.rows.filter((r) => !r.dm && scope.value.has(r.account))
    .map((r) => ({ id: `${r.account}|${r.id}`, title: r.name, sub: by(r.account) }));
});
let turn = 0;
async function useGroup(id: string): Promise<void> {
  picking.value = false;
  if (props.platform === 'page') return;
  const { platform, form } = props;
  const [account, chat] = [id.slice(0, id.indexOf('|')), id.slice(id.indexOf('|') + 1)];
  const name = groups.value.find((g) => g.id === id)?.title || 'Nhóm';
  const at = ++turn;
  reading.value = at;
  try {
    const found = new Map<string, GroupPerson>();
    let hidden = false;
    for (let from: number | null = 0; from !== null && found.size < MAX_MEMBERS;) {
      const page = await readPeople(platform, account, chat, '', from);
      if (at !== turn) return;
      for (const m of page.members) found.set(m.id, m);
      hidden ||= page.hidden;
      from = page.members.length ? page.next : null;
    }
    const others = [...found.values()].filter(
      (m) => !m.me && !props.nicks.some((n) => n.id === m.id) && !/bot$/i.test(m.username || '')
    );
    // Telegram chỉ cho nhắn người lạ khi người đó có @tên
    const open = platform === 'telegram' ? others.filter((m) => m.username) : others;
    const left = others.length - open.length;
    form.group = {
      account,
      chat,
      name,
      note: [
        left && `${left} người không đặt @tên nên không nhắn được`,
        hidden && 'Nhóm giấu danh sách nên chỉ thấy một phần',
      ]
        .filter(Boolean)
        .join('. '),
      people: open.map((m) =>
        makeTarget({
          to:
            platform === 'telegram'
              ? m.username!
              : platform === 'zalo'
                ? `u${m.id}`
                : `person:${m.id}`,
          name: m.name,
          avatar: m.avatar || '',
          account: platform === 'telegram' ? '' : account,
          username: platform === 'telegram' ? m.username! : '',
          chatId: platform === 'telegram' ? m.id : '',
          photoBy: platform === 'telegram' && m.hasPhoto ? account : '',
          admin: Boolean(m.role),
        })
      ),
    };
    form.picks.group = { chips: ['all'], plus: [], minus: [] };
  } catch (err) {
    if (at === turn) toast.error((err as Error).message);
  } finally {
    if (at === turn) reading.value = 0;
  }
}

// ---- Dán danh sách ----
const HINT: Record<CrmPlatform, string> = {
  telegram: '@tenkhach, Chị Lan\nt.me/khachsi',
  messenger: 'facebook.com/tenkhach, Chị Lan',
  page: '',
  zalo: '0901234567, Chị Lan\n0912345678',
  instagram: '@tenkhach, Chị Lan',
  threads: '@tenkhach, Chị Lan',
  whatsapp: '0901234567, Chị Lan\n+84912345678',
};
const file = ref<HTMLInputElement | null>(null);
const showBad = ref(false);
async function readFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const picked = input.files?.[0];
  input.value = '';
  if (!picked) return;
  const text = (await picked.text().catch(() => '')).replace(/^\uFEFF/, '').trim();
  if (!text) return toast.error('Tệp này không có nội dung hoặc không đọc được.');
  const { form } = props;
  form.list = [form.list.trim(), text].filter(Boolean).join('\n');
}
</script>

<template>
  <BulkStep :n="1" title="Gửi cho ai">
    <template #end>
      <ChipPop :label="skips ? 'Bỏ qua ai' : 'Không bỏ ai'" :icon="ShieldCheck">
        <p class="mb-3 font-semibold text-white">Bỏ qua những ai</p>
        <div class="space-y-3.5">
          <div class="flex items-center justify-between gap-3">
            <span>Người đã nhắn ở đợt trước</span>
            <SwitchToggle v-model="form.skipSent" label="Bỏ người đã nhắn ở đợt trước" />
          </div>
          <div v-if="form.skipSent && modern" class="flex flex-wrap gap-1.5">
            <button
              v-for="s in SINCE"
              :key="s.days"
              type="button"
              class="chip"
              :class="form.skipDays === s.days ? 'is-on' : ''"
              :aria-pressed="form.skipDays === s.days"
              @click="form.skipDays = s.days"
            >
              {{ s.label }}
            </button>
          </div>
          <div v-if="plan.strangers.value" class="flex items-center justify-between gap-3">
            <span>Người đã từng trò chuyện</span>
            <SwitchToggle v-model="form.skipKnown" label="Bỏ người đã từng trò chuyện" />
          </div>
          <div v-if="canBad" class="flex items-center justify-between gap-3">
            <span>Khách có nhãn Bom hàng</span>
            <SwitchToggle v-model="form.skipBad" label="Bỏ khách có nhãn Bom hàng" />
          </div>
        </div>
      </ChipPop>
    </template>

    <template v-if="people.sources.value.length > 1">
      <div v-if="wide" class="flex">
        <div
          role="tablist"
          aria-label="Lấy khách từ đâu"
          class="no-scrollbar flex min-w-0 gap-1 overflow-x-auto rounded-xl bg-[#0e1621] p-1"
        >
          <button
            v-for="s in people.sources.value"
            :key="s"
            type="button"
            role="tab"
            :aria-selected="source === s"
            class="flex h-[34px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold transition"
            :class="
              source === s
                ? 'bg-(--chat-own) text-white'
                : 'text-[#b7c4d1] hover:bg-white/5 hover:text-white'
            "
            @click="form.source = s"
          >
            <component :is="SOURCES[s].icon" v-if="icons" class="h-4 w-4" /> {{ SOURCES[s].label }}
          </button>
        </div>
      </div>
      <ChipPop
        v-else
        over="Lấy khách từ"
        :label="SOURCES[source].label"
        :icon="SOURCES[source].icon"
      >
        <template #default="{ close }">
          <button
            v-for="s in people.sources.value"
            :key="s"
            type="button"
            class="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2.5 text-left font-semibold hover:bg-white/6"
            :class="source === s ? 'text-white' : 'text-slate-300'"
            @click="
              form.source = s;
              close();
            "
          >
            <component :is="SOURCES[s].icon" class="h-4.5 w-4.5" />
            <span class="flex-1">{{ SOURCES[s].label }}</span>
            <Check v-if="source === s" class="h-4 w-4 text-(--chat-tick)" />
          </button>
        </template>
      </ChipPop>
    </template>

    <div v-if="source === 'group'" class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="pbtn max-w-full min-w-0"
        :disabled="Boolean(reading)"
        @click="picking = true"
      >
        <Loader2 v-if="reading" class="h-4 w-4 animate-spin" />
        <UsersRound v-else class="h-4 w-4 shrink-0" />
        <span class="truncate">{{
          reading ? 'Đang đọc thành viên' : form.group ? form.group.name : 'Chọn nhóm'
        }}</span>
      </button>
      <span v-if="form.group?.note" class="text-xs text-[#93a3b4]">{{ form.group.note }}</span>
    </div>
    <div v-if="source === 'paste'" class="space-y-2">
      <textarea
        v-model="form.list"
        rows="4"
        aria-label="Danh sách người nhận"
        :placeholder="HINT[platform]"
        class="field block max-h-60 min-h-24 resize-y !text-base leading-normal lg:!text-sm"
      />
      <div class="flex flex-wrap items-center gap-2 text-[13px]">
        <button type="button" class="chip" @click="file?.click()">
          <Upload class="h-3.5 w-3.5" /> Tải tệp lên
        </button>
        <button
          v-if="pasted.bad.length"
          type="button"
          class="chip !text-[#ffc857]"
          :aria-expanded="showBad"
          @click="showBad = !showBad"
        >
          {{ pasted.bad.length }} dòng không đọc được
        </button>
        <span v-if="pasted.repeated" class="text-[#93a3b4]">{{ pasted.repeated }} dòng bị lặp</span>
      </div>
      <p
        v-if="showBad && pasted.bad.length"
        class="max-h-28 overflow-y-auto rounded-xl bg-[#0e1621] px-3 py-2 text-xs break-words whitespace-pre-line text-slate-400"
      >
        {{ pasted.bad.slice(0, 50).join('\n') }}
      </p>
      <input ref="file" type="file" accept=".txt,.csv,text/*" class="hidden" @change="readFile" />
    </div>

    <div v-if="shownChips.length" class="flex flex-wrap gap-1.5">
      <button
        v-for="c in shownChips"
        :key="c.id"
        type="button"
        class="chip max-w-full"
        :class="people.pick.value.chips.includes(c.id) ? 'is-on' : ''"
        :aria-pressed="people.pick.value.chips.includes(c.id)"
        @click="people.toggleChip(c.id)"
      >
        <Check v-if="people.pick.value.chips.includes(c.id)" class="h-3.5 w-3.5" />
        <span class="truncate">{{ c.label }}</span>
        <span class="tabular-nums opacity-80">{{ c.n }}</span>
      </button>
      <button
        v-if="shownChips.length < chips.length"
        type="button"
        class="chip"
        @click="allChips = true"
      >
        Thêm {{ chips.length - shownChips.length }} nhãn
      </button>
    </div>

    <p v-if="error" class="flex flex-wrap items-center gap-2 text-[13px] text-[#ffb4a8]">
      <span class="min-w-0 break-words">{{ error }}</span>
      <button type="button" class="chip" @click="people.reload()">Tải lại</button>
    </p>
    <div class="flex min-h-9 items-center gap-x-3 gap-y-1.5" :class="wide ? '' : 'flex-wrap'">
      <span v-if="result.people.length" class="flex shrink-0 pl-2" style="--av: 32px">
        <span
          v-for="p in result.people.slice(0, wide ? 6 : 4)"
          :key="p.key"
          class="-ml-2 rounded-full ring-2 ring-[#17212b]"
          ><BulkFace :platform="platform" :person="p"
        /></span>
      </span>
      <Loader2 v-else-if="loading" class="h-5 w-5 shrink-0 animate-spin text-[#93a3b4]" />
      <div class="min-w-0 flex-1" aria-live="polite">
        <p class="font-semibold text-white">
          {{
            result.people.length
              ? `${result.people.length} người${wide ? ' sẽ nhận' : ''}`
              : loading
                ? 'Đang tải danh sách'
                : 'Chưa chọn ai'
          }}
        </p>
        <p v-if="wide" class="text-[13px] text-[#93a3b4]">{{ note }}</p>
      </div>
      <button
        v-if="people.all.value.length"
        type="button"
        class="shrink-0 cursor-pointer py-1 text-[13px] text-(--chat-tick) hover:underline"
        @click="emit('list')"
      >
        Xem danh sách
      </button>
      <p v-if="!wide" class="basis-full text-[13px] text-[#93a3b4]">{{ note }}</p>
    </div>
    <p v-if="form.skipSent && people.sentError.value" class="text-xs text-[#ffc857]">
      Chưa hỏi được điện thoại ai đã nhắn ở đợt trước. Lúc gửi, điện thoại vẫn tự bỏ những người đó.
    </p>
  </BulkStep>
  <PickDialog
    v-if="picking"
    title="Lấy thành viên từ nhóm nào"
    :rows="groups"
    @close="picking = false"
    @pick="useGroup"
  />
</template>
