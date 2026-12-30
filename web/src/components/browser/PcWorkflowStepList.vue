<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowDown, ArrowUp, Copy, Plus, Repeat, Trash2 } from 'lucide-vue-next';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import {
  createBlankStep,
  STEP_CATALOG,
  stepMetaOf,
  type PcWorkflowStep,
  type PcWorkflowStepType,
  type PcWorkflowTarget,
} from '@/utils/pcWorkflowApi';

defineOptions({ name: 'PcWorkflowStepList' });

const props = withDefaults(
  defineProps<{
    steps: PcWorkflowStep[];
    target: PcWorkflowTarget;
    depth?: number;
  }>(),
  { depth: 0 }
);

const emit = defineEmits<{
  'update:steps': [next: PcWorkflowStep[]];
}>();

const availableTypes = computed(() =>
  STEP_CATALOG.filter((s) => {
    if (s.type === 'loop' && props.depth >= 2) return false;
    return s.target === 'both' || s.target === props.target;
  })
);

const pickType = ref<PcWorkflowStepType>(
  props.target === 'android' ? 'android_swipe' : 'scan_keywords'
);

function cloneList(): PcWorkflowStep[] {
  return JSON.parse(JSON.stringify(props.steps)) as PcWorkflowStep[];
}

function addStep(): void {
  const next = cloneList();
  next.push(createBlankStep(pickType.value));
  emit('update:steps', next);
}

function removeStep(idx: number): void {
  const next = cloneList();
  next.splice(idx, 1);
  emit('update:steps', next);
}

function duplicateStep(idx: number): void {
  const next = cloneList();
  const copy = JSON.parse(JSON.stringify(next[idx])) as PcWorkflowStep;
  copy.id = `st_${Math.random().toString(36).slice(2, 9)}`;
  next.splice(idx + 1, 0, copy);
  emit('update:steps', next);
}

function moveStep(idx: number, delta: -1 | 1): void {
  const to = idx + delta;
  if (to < 0 || to >= props.steps.length) return;
  const next = cloneList();
  const [item] = next.splice(idx, 1);
  next.splice(to, 0, item!);
  emit('update:steps', next);
}

function patchStep(idx: number, fn: (step: PcWorkflowStep) => void): void {
  const next = cloneList();
  const s = next[idx];
  if (!s) return;
  fn(s);
  emit('update:steps', next);
}

function paramStr(s: PcWorkflowStep, key: string, fallback = ''): string {
  const v = s.params?.[key];
  return v === undefined || v === null ? fallback : String(v);
}

function paramNum(s: PcWorkflowStep, key: string, fallback: number): number {
  const n = Number(s.params?.[key]);
  return Number.isFinite(n) ? n : fallback;
}

function paramBool(s: PcWorkflowStep, key: string, fallback: boolean): boolean {
  const v = s.params?.[key];
  return typeof v === 'boolean' ? v : fallback;
}
</script>

