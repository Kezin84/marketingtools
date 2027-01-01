<script setup lang="ts">
import { computed, inject, ref } from 'vue';
import { Crosshair, KeyRound, Plus, X } from 'lucide-vue-next';
import FilesField from '@/components/browser/flow/FilesField.vue';
import KeysField from '@/components/browser/flow/KeysField.vue';
import SecretsDialog from '@/components/browser/flow/SecretsDialog.vue';
import SpotField from '@/components/browser/flow/SpotField.vue';
import TableField from '@/components/browser/flow/TableField.vue';
import TextBox from '@/components/browser/flow/TextBox.vue';
import NumberPair from '@/components/browser/NumberPair.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { usePcFlowStore } from '@/stores/pcFlow';
import { NAMES } from '@/utils/pcFlowContext';
import { soleVar } from '@/utils/pcSteps';
import { kindOf } from '@/utils/pcStepKinds';
import type { PcTarget, PcWorkflowStep } from '@/utils/pcWorkflowApi';

/** Các ô của một bước kiểu mới, vẽ theo danh sách `fields` của loại bước đó. */
const props = defineProps<{ step: PcWorkflowStep; vars: Record<string, string> }>();
const flow = usePcFlowStore();
const names = inject(
  NAMES,
  computed(() => [])
);
const p = computed(() => props.step.params);
const fields = computed(() =>
  (kindOf(props.step.type).fields || []).filter((f) => !f.when || f.when(p.value))
);

const str = (key: string): string => String(p.value[key] ?? '');
const num = (key: string, def: number): number => {
  const n = Number(p.value[key] ?? def);
  return Number.isFinite(n) ? n : def;
};
const bool = (key: string, def: boolean): boolean =>
  typeof p.value[key] === 'boolean' ? (p.value[key] as boolean) : def;
const set = (key: string, v: unknown): void => {
  props.step.params[key] = v;
};
/** Ô chỉ ghi đúng một tên dữ liệu chung thì sửa thẳng dữ liệu đó */
const readText = (key: string): string => {
  const v = soleVar(p.value[key]);
  return v && v in props.vars ? props.vars[v]! : str(key);
};
const writeText = (key: string, text: string): void => {
  const v = soleVar(p.value[key]);
  if (v && v in props.vars) props.vars[v] = text;
  else set(key, text);
};
function setNum(key: string, e: Event, min = 1, max = 600): void {
  const box = e.target as HTMLInputElement;
  const raw = Math.round(Number(box.value));
  const n = Math.max(min, Math.min(max, Number.isFinite(raw) ? raw : min));
  box.value = String(n);
  set(key, n);
}
const columns = computed(() => flow.tables.find((t) => t.id === p.value.tableId)?.cols || []);

// ---- Ô ghi vào bảng ----
type Cell = { col: string; value: string };
const cells = computed(() => (p.value.cells as Cell[] | undefined) || []);
function addCell(): void {
  const used = new Set(cells.value.map((c) => c.col));
  const col = columns.value.find((c) => !used.has(c)) || '';
  // Cột trùng tên với thứ đang nhớ thì điền sẵn luôn
  const same = names.value.find((n) => n.name === col);
  set('cells', [...cells.value, { col, value: same ? `{{${col}}}` : '' }]);
}

// ---- Các món cần đọc trong danh sách ----
type Col = { name: string; take: string; target: PcTarget };
const cols = computed(() => (p.value.cols as Col[] | undefined) || []);
async function pointList(): Promise<void> {
  const { step } = props;
  const res = await flow.askList({ title: 'Chỉ vào một món', stepId: step.id, cols: cols.value });
  if (res) step.params.cols = res;
}

const MODS = [
  ['Control', 'Ctrl'],
  ['Shift', 'Shift'],
  ['Alt', 'Alt'],
] as const;
const mods = computed(() => (p.value.mods as string[] | undefined) || []);
const secretOpen = ref(false);
const namesOf = (kind: string) => names.value.filter((n) => n.kind === kind);
</script>

