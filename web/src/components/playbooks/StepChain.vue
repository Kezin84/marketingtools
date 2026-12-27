<script setup lang="ts">
import { computed } from 'vue';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  CornerDownRight,
  Hand,
  Loader2,
  Pause,
  PencilLine,
  Play,
  RotateCcw,
  SkipForward,
  Trash2,
  X,
  Zap,
} from 'lucide-vue-next';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import { useAccountsStore } from '@/stores/accounts';
import type { PlaybookRunDoc, PlaybookStepDef } from '@/types';
import type { MoreItem } from '@/utils/moreMenu';
import { clockOf } from '@/utils/postCalendar';
import { kindOf, needsPress, sayScope, sayStep, stepIsFor } from '@/utils/playbooks';

/** Các việc xếp dọc theo thứ tự. Có `run` thì hiện việc nào xong, việc nào đang làm của nick đó. */
const props = defineProps<{
  steps: PlaybookStepDef[];
  run?: PlaybookRunDoc | null;
  now?: number;
  busy?: boolean;
}>();
const emit = defineEmits<{
  open: [index: number];
  move: [index: number, by: -1 | 1];
  copy: [index: number];
  remove: [index: number];
  act: [
    action: 'approve_step' | 'run_step_now' | 'skip_step' | 'retry_step' | 'jump_to_step',
    index: number,
  ];
  tick: [index: number, item: number];
  mode: [index: number];
}>();
const accounts = useAccountsStore();
const nameOf = (id: string): string => accounts.getAccountById(id)?.nick || 'nick đã xoá';
const at = computed(() => props.run?.currentStepIndex ?? -1);

type Tone = 'good' | 'wait' | 'bad' | 'now' | 'mute' | 'plain';
const DOT: Record<Tone, string> = {
  good: 'bg-[#1f7a45]',
  wait: 'bg-[#8a5d10]',
  bad: 'bg-[#a03434]',
  now: 'bg-(--chat-main)',
  mute: 'bg-[#33424f]',
  plain: 'bg-(--chat-main)',
};
const TAG: Record<Tone, string> = {
  good: 'bg-[#1f7a45]/35 text-[#7ee0a0]',
  wait: 'bg-[#8a5d10]/45 text-[#ffc857]',
  bad: 'bg-[#a03434]/45 text-[#ffb4a8]',
  now: 'bg-white/15 text-white',
  mute: 'bg-white/8 text-slate-300',
  plain: '',
};
function countdown(to: number): string {
  const s = Math.ceil((to - (props.now || Date.now())) / 1000);
  if (s <= 0) return 'Sắp làm';
  if (s < 60) return `Làm sau ${s} giây`;
  if (s < 3600) return `Làm sau ${Math.floor(s / 60)} phút ${s % 60} giây`;
  return `Làm lúc ${clockOf(to)}`;
}
function stateOf(s: PlaybookStepDef, i: number): { tag: string; tone: Tone } {
  const run = props.run;
  if (!run) return { tag: needsPress(s) ? 'Chờ bấm mới làm' : '', tone: 'plain' };
  if (i < at.value) {
    const log = run.logs.filter((l) => l.stepIndex === i && l.status !== 'awaiting_approval');
    const last = log.sort((a, b) => b.at - a.at)[0];
    if (last?.status === 'skipped') return { tag: 'Đã bỏ qua', tone: 'mute' };
    if (last?.status === 'failed') return { tag: 'Lỗi', tone: 'bad' };
    return { tag: last ? `Xong lúc ${clockOf(last.at)}` : 'Xong', tone: 'good' };
  }
  if (!stepIsFor(s, run.accountId)) return { tag: 'Nick này không làm', tone: 'mute' };
  if (i > at.value || run.status === 'cancelled') {
    return { tag: run.status === 'cancelled' ? 'Không làm nữa' : 'Đang chờ', tone: 'mute' };
  }
  if (run.status === 'awaiting_approval') return { tag: 'Chờ bấm', tone: 'wait' };
  if (run.status === 'failed') return { tag: 'Lỗi', tone: 'bad' };
  if (run.status === 'paused') return { tag: 'Tạm dừng', tone: 'wait' };
  return {
    tag:
      run.nextStepAt && run.nextStepAt > (props.now || 0) ? countdown(run.nextStepAt) : 'Đang làm',
    tone: 'now',
  };
}
const rows = computed(() => props.steps.map((s, i) => ({ s, i, ...stateOf(s, i) })));
const sub = (s: PlaybookStepDef): string => {
  const who = props.run ? '' : sayScope(s, nameOf);
  return [sayStep(s, props.run?.accountId), who].filter(Boolean).join(' · ');
};
function menu(s: PlaybookStepDef, i: number): MoreItem[] {
  if (!props.run) {
    return [
      { label: 'Sửa', icon: PencilLine, run: () => emit('open', i) },
      { label: 'Đưa lên', icon: ArrowUp, disabled: i === 0, run: () => emit('move', i, -1) },
      {
        label: 'Đưa xuống',
        icon: ArrowDown,
        disabled: i === props.steps.length - 1,
        run: () => emit('move', i, 1),
      },
      { label: 'Nhân đôi', icon: Copy, run: () => emit('copy', i) },
      { label: 'Bỏ việc này', icon: Trash2, run: () => emit('remove', i) },
    ];
  }
  return [
    { label: 'Sửa riêng cho nick này', icon: PencilLine, run: () => emit('open', i) },
    ...(s.type === 'manual_sop'
      ? []
      : [
          needsPress(s)
            ? { label: 'Đổi thành tự làm', icon: Zap, run: () => emit('mode', i) }
            : { label: 'Đổi thành chờ bấm', icon: Hand, run: () => emit('mode', i) },
        ]),
    ...(i === at.value
      ? []
      : [
          {
            label: i < at.value ? 'Làm lại từ việc này' : 'Nhảy tới việc này',
            icon: i < at.value ? RotateCcw : CornerDownRight,
            run: () => emit('act', 'jump_to_step', i),
          },
        ]),
  ];
}
const iconOf = (s: PlaybookStepDef, i: number, tone: Tone) => {
  if (tone === 'good') return Check;
  if (tone === 'bad') return X;
  if (i === at.value && tone === 'wait') {
    return props.run?.status === 'paused' ? Pause : Hand;
  }
  return kindOf(s.type).icon;
};
</script>