<template>
  <div class="space-y-2.5">
    <div
      v-for="(step, idx) in steps"
      :key="step.id"
      class="rounded-xl border p-3 transition"
      :class="
        step.type === 'loop'
          ? 'border-sky-500/35 bg-sky-500/6'
          : step.type === 'scan_keywords'
            ? 'border-emerald-500/35 bg-emerald-500/6'
            : 'border-white/10 bg-[#0e1621]'
      "
      :style="{ opacity: step.enabled ? 1 : 0.55 }"
    >
      <!-- Thanh tiêu đề bước -->
      <div class="flex flex-wrap items-center gap-2">
        <span
          class="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white/10 font-mono text-xs font-bold text-white"
        >
          {{ idx + 1 }}
        </span>
        <span
          class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold"
          :class="
            step.type === 'scan_keywords'
              ? 'bg-emerald-500/20 text-emerald-200'
              : step.type === 'loop'
                ? 'bg-sky-500/20 text-sky-200'
                : 'bg-white/10 text-slate-200'
          "
        >
          <Repeat v-if="step.type === 'loop'" class="h-3 w-3" />
          {{ stepMetaOf(step.type).label }}
        </span>
        <input
          :value="step.label || ''"
          type="text"
          class="min-w-36 flex-1 rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-semibold text-white outline-none hover:border-white/15 focus:border-(--chat-accent) focus:bg-[#17212b]"
          placeholder="Tên gợi nhớ cho bước..."
          @input="patchStep(idx, (s) => (s.label = ($event.target as HTMLInputElement).value))"
        />

        <label class="flex items-center gap-1 text-[11px] text-[#93a3b4]" title="Xác suất thực hiện bước này">
          <span>Tỉ lệ</span>
          <input
            :value="step.chance ?? 100"
            type="number"
            min="1"
            max="100"
            class="w-12 rounded-md border border-white/10 bg-[#17212b] px-1.5 py-0.5 text-center text-xs text-white"
            @input="
              patchStep(
                idx,
                (s) => (s.chance = Math.max(1, Math.min(100, Number(($event.target as HTMLInputElement).value) || 100)))
              )
            "
          />
          <span>%</span>
        </label>

        <SwitchToggle
          :model-value="step.enabled"
          label="Bật bước này"
          small
          @update:model-value="(v) => patchStep(idx, (s) => (s.enabled = v))"
        />

        <div class="flex items-center gap-0.5">
          <button
            type="button"
            class="icon-btn !h-7 !w-7"
            title="Lên trên"
            :disabled="idx === 0"
            @click="moveStep(idx, -1)"
          >
            <ArrowUp class="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            class="icon-btn !h-7 !w-7"
            title="Xuống dưới"
            :disabled="idx === steps.length - 1"
            @click="moveStep(idx, 1)"
          >
            <ArrowDown class="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            class="icon-btn !h-7 !w-7"
            title="Nhân đôi bước"
            @click="duplicateStep(idx)"
          >
            <Copy class="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            class="icon-btn !h-7 !w-7 text-[#ffb4a8]"
            title="Xóa bước"
            @click="removeStep(idx)"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <!-- Tham số chi tiết theo từng loại bước -->
      <div class="mt-2.5 space-y-2 text-xs">
        <!-- OPEN URL -->
        <template v-if="step.type === 'open_url'">
          <textarea
            :value="paramStr(step, 'urls')"
            rows="2"
            class="field font-mono text-xs"
            placeholder="Mỗi dòng 1 link URL hoặc dùng biến {{group_urls}}"
            @input="patchStep(idx, (s) => (s.params.urls = ($event.target as HTMLTextAreaElement).value))"
          />
          <div class="flex items-center gap-2 text-[#93a3b4]">
            <span>Nếu có nhiều link:</span>
            <select
              :value="paramStr(step, 'pickMode', 'first')"
              class="field !w-auto !py-1 text-xs"
              @change="patchStep(idx, (s) => (s.params.pickMode = ($event.target as HTMLSelectElement).value))"
            >
              <option value="first">Mở link đầu tiên</option>
              <option value="sequence">Lần lượt từng link</option>
              <option value="random">Chọn ngẫu nhiên 1 link</option>
            </select>
          </div>
        </template>

        <!-- WAIT -->
        <template v-else-if="step.type === 'wait'">
          <div class="flex flex-wrap items-center gap-2 text-[#93a3b4]">
            <span>Chờ ngẫu nhiên từ</span>
            <input
              :value="paramNum(step, 'minSec', 3)"
              type="number"
              min="1"
              max="300"
              class="field !w-20 !py-1 text-center text-xs"
              @input="patchStep(idx, (s) => (s.params.minSec = Number(($event.target as HTMLInputElement).value) || 1))"
            />
            <span>đến</span>
            <input
              :value="paramNum(step, 'maxSec', 8)"
              type="number"
              min="1"
              max="600"
              class="field !w-20 !py-1 text-center text-xs"
              @input="patchStep(idx, (s) => (s.params.maxSec = Number(($event.target as HTMLInputElement).value) || 1))"
            />
            <span>giây</span>
          </div>
        </template>

        <!-- SCROLL -->
        <template v-else-if="step.type === 'scroll'">
          <div class="flex flex-wrap items-center gap-3 text-[#93a3b4]">
            <span class="flex items-center gap-1.5">
              Cuộn từ
              <input
                :value="paramNum(step, 'minFlicks', 2)"
                type="number"
                min="1"
                max="15"
                class="field !w-16 !py-1 text-center text-xs"
                @input="patchStep(idx, (s) => (s.params.minFlicks = Number(($event.target as HTMLInputElement).value) || 1))"
              />
              đến
              <input
                :value="paramNum(step, 'maxFlicks', 4)"
                type="number"
                min="1"
                max="20"
                class="field !w-16 !py-1 text-center text-xs"
                @input="patchStep(idx, (s) => (s.params.maxFlicks = Number(($event.target as HTMLInputElement).value) || 1))"
              />
              nhịp
            </span>
            <label class="flex items-center gap-1.5">
              <SwitchToggle
                :model-value="paramBool(step, 'allowScrollBack', true)"
                label="Cuộn ngược ngẫu nhiên"
                small
                @update:model-value="(v) => patchStep(idx, (s) => (s.params.allowScrollBack = v))"
              />
              <span>Thỉnh thoảng cuộn ngược nhẹ</span>
            </label>
          </div>
        </template>

        <!-- SCAN KEYWORDS -->
        <template v-else-if="step.type === 'scan_keywords'">
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <label class="block text-[11px] font-semibold text-emerald-300">
                Từ khóa cần bắt (phân cách bằng dấu phẩy hoặc xuống dòng, dùng được &#123;&#123;keywords&#125;&#125;)
              </label>
              <textarea
                :value="paramStr(step, 'includeKeywords', '{{keywords}}')"
                rows="2"
                class="field mt-1 text-xs"
                placeholder="cần mua, cần tìm, ai biết chỗ, báo giá..."
                @input="patchStep(idx, (s) => (s.params.includeKeywords = ($event.target as HTMLTextAreaElement).value))"
              />
            </div>
            <div>
              <label class="block text-[11px] font-semibold text-amber-300">
                Từ khóa loại trừ (bỏ qua nếu bài chứa)
              </label>
              <textarea
                :value="paramStr(step, 'excludeKeywords', '{{exclude_keywords}}')"
                rows="2"
                class="field mt-1 text-xs"
                placeholder="tuyển dụng, bán sỉ, tuyển ctv..."
                @input="patchStep(idx, (s) => (s.params.excludeKeywords = ($event.target as HTMLTextAreaElement).value))"
              />
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-4 pt-1 text-[#b7c4d1]">
            <label class="flex items-center gap-1.5">
              <SwitchToggle
                :model-value="paramBool(step, 'ignoreSponsored', true)"
                label="Bỏ bài Được tài trợ"
                small
                @update:model-value="(v) => patchStep(idx, (s) => (s.params.ignoreSponsored = v))"
              />
              <span>Bỏ bài quảng cáo</span>
            </label>
            <label class="flex items-center gap-1.5">
              <SwitchToggle
                :model-value="paramBool(step, 'autoExpandSeeMore', true)"
                label="Tự bấm Xem thêm"
                small
                @update:model-value="(v) => patchStep(idx, (s) => (s.params.autoExpandSeeMore = v))"
              />
              <span>Tự bấm Xem thêm</span>
            </label>
            <label class="flex items-center gap-1.5">
              <SwitchToggle
                :model-value="paramBool(step, 'notifyTelegram', true)"
                label="Báo về Telegram"
                small
                @update:model-value="(v) => patchStep(idx, (s) => (s.params.notifyTelegram = v))"
              />
              <span>Bắn báo Telegram</span>
            </label>
          </div>
        </template>

        <!-- CLICK TEXT -->
        <template v-else-if="step.type === 'click_text'">
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
            <input
              :value="paramStr(step, 'texts')"
              type="text"
              class="field !py-1.5 text-xs"
              placeholder="Chữ trên nút, vd: Xem thêm, See more"
              @input="patchStep(idx, (s) => (s.params.texts = ($event.target as HTMLInputElement).value))"
            />
            <select
              :value="paramStr(step, 'scope', 'article')"
              class="field !w-auto !py-1.5 text-xs"
              @change="patchStep(idx, (s) => (s.params.scope = ($event.target as HTMLSelectElement).value))"
            >
              <option value="article">Trong bài viết</option>
              <option value="page">Toàn trang</option>
            </select>
          </div>
        </template>

        <!-- CLICK SELECTOR -->
        <template v-else-if="step.type === 'click_selector'">
          <input
            :value="paramStr(step, 'selector')"
            type="text"
            class="field !py-1.5 font-mono text-xs"
            placeholder="VD: button[aria-label='Đóng']"
            @input="patchStep(idx, (s) => (s.params.selector = ($event.target as HTMLInputElement).value))"
          />
        </template>

        <!-- TYPE TEXT -->
        <template v-else-if="step.type === 'type_text'">
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              :value="paramStr(step, 'selector')"
              type="text"
              class="field !py-1.5 font-mono text-xs"
              placeholder="CSS selector ô nhập liệu"
              @input="patchStep(idx, (s) => (s.params.selector = ($event.target as HTMLInputElement).value))"
            />
            <input
              :value="paramStr(step, 'text')"
              type="text"
              class="field !py-1.5 text-xs"
              placeholder="Nội dung gõ (hỗ trợ {{bien}})"
              @input="patchStep(idx, (s) => (s.params.text = ($event.target as HTMLInputElement).value))"
            />
          </div>
          <label class="flex items-center gap-1.5 text-[#93a3b4]">
            <SwitchToggle
              :model-value="paramBool(step, 'pressEnter', false)"
              label="Bấm Enter sau khi gõ"
              small
              @update:model-value="(v) => patchStep(idx, (s) => (s.params.pressEnter = v))"
            />
            <span>Bấm phím Enter sau khi gõ xong</span>
          </label>
        </template>

        <!-- VIEW PHOTO -->
        <template v-else-if="step.type === 'view_photo'">
          <div class="flex items-center gap-2 text-[#93a3b4]">
            <span>Mở ảnh xem từ</span>
            <input
              :value="paramNum(step, 'minSec', 3)"
              type="number"
              min="2"
              max="30"
              class="field !w-16 !py-1 text-center text-xs"
              @input="patchStep(idx, (s) => (s.params.minSec = Number(($event.target as HTMLInputElement).value) || 2))"
            />
            <span>đến</span>
            <input
              :value="paramNum(step, 'maxSec', 6)"
              type="number"
              min="2"
              max="60"
              class="field !w-16 !py-1 text-center text-xs"
              @input="patchStep(idx, (s) => (s.params.maxSec = Number(($event.target as HTMLInputElement).value) || 3))"
            />
            <span>giây rồi đóng</span>
          </div>
        </template>

        <!-- NOTIFY -->
        <template v-else-if="step.type === 'notify'">
          <input
            :value="paramStr(step, 'message')"
            type="text"
            class="field !py-1.5 text-xs"
            placeholder="Nội dung gửi Telegram (dùng được {{profile}}, {{url}}, {{hits}})"
            @input="patchStep(idx, (s) => (s.params.message = ($event.target as HTMLInputElement).value))"
          />
        </template>

        <!-- ANDROID LAUNCH APP -->
        <template v-else-if="step.type === 'android_launch_app'">
          <select
            :value="paramStr(step, 'app', 'tiktok')"
            class="field !w-auto !py-1.5 text-xs"
            @change="patchStep(idx, (s) => (s.params.app = ($event.target as HTMLSelectElement).value))"
          >
            <option value="facebook">Facebook</option>
            <option value="facebook_lite">Facebook Lite</option>
            <option value="tiktok">TikTok</option>
            <option value="instagram">Instagram</option>
            <option value="threads">Threads</option>
            <option value="zalo">Zalo</option>
            <option value="shopee">Shopee</option>
            <option value="{{app}}">Dùng biến &#123;&#123;app&#125;&#125;</option>
          </select>
        </template>

        <!-- ANDROID SWIPE -->
        <template v-else-if="step.type === 'android_swipe'">
          <div class="flex items-center gap-2 text-[#93a3b4]">
            <span>Hướng vuốt:</span>
            <select
              :value="paramStr(step, 'direction', 'up')"
              class="field !w-auto !py-1 text-xs"
              @change="patchStep(idx, (s) => (s.params.direction = ($event.target as HTMLSelectElement).value))"
            >
              <option value="up">Vuốt lên (lướt tiếp)</option>
              <option value="down">Vuốt xuống (quay lại trên)</option>
              <option value="left">Vuốt sang trái</option>
              <option value="right">Vuốt sang phải</option>
            </select>
          </div>
        </template>

        <!-- ANDROID TAP -->
        <template v-else-if="step.type === 'android_tap'">
          <div class="flex items-center gap-2 text-[#93a3b4]">
            <span>Chạm tọa độ X:</span>
            <input
              :value="paramNum(step, 'xPercent', 50)"
              type="number"
              min="0"
              max="100"
              class="field !w-16 !py-1 text-center text-xs"
              @input="patchStep(idx, (s) => (s.params.xPercent = Number(($event.target as HTMLInputElement).value) || 0))"
            />
            <span>% · Y:</span>
            <input
              :value="paramNum(step, 'yPercent', 50)"
              type="number"
              min="0"
              max="100"
              class="field !w-16 !py-1 text-center text-xs"
              @input="patchStep(idx, (s) => (s.params.yPercent = Number(($event.target as HTMLInputElement).value) || 0))"
            />
            <span>%</span>
          </div>
        </template>

        <!-- ANDROID KEY -->
        <template v-else-if="step.type === 'android_key'">
          <select
            :value="paramStr(step, 'key', 'back')"
            class="field !w-auto !py-1 text-xs"
            @change="patchStep(idx, (s) => (s.params.key = ($event.target as HTMLSelectElement).value))"
          >
            <option value="back">Quay lại (Back)</option>
            <option value="home">Màn hình chính (Home)</option>
            <option value="recents">Đa nhiệm (Recents)</option>
            <option value="enter">Enter</option>
          </select>
        </template>

        <!-- ANDROID TEXT -->
        <template v-else-if="step.type === 'android_text'">
          <input
            :value="paramStr(step, 'text')"
            type="text"
            class="field !py-1.5 text-xs"
            placeholder="Nội dung gõ (không dấu / số)"
            @input="patchStep(idx, (s) => (s.params.text = ($event.target as HTMLInputElement).value))"
          />
        </template>

        <!-- LOOP (chứa bước con) -->
        <template v-else-if="step.type === 'loop'">
          <div class="flex flex-wrap items-center gap-2 text-[#b7c4d1]">
            <select
              :value="paramStr(step, 'mode', 'duration')"
              class="field !w-auto !py-1 text-xs"
              @change="patchStep(idx, (s) => (s.params.mode = ($event.target as HTMLSelectElement).value))"
            >
              <option value="duration">Lặp theo thời gian (phút)</option>
              <option value="count">Lặp theo số lần</option>
            </select>

            <template v-if="paramStr(step, 'mode', 'duration') === 'count'">
              <span>Từ</span>
              <input
                :value="paramNum(step, 'minTimes', 3)"
                type="number"
                min="1"
                max="500"
                class="field !w-16 !py-1 text-center text-xs"
                @input="patchStep(idx, (s) => (s.params.minTimes = Number(($event.target as HTMLInputElement).value) || 1))"
              />
              <span>đến</span>
              <input
                :value="paramNum(step, 'maxTimes', 6)"
                type="number"
                min="1"
                max="500"
                class="field !w-16 !py-1 text-center text-xs"
                @input="patchStep(idx, (s) => (s.params.maxTimes = Number(($event.target as HTMLInputElement).value) || 1))"
              />
              <span>lần</span>
            </template>
            <template v-else>
              <span>Từ</span>
              <input
                :value="paramNum(step, 'minMinutes', 3)"
                type="number"
                min="1"
                max="120"
                class="field !w-16 !py-1 text-center text-xs"
                @input="patchStep(idx, (s) => (s.params.minMinutes = Number(($event.target as HTMLInputElement).value) || 1))"
              />
              <span>đến</span>
              <input
                :value="paramNum(step, 'maxMinutes', 5)"
                type="number"
                min="1"
                max="180"
                class="field !w-16 !py-1 text-center text-xs"
                @input="patchStep(idx, (s) => (s.params.maxMinutes = Number(($event.target as HTMLInputElement).value) || 1))"
              />
              <span>phút</span>
            </template>
          </div>

          <div class="mt-2.5 border-l-2 border-sky-400/40 pl-3">
            <PcWorkflowStepList
              :steps="step.steps || []"
              :target="target"
              :depth="depth + 1"
              @update:steps="(sub) => patchStep(idx, (s) => (s.steps = sub))"
            />
          </div>
        </template>
      </div>
    </div>

    <!-- Thanh thêm bước -->
    <div class="flex flex-wrap items-center gap-2 pt-1">
      <select v-model="pickType" class="field !w-auto min-w-52 !py-1.5 text-xs">
        <option v-for="item in availableTypes" :key="item.type" :value="item.type">
          {{ item.label }}
        </option>
      </select>
      <button type="button" class="pbtn !py-1.5 text-xs" @click="addStep">
        <Plus class="h-3.5 w-3.5" />
        {{ depth > 0 ? 'Thêm vào vòng lặp' : 'Thêm bước' }}
      </button>
    </div>
  </div>
</template>