<template>
  <template v-for="(f, i) in fields" :key="`${f.k}${i}${'key' in f ? f.key : ''}`">
    <SpotField
      v-if="f.k === 'spot'"
      :step="step"
      :vars="vars"
      :name="f.key"
      :words="f.words"
      :label="f.label"
      :optional="f.optional"
    />
    <TextBox
      v-else-if="f.k === 'text'"
      :model-value="readText(f.key)"
      :label="f.label"
      :ph="f.ph"
      :rows="f.rows"
      :hint="f.hint"
      @update:model-value="(v) => writeText(f.key, v)"
    />
    <label v-else-if="f.k === 'name'" class="block">
      <span class="mb-1.5 block font-semibold text-white">{{ f.label }}</span>
      <input
        type="text"
        class="field"
        maxlength="60"
        :value="str(f.key)"
        :placeholder="f.ph"
        @input="set(f.key, ($event.target as HTMLInputElement).value.replace(/[{}]/g, ''))"
      />
      <span v-if="f.hint" class="mt-1.5 block text-[13px] text-[#93a3b4]">{{ f.hint }}</span>
    </label>
    <div v-else-if="f.k === 'choice' && f.of.length <= 5">
      <p class="mb-1.5 font-semibold text-white">{{ f.label }}</p>
      <div class="flex flex-wrap gap-1.5" role="radiogroup" :aria-label="f.label">
        <button
          v-for="[value, text] in f.of"
          :key="value"
          type="button"
          role="radio"
          class="chip"
          :aria-checked="(str(f.key) || f.of[0]![0]) === value"
          :class="(str(f.key) || f.of[0]![0]) === value ? 'is-on' : ''"
          @click="set(f.key, value)"
        >
          {{ text }}
        </button>
      </div>
    </div>
    <label v-else-if="f.k === 'choice'" class="block">
      <span class="mb-1.5 block font-semibold text-white">{{ f.label }}</span>
      <select
        class="field"
        :value="str(f.key) || f.of[0]![0]"
        @change="set(f.key, ($event.target as HTMLSelectElement).value)"
      >
        <option v-for="[value, text] in f.of" :key="value" :value="value">{{ text }}</option>
      </select>
    </label>
    <label v-else-if="f.k === 'num'" class="flex items-center justify-between gap-3">
      <span>{{ f.label }}</span>
      <span class="flex shrink-0 items-center gap-2 text-[#93a3b4]">
        <input
          type="number"
          class="field !w-19 text-center tabular-nums"
          :min="f.min ?? 1"
          :max="f.max"
          :value="num(f.key, f.def)"
          @change="setNum(f.key, $event, f.min, f.max)"
        />
        {{ f.unit }}
      </span>
    </label>
    <NumberPair
      v-else-if="f.k === 'span'"
      :label="f.label"
      :unit="f.unit"
      :min="0"
      :from="num(f.a, f.def[0])"
      :to="num(f.b, f.def[1])"
      @update:from="set(f.a, $event)"
      @update:to="set(f.b, $event)"
    />
    <div v-else-if="f.k === 'switch'" class="flex items-center justify-between gap-3">
      <span>{{ f.label }}</span>
      <SwitchToggle
        :model-value="bool(f.key, f.def)"
        :label="f.label"
        @update:model-value="(v) => set(f.key, v)"
      />
    </div>
    <TableField
      v-else-if="f.k === 'table'"
      :model-value="str(f.key)"
      :label="f.label"
      :optional="step.type === 'read_list'"
      :cols="step.type === 'read_list' ? cols.map((c) => c.name) : undefined"
      @update:model-value="(v) => set(f.key, v)"
    />
    <label v-else-if="f.k === 'column'" class="block">
      <span class="mb-1.5 block font-semibold text-white">{{ f.label }}</span>
      <select
        class="field"
        :value="str(f.key)"
        @change="set(f.key, ($event.target as HTMLSelectElement).value)"
      >
        <option value="">{{ step.type === 'read_list' ? 'Cột đầu tiên' : 'Chọn cột' }}</option>
        <option v-for="c in columns" :key="c" :value="c">{{ c }}</option>
      </select>
    </label>
    <p v-else-if="f.k === 'note'" class="-mt-2 text-[13px] text-[#93a3b4]">{{ f.text }}</p>
    <KeysField
      v-else-if="f.k === 'keys'"
      :combo="step.type === 'hotkey'"
      :model-value="str('keys')"
      @update:model-value="(v) => set('keys', v)"
    />
    <div v-else-if="f.k === 'mods'">
      <p class="mb-1.5 font-semibold text-white">Giữ phím nào</p>
      <div class="flex gap-1.5">
        <button
          v-for="[id, text] in MODS"
          :key="id"
          type="button"
          class="chip"
          :aria-pressed="mods.includes(id)"
          :class="mods.includes(id) ? 'is-on' : ''"
          @click="set('mods', mods.includes(id) ? mods.filter((x) => x !== id) : [...mods, id])"
        >
          {{ text }}
        </button>
      </div>
    </div>
    <FilesField
      v-else-if="f.k === 'files'"
      :model-value="str('files')"
      @update:model-value="(v) => set('files', v)"
    />
    <div v-else-if="f.k === 'secret'">
      <label class="block">
        <span class="mb-1.5 block font-semibold text-white">Gõ thứ gì</span>
        <select
          class="field"
          :value="str('secret')"
          @change="set('secret', ($event.target as HTMLSelectElement).value)"
        >
          <option value="">Chữ tôi ghi</option>
          <option v-for="s in flow.secrets" :key="s.name" :value="s.name">
            Mật khẩu {{ s.name }}
          </option>
          <option
            v-if="str('secret') && !flow.secrets.some((s) => s.name === str('secret'))"
            :value="str('secret')"
          >
            {{ str('secret') }} (đã bị xoá)
          </option>
        </select>
      </label>
      <button type="button" class="chip mt-2" @click="secretOpen = true">
        <KeyRound class="h-3.5 w-3.5" />
        Cất mật khẩu mới
      </button>
      <SecretsDialog
        v-if="secretOpen"
        @close="secretOpen = false"
        @saved="
          (n) => {
            set('secret', n);
            secretOpen = false;
          }
        "
      />
    </div>
    <label v-else-if="f.k === 'image'" class="block">
      <span class="mb-1.5 block font-semibold text-white">Kèm ảnh</span>
      <select
        class="field"
        :value="str('image')"
        @change="set('image', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">Không kèm</option>
        <option v-for="n in namesOf('image')" :key="n.name" :value="n.name">{{ n.name }}</option>
        <option
          v-if="str('image') && !namesOf('image').some((n) => n.name === str('image'))"
          :value="str('image')"
        >
          {{ str('image') }}
        </option>
      </select>
      <span v-if="!namesOf('image').length" class="mt-1.5 block text-[13px] text-[#93a3b4]"
        >Muốn kèm ảnh thì thêm bước Chụp màn hình ở phía trước.</span
      >
    </label>
    <label v-else-if="f.k === 'list'" class="block">
      <span class="mb-1.5 block font-semibold text-white">Danh sách nào</span>
      <select
        class="field"
        :value="str('list')"
        @change="set('list', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">Chọn danh sách</option>
        <option v-for="n in namesOf('list')" :key="n.name" :value="n.name">{{ n.name }}</option>
      </select>
      <span v-if="!namesOf('list').length" class="mt-1.5 block text-[13px] text-[#93a3b4]"
        >Chưa có danh sách nào, thêm bước Đọc cả danh sách ở phía trước.</span
      >
    </label>
    <div v-else-if="f.k === 'cells'">
      <p class="mb-1.5 font-semibold text-white">Ghi những cột nào</p>
      <p v-if="!p.tableId" class="text-[13px] text-[#93a3b4]">Chọn bảng trước đã.</p>
      <template v-else>
        <div v-for="(c, n) in cells" :key="n" class="mb-2 rounded-xl bg-black/20 p-2.5">
          <div class="flex items-center gap-1">
            <select
              class="field"
              :value="c.col"
              :aria-label="`Cột thứ ${n + 1}`"
              @change="c.col = ($event.target as HTMLSelectElement).value"
            >
              <option value="">Chọn cột</option>
              <option v-if="c.col && !columns.includes(c.col)" :value="c.col">
                {{ c.col }} (không còn)
              </option>
              <option v-for="x in columns" :key="x" :value="x">{{ x }}</option>
            </select>
            <button
              type="button"
              class="icon-btn"
              aria-label="Bỏ cột này"
              @click="
                set(
                  'cells',
                  cells.filter((_, k) => k !== n)
                )
              "
            >
              <X class="h-4 w-4" />
            </button>
          </div>
          <TextBox v-model="c.value" label="Ghi gì vào" ph="Trống là xoá ô" />
        </div>
        <button type="button" class="chip" @click="addCell">
          <Plus class="h-3.5 w-3.5" />
          Thêm cột
        </button>
      </template>
    </div>
    <div v-else-if="f.k === 'cols'">
      <p class="mb-1.5 font-semibold text-white">Lấy những gì ở mỗi món</p>
      <div
        v-for="(c, n) in cols"
        :key="n"
        class="mb-2 flex items-center gap-1 rounded-xl bg-black/20 p-2"
      >
        <input
          v-model="c.name"
          type="text"
          class="field"
          maxlength="60"
          :aria-label="`Tên cột thứ ${n + 1}`"
        />
        <select v-model="c.take" class="field !w-auto" :aria-label="`Lấy gì ở ${c.name}`">
          <option value="text">Chữ</option>
          <option value="number">Số</option>
          <option value="link">Link</option>
          <option value="image">Link ảnh</option>
        </select>
        <button
          type="button"
          class="icon-btn"
          :aria-label="`Bỏ ${c.name}`"
          @click="
            set(
              'cols',
              cols.filter((_, k) => k !== n)
            )
          "
        >
          <X class="h-4 w-4" />
        </button>
      </div>
      <button
        type="button"
        class="pbtn w-full"
        :class="cols.length ? '' : 'is-main'"
        @click="pointList"
      >
        <Crosshair class="h-4 w-4" />
        {{ cols.length ? 'Chỉ thêm' : 'Chỉ vào một món' }}
      </button>
    </div>
  </template>
</template>
