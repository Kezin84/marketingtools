<script setup lang="ts">
import { computed } from 'vue';
import { UserCheck } from 'lucide-vue-next';
import type { AutoReplyRuleConfig } from '@/types';
import { whoOf, type AutoReplyChannel } from '@/utils/autoReplyMenu';

const props = defineProps<{ channel: AutoReplyChannel }>();
const who = computed(() => whoOf(props.channel));
const rule = defineModel<AutoReplyRuleConfig>('rule', { required: true });

const WAIT_PRESETS = [5, 10, 15, 30];
const PAUSE_CHOICES = [1, 3, 6, 12, 24, 48, 72];
const pauseChoices = computed(() =>
  [...new Set([...PAUSE_CHOICES, rule.value.menuPauseHours])].sort((a, b) => a - b)
);
</script>

<template>
  <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 lg:p-5">
    <div class="flex items-center justify-between gap-3">
      <div class="flex items-center gap-2.5">
        <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-500/15 text-teal-400 ring-1 ring-teal-500/30">
          <UserCheck class="h-4.5 w-4.5" />
        </div>
        <div>
          <h3 class="text-sm font-bold text-white">4. Khi cần người thật trả lời</h3>
          <p class="text-[11px] text-slate-400">Dùng chung cho menu (phần 2) và khách hỏi hàng (phần 3).</p>
        </div>
      </div>
    </div>

    <div class="space-y-3 border-t border-slate-800 pt-3.5">
      <label class="block">
        <span class="mb-1 block text-[11px] text-slate-400">Bạn rep tay hoặc khách gặp người thật thì {{ who }} ngừng tự trả lời menu và câu hỏi hàng trong</span>
        <select
          v-model.number="rule.menuPauseHours"
          class="w-full max-w-60 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-teal-500"
        >
          <option v-for="h in pauseChoices" :key="h" :value="h">{{ h }} giờ</option>
        </select>
      </label>

      <div class="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-3">
        <div class="flex items-center justify-between gap-3">
          <div>
            <p class="font-semibold text-slate-100">Nhắc khi khách chờ lâu</p>
            <p class="mt-0.5 text-[11px] text-slate-400">
              Khách chọn mục "Chuyển người thật" hoặc hỏi hàng mà chưa ai rep thì báo lại về máy bạn. Bạn rep là thôi nhắc.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Bật nhắc khi khách chờ lâu"
            :aria-checked="rule.waitAlertEnabled"
            class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
            :class="rule.waitAlertEnabled ? 'bg-teal-500' : 'bg-slate-700'"
            @click="rule.waitAlertEnabled = !rule.waitAlertEnabled"
          >
            <span
              class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
              :class="rule.waitAlertEnabled ? 'translate-x-5.5' : 'translate-x-1'"
            />
          </button>
        </div>

        <div v-if="rule.waitAlertEnabled" class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-slate-300">Chờ quá</span>
            <button
              v-for="m in WAIT_PRESETS"
              :key="m"
              type="button"
              :aria-pressed="rule.waitAlertMinutes === m"
              class="rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition"
              :class="
                rule.waitAlertMinutes === m
                  ? 'border-teal-500/60 bg-teal-500/20 text-teal-200'
                  : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              "
              @click="rule.waitAlertMinutes = m"
            >
              {{ m }}
            </button>
            <input
              v-model.number="rule.waitAlertMinutes"
              type="number"
              min="1"
              max="1440"
              aria-label="Số phút chờ"
              class="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-center font-bold text-white outline-none focus:border-teal-500"
            />
            <span class="text-slate-300">phút</span>
          </div>
          <label class="flex items-center gap-1.5 text-slate-300">
            Nhắc tối đa
            <select
              v-model.number="rule.waitAlertTimes"
              class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 outline-none focus:border-teal-500"
            >
              <option v-for="n in 10" :key="n" :value="n">{{ n }} lần</option>
            </select>
          </label>
        </div>
      </div>
    </div>
  </div>
</template>
