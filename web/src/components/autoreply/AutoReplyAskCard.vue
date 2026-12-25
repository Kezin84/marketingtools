<script setup lang="ts">
import { computed } from 'vue';
import { PackageSearch, TriangleAlert } from 'lucide-vue-next';
import AskSetList from './AskSetList.vue';
import type { AutoReplyAskAnswer, AutoReplyRuleConfig } from '@/types';
import { whoOf, type AutoReplyChannel } from '@/utils/autoReplyMenu';

const props = defineProps<{ workerOutdated: boolean; channel: AutoReplyChannel }>();
const who = computed(() => whoOf(props.channel));
const rule = defineModel<AutoReplyRuleConfig>('rule', { required: true });

const ANSWERS: { value: AutoReplyAskAnswer; label: string; hint: string }[] = [
  { value: 'check', label: 'Báo chờ kiểm tra', hint: 'An toàn nhất, không hứa còn hay hết.' },
  { value: 'yes', label: 'Có', hint: 'Hợp khi hàng gần như lúc nào cũng có.' },
  { value: 'no', label: 'Không', hint: 'Dùng khi đang hết hàng hoặc nghỉ bán.' },
];
</script>

<template>
  <div class="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 lg:p-5">
    <div class="flex items-center justify-between gap-3">
      <div class="flex items-center gap-2.5">
        <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
          <PackageSearch class="h-4.5 w-4.5" />
        </div>
        <div>
          <h3 class="text-sm font-bold text-white">3. Khách hỏi hàng có hay không</h3>
          <p class="text-[11px] text-slate-400">Trả lời ngay để giữ khách, rồi nhắc bạn vào trả lời thật.</p>
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-label="Bật trả lời khi khách hỏi hàng"
        :aria-checked="rule.askEnabled"
        class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
        :class="rule.askEnabled ? 'bg-amber-500' : 'bg-slate-700'"
        @click="rule.askEnabled = !rule.askEnabled"
      >
        <span
          class="inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform"
          :class="rule.askEnabled ? 'translate-x-5.5' : 'translate-x-1'"
        />
      </button>
    </div>

    <div v-if="rule.askEnabled" class="space-y-4 border-t border-slate-800 pt-3.5">
      <p
        v-if="workerOutdated"
        class="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-amber-200"
      >
        <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />
        <span>Worker trên điện thoại chưa có tính năng này. Bạn lưu trước được, phần này chỉ chạy sau khi cập nhật worker.</span>
      </p>

      <div>
        <p class="font-semibold text-slate-200">
          Bộ từ khoá riêng<span v-if="rule.askSets.length" class="font-normal text-slate-400"> · {{ rule.askSets.length }} bộ</span>
        </p>
        <p class="mb-2 text-[11px] text-slate-400">
          Khách nhắn trúng từ khoá nào thì trả lời theo bộ đó. Hỏi hai món một lúc thì trả lời cả hai.
        </p>
        <AskSetList v-model="rule.askSets" />
      </div>

      <div>
        <p class="mb-1.5 font-semibold text-slate-200">Không trúng bộ nào mà khách hỏi "có … không", "còn … không" thì trả lời</p>
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <button
            v-for="a in ANSWERS"
            :key="a.value"
            type="button"
            :aria-pressed="rule.askDefault === a.value"
            class="rounded-xl border px-3.5 py-2.5 text-left transition"
            :class="
              rule.askDefault === a.value
                ? 'border-amber-500/60 bg-amber-500/15'
                : 'border-slate-800 bg-slate-950/60 hover:border-slate-600'
            "
            @click="rule.askDefault = a.value"
          >
            <span class="block font-bold" :class="rule.askDefault === a.value ? 'text-amber-200' : 'text-slate-200'">{{ a.label }}</span>
            <span class="block text-[11px] text-slate-400">{{ a.hint }}</span>
          </button>
        </div>
        <p v-if="rule.askDefault === 'yes'" class="mt-2 flex items-start gap-1.5 text-[11px] text-amber-300">
          <TriangleAlert class="mt-px h-3.5 w-3.5 shrink-0" />
          <span>Máy sẽ nói có với mọi món khách hỏi, kể cả món đã hết hoặc món bạn không bán.</span>
        </p>
      </div>

      <div class="grid grid-cols-1 gap-3" :class="rule.askDefault === 'check' ? '' : 'lg:grid-cols-2'">
        <label v-if="rule.askDefault !== 'check'" class="block">
          <span class="mb-1 block text-[11px] text-slate-400">Câu trả lời khi khách hỏi còn hàng không</span>
          <textarea
            data-spin="many"
            v-model="rule.askReplies[rule.askDefault]"
            rows="3"
            data-spin-max="500"
            maxlength="3000"
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-amber-500"
          />
        </label>
        <label class="block">
          <span class="mb-1 block text-[11px] text-slate-400">
            {{ rule.askDefault === 'check' ? 'Câu báo chờ' : 'Câu báo chờ, dùng khi khách hỏi giá hoặc hỏi chuyện khác' }}
          </span>
          <textarea
            data-spin="many"
            v-model="rule.askReplies.check"
            rows="3"
            data-spin-max="500"
            maxlength="3000"
            class="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-amber-500"
          />
        </label>
      </div>

      <label class="flex cursor-pointer items-start gap-2.5">
        <input v-model="rule.askPhotos" type="checkbox" class="mt-0.5 h-4 w-4 shrink-0 accent-amber-500" />
        <span>
          <span class="block font-medium text-slate-100">Khách gửi ảnh cũng coi là hỏi còn món đó không</span>
          <span class="block text-[11px] text-slate-400">Bỏ chọn nếu khách hay gửi ảnh chuyển khoản hoặc ảnh khác.</span>
        </span>
      </label>

      <ul class="list-disc space-y-1 pl-4 text-[11px] text-slate-400">
        <li>Khách gõ sai tên món thì vẫn được trả lời bằng câu mặc định. Từ khoá không cần gõ thêm bản không dấu.</li>
        <li>Từ khoá dài được ưu tiên: khách hỏi "tôm hùm" thì không trả lời nhầm bộ "tôm".</li>
        <li>Mỗi bộ trả lời một khách một lần trong 30 phút. Khi bạn đang rep tay thì {{ who }} im.</li>
        <li>Hỏi giá, giảm giá, ship hoặc câu khác thì luôn dùng câu báo chờ, trừ khi khớp một mục trong menu.</li>
        <li>Câu báo chờ chỉ gửi một lần trong 30 phút, khách hỏi dồn cũng không bị lặp.</li>
        <li>Trong khung giờ ở phần 6 chỉ bộ từ khoá còn trả lời, câu mặc định thì nhường cho tin theo giờ.</li>
        <li v-pre>Dùng được {name} là tên khách, {nick} là tên nick. Đừng hỏi số lượng ở đây: khách nhắn "2" sẽ bị hiểu là chọn mục 2 của menu.</li>
      </ul>
    </div>
  </div>
</template>
