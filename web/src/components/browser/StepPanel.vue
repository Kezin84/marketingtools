<script setup lang="ts">
import { computed, provide, ref } from 'vue';
import { Copy, Image as ImageIcon, Plus, Trash2 } from 'lucide-vue-next';
import FlowFields from '@/components/browser/flow/FlowFields.vue';
import SampleCard from '@/components/browser/flow/SampleCard.vue';
import SampleDialog from '@/components/browser/flow/SampleDialog.vue';
import TextBox from '@/components/browser/flow/TextBox.vue';
import NumberPair from '@/components/browser/NumberPair.vue';
import WordChips from '@/components/browser/WordChips.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { NAMES } from '@/utils/pcFlowContext';
import { sampleKey, STEP_SAMPLES } from '@/utils/pcStepSamples';
import { kindOf, namesBefore, ownName, soleVar } from '@/utils/pcSteps';
import type { PcWorkflowStep } from '@/utils/pcWorkflowApi';

/**
 * Các ô sửa của một bước. Bước và dữ liệu là bản nháp của trang Kịch bản, sửa thẳng vào đó,
 * bấm Lưu ở trang mới ghi lại.
 */
const props = defineProps<{
  step: PcWorkflowStep;
  vars: Record<string, string>;
  /** Cả kịch bản, để biết trước bước này máy đã nhớ những gì */
  steps: PcWorkflowStep[];
  /** Chỉ hiện các ô sửa, dùng khi đang chạy từng bước */
  plain?: boolean;
}>();
const emit = defineEmits<{ after: []; copy: []; remove: [] }>();

const type = computed(() => props.step.type);
provide(
  NAMES,
  computed(() => namesBefore(props.steps, props.step.id, props.vars))
);
/** Bước gõ chữ của kịch bản cũ tìm ô bằng mã thì vẫn sửa theo bảng cũ */
const fresh = computed(
  () =>
    Boolean(kindOf(type.value).fields) &&
    !(type.value === 'type_text' && props.step.params.selector)
);
const sample = computed(() => sampleKey(type.value, props.step.params));
const sampleOn = ref(false);
const zoom = ref(false);
/** Ô ghi {{ten}} thì đọc và sửa dữ liệu chung tên đó */
function text(key: string, fallback = '') {
  return computed({
    get: () => {
      const raw = props.step.params[key];
      const name = soleVar(raw);
      return name && name in props.vars ? props.vars[name]! : String(raw ?? fallback);
    },
    set: (v: string) => {
      const name = soleVar(props.step.params[key]);
      if (name && name in props.vars) props.vars[name] = v;
      else props.step.params[key] = v;
    },
  });
}
const urls = text('urls');
const include = text('includeKeywords');
const exclude = text('excludeKeywords');
const typed = text('text');
const texts = text('texts');
const urlCount = computed(() => urls.value.split(/[\r\n,]+/).filter((x) => x.trim()).length);

const get = (key: string, fallback: number): number => {
  const n = Number(props.step.params[key] ?? fallback);
  return Number.isFinite(n) ? n : fallback;
};
const flag = (key: string, fallback: boolean): boolean => {
  const v = props.step.params[key];
  return typeof v === 'boolean' ? v : fallback;
};
const set = (key: string, v: unknown): void => {
  props.step.params[key] = v;
};
const name = computed({
  get: () => ownName(props.step),
  set: (v: string) => {
    props.step.label = v;
  },
});
const chance = computed({
  get: () => props.step.chance ?? 100,
  set: (v: number) => {
    props.step.chance = Number(v);
  },
});
const CHANCES = [100, 90, 80, 70, 60, 50, 40, 30, 20, 10];
const chances = computed(() =>
  CHANCES.includes(chance.value) ? CHANCES : [...CHANCES, chance.value].sort((a, b) => b - a)
);
const SWITCHES: Partial<Record<PcWorkflowStep['type'], Array<[string, string, boolean]>>> = {
  type_text: [['pressEnter', 'Gõ xong bấm Enter', false]],
  scan_keywords: [
    ['ignoreSponsored', 'Bỏ qua bài quảng cáo', true],
    ['autoExpandSeeMore', 'Bấm "Xem thêm" để đọc hết bài', true],
    ['notifyTelegram', 'Báo qua Telegram', true],
  ],
  surf_feed: [
    ['expandSeeMore', 'Bấm "Xem thêm" ở bài dài', true],
    ['viewPhotos', 'Mở ảnh xem rồi đóng', true],
    ['likeEnabled', 'Thả thích vài bài', false],
  ],
};
</script>

