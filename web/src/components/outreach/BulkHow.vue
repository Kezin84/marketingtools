<script setup lang="ts">
import { computed } from 'vue';
import { CalendarClock, Check, Tag, Timer, UserRound } from 'lucide-vue-next';
import TimeInput24 from '@/components/common/TimeInput24.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import BulkTags from '@/components/outreach/BulkTags.vue';
import ChipPop from '@/components/page/ChipPop.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useCrmStore } from '@/stores/crm';
import { MANY, type BulkForm, type BulkNick } from '@/utils/bulkForm';
import type { BulkLimits, BulkPlan } from '@/utils/bulkPlan';
import type { CrmPlatform } from '@/utils/crmTarget';
import { shortClock } from '@/utils/restTime';
import { toLocalDateTimeInput } from '@/utils/time';

/** Bước 3: nick nào gửi, nghỉ bao lâu, lúc nào, gửi xong gắn nhãn gì. */
const props = defineProps<{
  platform: CrmPlatform;
  account: string;
  nicks: BulkNick[];
  form: BulkForm;
  plan: BulkPlan;
  limits: BulkLimits;
  modern: boolean;
}>();
const crm = useCrmStore();
const { senders, bound, capped, live, tags } = props.plan;

const unit = computed(() => (props.platform === 'page' ? 'Trang' : 'nick'));
const nameOf = (id: string): string => props.nicks.find((n) => n.id === id)?.name || '';
const many = computed(() => props.account === MANY);
const by = computed(() => {
  const n = senders.value.length;
  const one = nameOf(senders.value[0] || props.account);
  if (bound.value) {
    if (!many.value) return nameOf(props.account);
    return n === 1 ? one : 'Đúng nick của từng khách';
  }
  if (!n) return 'Chưa chọn nick';
  const each = `${props.form.perNick || 0} người`;
  return n > 1 ? `${n} nick, mỗi nick ${each}` : `${one}, tối đa ${each}`;
});
function toggleNick(id: string): void {
  const now = senders.value;
  props.form.nicks = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
}

const SPEEDS = computed(() =>
  props.platform === 'page'
    ? ([
        ['Nhanh', 5, 15],
        ['Vừa', 15, 40],
        ['Chậm', 60, 120],
      ] as const)
    : props.platform === 'telegram'
      ? ([
          ['Nhanh', 20, 40],
          ['An toàn', 45, 90],
          ['Thật chậm', 60, 120],
        ] as const)
      : ([
          ['Nhanh', 60, 120],
          ['An toàn', 120, 240],
          ['Thật chậm', 300, 600],
        ] as const)
);

// ---- Giờ gửi ----
const HOUR = 3600_000;
const quick = computed(() => {
  const at = (days: number, h: number): number => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.setHours(h, 0, 0, 0);
  };
  return [
    { label: 'Tối nay 20:00', at: at(0, 20) },
    { label: 'Sáng mai 8:00', at: at(1, 8) },
    { label: 'Tối mai 20:00', at: at(1, 20) },
  ].filter((q) => q.at > Date.now() + 10 * 60_000);
});
const parts = computed(() =>
  toLocalDateTimeInput(new Date(props.form.startAt || Date.now())).split('T')
);
function setAt(day: string, clock: string): void {
  const at = new Date(`${day}T${clock || '08:00'}`).getTime();
  if (Number.isFinite(at)) props.form.startAt = at;
}
const today = computed(() => toLocalDateTimeInput(new Date()).slice(0, 10));

const tagText = computed(() =>
  tags.value.length
    ? tags.value.map((id) => crm.tagMap[id]?.label || id).join(', ')
    : 'Không gắn nhãn'
);
const picked = computed({ get: () => tags.value, set: (v) => (props.form.tags = v) });
</script>