<template>
  <ol class="mx-auto w-full max-w-[620px]">
    <li v-for="{ s, i, tag, tone } in rows" :key="s.id" class="relative flex gap-4 pb-4 last:pb-0">
      <span
        v-if="i < rows.length - 1"
        class="absolute top-10 -bottom-0 left-[19px] w-[3px]"
        :class="run && i < at ? 'bg-[#1f7a45]' : 'bg-[#33424f]'"
        aria-hidden="true"
      />
      <span
        class="relative mt-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white"
        :class="DOT[tone]"
        ><component :is="iconOf(s, i, tone)" class="h-5 w-5"
      /></span>
      <div
        class="min-w-0 flex-1 overflow-hidden rounded-2xl text-slate-100"
        :class="run && i === at && tone !== 'mute' ? 'bg-(--chat-own)' : 'bg-[#17212b]'"
      >
        <div class="flex items-center gap-1 pr-1.5">
          <button
            type="button"
            class="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl py-3 pl-4 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--chat-tick)"
            :aria-label="`Sửa việc ${i + 1}: ${s.title}`"
            @click="emit('open', i)"
          >
            <span class="min-w-0 flex-1 basis-40">
              <span class="block truncate text-[14.5px] font-bold">{{
                s.title || kindOf(s.type).label
              }}</span>
              <span class="mt-0.5 line-clamp-2 block text-[13px] text-[#b7c4d1]">{{ sub(s) }}</span>
            </span>
            <span
              v-if="tag"
              class="shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums"
              :class="TAG[tone] || 'bg-[#8a5d10]/45 text-[#ffc857]'"
              >{{ tag }}</span
            >
          </button>
          <MoreMenu :items="menu(s, i)" :label="`Việc khác với ${s.title}`" />
        </div>
        <div v-if="run && i === at && run.status !== 'cancelled'" class="space-y-3 px-4 pb-3.5">
          <p
            v-if="run.lastError || run.waitingReason"
            class="text-[13px]"
            :class="run.lastError ? 'text-[#ffb4a8]' : 'text-[#c9d6e2]'"
          >
            {{ run.lastError || run.waitingReason }}
          </p>
          <div v-if="s.config?.sopChecklist?.length" class="space-y-1.5">
            <label
              v-for="(item, k) in s.config.sopChecklist"
              :key="k"
              class="flex cursor-pointer items-start gap-2.5 text-sm"
            >
              <input
                type="checkbox"
                class="mt-0.5 h-4 w-4 accent-(--chat-tick)"
                :checked="(s.config.sopCheckedIndices || []).includes(k)"
                @change="emit('tick', i, k)"
              />
              <span
                :class="
                  (s.config.sopCheckedIndices || []).includes(k) ? 'line-through opacity-65' : ''
                "
                >{{ item }}</span
              >
            </label>
          </div>
          <div v-if="run.status !== 'completed'" class="flex flex-wrap gap-2">
            <button
              v-if="run.status === 'awaiting_approval'"
              type="button"
              class="pbtn is-main ring-1 ring-white/20"
              :disabled="busy"
              @click="emit('act', 'approve_step', i)"
            >
              <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
              <Check v-else-if="s.type === 'manual_sop'" class="h-4 w-4" />
              <Play v-else class="h-4 w-4" />
              {{ s.type === 'manual_sop' ? 'Đã làm xong' : 'Cho chạy' }}
            </button>
            <button
              v-if="run.status === 'failed'"
              type="button"
              class="pbtn is-main"
              :disabled="busy"
              @click="emit('act', 'retry_step', i)"
            >
              <RotateCcw class="h-4 w-4" /> Thử lại
            </button>
            <button
              v-if="run.status === 'running' && run.nextStepAt"
              type="button"
              class="pbtn"
              title="Không chờ nữa, làm việc này luôn"
              :disabled="busy"
              @click="emit('act', 'run_step_now', i)"
            >
              <Zap class="h-4 w-4" /> Làm luôn
            </button>
            <button
              v-if="run.status !== 'running'"
              type="button"
              class="pbtn"
              :disabled="busy"
              @click="emit('act', 'skip_step', i)"
            >
              <SkipForward class="h-4 w-4" /> Bỏ qua
            </button>
          </div>
        </div>
      </div>
    </li>
  </ol>
</template>