<template>
  <div class="space-y-4.5">
    <div v-if="STEP_SAMPLES[sample] && !plain">
      <button
        type="button"
        class="chip"
        :class="sampleOn ? 'is-on' : ''"
        :aria-expanded="sampleOn"
        @click="sampleOn = !sampleOn"
      >
        <ImageIcon class="h-3.5 w-3.5" />
        Xem ảnh mẫu
      </button>
      <SampleCard v-if="sampleOn" :kind="sample" brief class="mt-2.5" @open="zoom = true" />
      <SampleDialog v-if="zoom" :kind="sample" @close="zoom = false" />
    </div>
    <FlowFields v-if="fresh" :step="step" :vars="vars" />
    <template v-else-if="type === 'open_url'">
      <TextBox v-model="urls" label="Địa chỉ trang" :rows="3" ph="Mỗi dòng một trang" />
      <label v-if="urlCount > 1" class="block">
        <span class="mb-1.5 block font-semibold text-white">Có nhiều trang thì</span>
        <select
          class="field"
          :value="step.params.pickMode || 'first'"
          @change="set('pickMode', ($event.target as HTMLSelectElement).value)"
        >
          <option value="first">Chỉ mở trang đầu</option>
          <option value="sequence">Lần lượt từng trang</option>
          <option value="random">Mỗi lần một trang bất kỳ</option>
        </select>
      </label>
    </template>

    <template v-else-if="type === 'click_text'">
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Chữ trên nút</span>
        <input v-model="texts" type="text" class="field" placeholder="Ví dụ: Đăng nhập, Log in" />
        <span class="mt-1.5 block text-xs text-[#93a3b4]"
          >Ghi nhiều chữ cách nhau dấu phẩy, thấy chữ nào bấm chữ đó.</span
        >
      </label>
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Tìm ở đâu</span>
        <select
          class="field"
          :value="step.params.scope || 'article'"
          @change="set('scope', ($event.target as HTMLSelectElement).value)"
        >
          <option value="page">Cả trang</option>
          <option value="article">Trong bài viết</option>
        </select>
      </label>
    </template>

    <label v-else-if="type === 'click_selector'" class="block">
      <span class="mb-1.5 block font-semibold text-white">Mã của nút</span>
      <input
        type="text"
        class="field font-mono"
        spellcheck="false"
        placeholder="button[type=submit]"
        :value="step.params.selector"
        @input="set('selector', ($event.target as HTMLInputElement).value)"
      />
      <span class="mt-1.5 block text-xs text-[#93a3b4]"
        >Mã CSS, chỉ dùng khi nút không có chữ.</span
      >
    </label>

    <template v-else-if="type === 'type_text'">
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Nội dung gõ</span>
        <textarea v-model="typed" rows="3" class="field" />
      </label>
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Mã của ô</span>
        <input
          type="text"
          class="field font-mono"
          spellcheck="false"
          placeholder="input[name=q]"
          :value="step.params.selector"
          @input="set('selector', ($event.target as HTMLInputElement).value)"
        />
      </label>
    </template>

    <NumberPair
      v-else-if="type === 'wait' || type === 'view_photo'"
      :label="type === 'wait' ? 'Nghỉ bao lâu' : 'Xem bao lâu'"
      unit="giây"
      :from="get('minSec', 3)"
      :to="get('maxSec', 6)"
      @update:from="set('minSec', $event)"
      @update:to="set('maxSec', $event)"
    />

    <template v-else-if="type === 'loop'">
      <div>
        <p class="mb-1.5 font-semibold text-white">Lặp tới khi nào</p>
        <div class="flex gap-1.5">
          <button
            v-for="m in [
              { id: 'count', label: 'Đủ số lần' },
              { id: 'duration', label: 'Hết giờ' },
            ]"
            :key="m.id"
            type="button"
            class="chip"
            :class="(step.params.mode === 'count' ? 'count' : 'duration') === m.id ? 'is-on' : ''"
            @click="set('mode', m.id)"
          >
            {{ m.label }}
          </button>
        </div>
      </div>
      <NumberPair
        v-if="step.params.mode === 'count'"
        label="Số lần"
        unit="lần"
        :max="500"
        :from="get('minTimes', 3)"
        :to="get('maxTimes', 6)"
        @update:from="set('minTimes', $event)"
        @update:to="set('maxTimes', $event)"
      />
      <NumberPair
        v-else
        label="Số phút"
        unit="phút"
        :max="180"
        :from="get('minMinutes', 3)"
        :to="get('maxMinutes', 5)"
        @update:from="set('minMinutes', $event)"
        @update:to="set('maxMinutes', $event)"
      />
    </template>

    <template v-else-if="type === 'scan_keywords'">
      <div>
        <p class="mb-2 font-semibold text-white">Bắt bài có chữ</p>
        <WordChips v-model="include" tone="good" label="chữ cần bắt" />
      </div>
      <div>
        <p class="mb-2 font-semibold text-white">Bỏ qua bài có chữ</p>
        <WordChips v-model="exclude" tone="bad" label="chữ bỏ qua" />
      </div>
    </template>

    <template v-else-if="type === 'surf_feed'">
      <NumberPair
        label="Lướt bao lâu"
        unit="phút"
        :max="180"
        :from="get('minMinutes', 3)"
        :to="get('maxMinutes', 6)"
        @update:from="set('minMinutes', $event)"
        @update:to="set('maxMinutes', $event)"
      />
      <NumberPair
        label="Dừng đọc mỗi lần cuộn"
        unit="giây"
        :max="300"
        :from="get('minPauseSec', 4)"
        :to="get('maxPauseSec', 16)"
        @update:from="set('minPauseSec', $event)"
        @update:to="set('maxPauseSec', $event)"
      />
    </template>

    <div
      v-for="[key, label, fallback] in (!fresh && SWITCHES[type]) || []"
      :key="key"
      class="flex items-center justify-between gap-3"
    >
      <span>{{ label }}</span>
      <SwitchToggle
        :model-value="flag(key, fallback)"
        :label="label"
        @update:model-value="(v) => set(key, v)"
      />
    </div>
    <label
      v-if="type === 'surf_feed' && flag('likeEnabled', false)"
      class="flex items-center justify-between gap-3"
    >
      <span>Mỗi lượt thích tối đa</span>
      <span class="flex items-center gap-2 text-[#93a3b4]">
        <input
          type="number"
          min="0"
          max="30"
          class="field !w-19 text-center"
          :value="get('maxLikes', 2)"
          @change="
            set(
              'maxLikes',
              Math.max(0, Math.min(30, Number(($event.target as HTMLInputElement).value) || 0))
            )
          "
        />
        bài
      </span>
    </label>

    <div v-if="!plain" class="space-y-3.5 border-t border-white/8 pt-4">
      <label v-if="type !== 'loop'" class="block">
        <span class="mb-1.5 block font-semibold text-white">Tên bước</span>
        <input v-model="name" type="text" class="field" :placeholder="kindOf(type).name" />
      </label>
      <label class="flex items-center justify-between gap-3">
        <span>Có làm bước này không</span>
        <select v-model="chance" class="field !w-auto">
          <option v-for="c in chances" :key="c" :value="c">
            {{
              c === 100
                ? 'Lần nào cũng làm'
                : c % 10
                  ? `${c} trên 100 lần`
                  : `${c / 10} trên 10 lần`
            }}
          </option>
        </select>
      </label>
      <div class="flex items-center justify-between gap-3">
        <span>Bật bước này</span>
        <SwitchToggle
          :model-value="step.enabled"
          label="Bật bước này"
          @update:model-value="(v) => (step.enabled = v)"
        />
      </div>
    </div>
    <div v-if="!plain" class="flex flex-wrap gap-2">
      <button type="button" class="pbtn" @click="emit('after')">
        <Plus class="h-4 w-4" />
        Thêm bước sau
      </button>
      <button
        type="button"
        class="pbtn"
        title="Chép bước này"
        aria-label="Chép bước này"
        @click="emit('copy')"
      >
        <Copy class="h-4 w-4" />
      </button>
      <button type="button" class="pbtn is-bad" @click="emit('remove')">
        <Trash2 class="h-4 w-4" />
        Xoá
      </button>
    </div>
  </div>
</template>