<template>
  <BulkStep :n="3" title="Cách gửi">
    <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-2">
      <ChipPop over="Gửi bằng" :label="by" :icon="UserRound">
        <p class="font-semibold text-white">Gửi bằng {{ unit }} nào</p>
        <p v-if="bound" class="mt-1.5 text-[13px] text-[#93a3b4]">
          {{
            platform === 'page'
              ? 'Trang chỉ nhắn được khách đã nhắn cho Trang trong 24 giờ qua.'
              : capped
                ? 'Nick đang ở trong nhóm này sẽ nhắn.'
                : 'Mỗi khách do đúng nick đang nói chuyện với khách đó nhắn, nên khách không thấy lạ.'
          }}
        </p>
        <ul v-else-if="many" class="mt-2 -mx-1.5">
          <li v-for="n in nicks" :key="n.id">
            <button
              type="button"
              role="checkbox"
              :aria-checked="senders.includes(n.id)"
              class="flex w-full cursor-pointer items-center gap-3 rounded-lg px-1.5 py-2 text-left hover:bg-white/6"
              @click="toggleNick(n.id)"
            >
              <span
                class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2"
                :class="
                  senders.includes(n.id)
                    ? 'border-(--chat-main) bg-(--chat-main) text-white'
                    : 'border-slate-500 text-transparent'
                "
                ><Check class="h-3 w-3" stroke-width="3.5"
              /></span>
              <span class="min-w-0 flex-1 truncate font-semibold">{{ n.name }}</span>
              <span v-if="n.offline" class="text-xs text-[#ffb4a8]">Đang tắt</span>
              <span v-else-if="n.today" class="text-xs text-[#93a3b4]">đã nhắn {{ n.today }}</span>
            </button>
          </li>
        </ul>
        <p v-else class="mt-1.5 text-[13px] text-[#93a3b4]">
          {{ nameOf(account) }}. Muốn chia cho nhiều nick thì chọn Tất cả nick ở cột bên trái.
        </p>
        <button
          v-if="many && !bound && form.nicks"
          type="button"
          class="chip mt-1"
          @click="form.nicks = null"
        >
          Chọn {{ live.length }} nick đang chạy
        </button>
        <template v-if="capped">
          <label class="mt-3.5 flex flex-wrap items-center gap-2">
            Mỗi {{ unit }} gửi tối đa
            <input
              v-model.number="form.perNick"
              type="number"
              inputmode="numeric"
              min="1"
              :max="limits.maxEach"
              class="field !w-20 text-center"
            />
            người rồi dừng
          </label>
          <p class="mt-2 text-xs text-[#93a3b4]">
            Nhắn nhiều người lạ một lúc dễ bị khoá nick. Nên bắt đầu ít thôi.
          </p>
        </template>
      </ChipPop>

      <ChipPop
        over="Nghỉ giữa hai người"
        :label="`${form.minSec || 0} tới ${form.maxSec || 0} giây`"
        :icon="Timer"
      >
        <p class="font-semibold text-white">Nghỉ giữa hai người</p>
        <div class="mt-2.5 flex flex-wrap gap-1.5">
          <button
            v-for="[name, min, max] in SPEEDS"
            :key="name"
            type="button"
            class="chip"
            :class="form.minSec === min && form.maxSec === max ? 'is-on' : ''"
            :aria-pressed="form.minSec === min && form.maxSec === max"
            @click="
              form.minSec = min;
              form.maxSec = max;
            "
          >
            {{ name }}
          </button>
        </div>
        <div class="mt-3 flex items-center gap-2">
          Từ
          <input
            v-model.number="form.minSec"
            type="number"
            inputmode="numeric"
            aria-label="Ít nhất bao nhiêu giây"
            class="field !w-20 text-center"
          />
          tới
          <input
            v-model.number="form.maxSec"
            type="number"
            inputmode="numeric"
            aria-label="Nhiều nhất bao nhiêu giây"
            class="field !w-20 text-center"
          />
          giây
        </div>
        <label
          v-if="platform === 'telegram'"
          class="mt-4 flex cursor-pointer items-center justify-between gap-3"
        >
          <span>
            Hiện "đang gõ" trước khi gửi
            <small class="block text-xs text-[#93a3b4]">Vài giây, cho giống người thật</small>
          </span>
          <SwitchToggle v-model="form.typing" label="Hiện đang gõ trước khi gửi" />
        </label>
      </ChipPop>

      <ChipPop
        v-if="modern"
        over="Giờ gửi"
        :label="form.startAt ? shortClock(form.startAt) : 'Gửi ngay'"
        :icon="CalendarClock"
      >
        <p class="font-semibold text-white">Giờ gửi</p>
        <div class="mt-2.5 flex flex-wrap gap-1.5">
          <button
            type="button"
            class="chip"
            :class="form.startAt ? '' : 'is-on'"
            :aria-pressed="!form.startAt"
            @click="form.startAt = 0"
          >
            Gửi ngay
          </button>
          <button
            v-for="q in quick"
            :key="q.at"
            type="button"
            class="chip"
            :class="form.startAt === q.at ? 'is-on' : ''"
            :aria-pressed="form.startAt === q.at"
            @click="form.startAt = q.at"
          >
            {{ q.label }}
          </button>
          <button
            v-if="!form.startAt"
            type="button"
            class="chip"
            @click="form.startAt = Math.ceil((Date.now() + HOUR / 2) / (HOUR / 4)) * (HOUR / 4)"
          >
            Giờ khác
          </button>
        </div>
        <div v-if="form.startAt" class="mt-3 flex items-center gap-2">
          <input
            type="date"
            :value="parts[0]"
            :min="today"
            aria-label="Ngày gửi"
            class="field [color-scheme:dark]"
            @change="setAt(($event.target as HTMLInputElement).value, parts[1])"
          />
          <TimeInput24
            class="field !w-auto shrink-0"
            :model-value="parts[1]"
            @update:model-value="setAt(parts[0], $event || '')"
          />
        </div>
        <p class="mt-3 text-xs text-[#93a3b4]">
          Tới giờ điện thoại tự gửi, không cần mở web. Điện thoại phải đang bật.
        </p>
      </ChipPop>

      <ChipPop
        v-if="modern || platform === 'telegram'"
        over="Gửi xong gắn nhãn"
        :label="tagText"
        :icon="Tag"
      >
        <p class="mb-2.5 font-semibold text-white">Gửi xong gắn nhãn cho khách</p>
        <BulkTags v-model="picked" />
      </ChipPop>
    </div>
  </BulkStep>
</template>
