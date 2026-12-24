<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { FlaskConical, Loader2, Save } from 'lucide-vue-next';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useToastStore } from '@/stores/toast';
import { aiApi, type AiSettings, type AiTestResult } from '@/utils/aiApi';

const ai = useAiReplyStore();
const toast = useToastStore();

const form = ref<AiSettings | null>(null);
const saved = ref('');
const apiKey = ref('');
const loadError = ref('');
const saving = ref(false);

const question = ref('');
const testNick = ref('');
const testing = ref(false);
const result = ref<AiTestResult | null>(null);
const testError = ref('');

const dirty = computed(
  () => apiKey.value.trim() !== '' || JSON.stringify(form.value) !== saved.value
);
const testNicks = computed(() => {
  const on = ai.state.accounts.filter((a) => a.mode !== 'off');
  return on.length ? on : ai.state.accounts;
});

const VERDICT = {
  reply: { label: 'Trả lời được', cls: 'bg-emerald-500/15 text-emerald-300' },
  human: { label: 'Chuyển cho bạn', cls: 'bg-amber-500/15 text-amber-300' },
  ignore: { label: 'Không cần trả lời', cls: 'bg-slate-700 text-slate-200' },
};

function fill(s: AiSettings): void {
  form.value = s;
  saved.value = JSON.stringify(s);
}
async function load(): Promise<void> {
  loadError.value = '';
  try {
    fill(await aiApi.settings());
  } catch (err) {
    loadError.value = (err as Error).message;
  }
}
onMounted(load);

async function save(): Promise<void> {
  if (!form.value || saving.value) return;
  saving.value = true;
  try {
    const { keyTail: _tail, maxKnowledge: _max, ...rest } = form.value;
    fill(await ai.act(() => aiApi.saveSettings({ ...rest, apiKey: apiKey.value.trim() })));
    apiKey.value = '';
    toast.success('Đã lưu cài đặt');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

async function test(): Promise<void> {
  if (testing.value || !question.value.trim()) return;
  testing.value = true;
  result.value = null;
  testError.value = '';
  try {
    result.value = await aiApi.test(testNick.value, question.value);
  } catch (err) {
    testError.value = (err as Error).message;
  } finally {
    testing.value = false;
  }
}

const card = 'rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:p-5';
const label = 'block text-sm font-semibold text-slate-200';
const help = 'mt-1 text-xs text-slate-400';
const inputCls =
  'mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm';
const KNOWLEDGE_EXAMPLE = `Ví dụ:
Áo thun đen, 150k, còn size M L XL
Áo thun trắng, 150k, hết hàng
Ship 30k toàn quốc, đơn từ 500k miễn ship, giao 2-4 ngày
Đổi size trong 7 ngày nếu còn tag`;
</script>

<template>
  <p v-if="loadError" class="rounded-xl bg-rose-500/10 p-3 text-sm text-rose-200">
    {{ loadError }}
    <button type="button" class="ml-1 font-semibold underline" @click="load">Thử lại</button>
  </p>
  <p v-else-if="!form" class="flex items-center gap-2 py-8 text-sm text-slate-400">
    <Loader2 class="h-4 w-4 animate-spin text-sky-400" /> Đang tải...
  </p>
  <div v-else class="grid grid-cols-1 items-start gap-5 lg:grid-cols-[1fr_340px]">
    <form class="space-y-5" @submit.prevent="save">
      <section :class="card">
        <label :class="label" for="ai-knowledge">Thông tin shop</label>
        <p :class="help">
          AI chỉ trả lời theo phần này, thiếu thì chuyển cho bạn. Đừng ghi giá nhập hay chuyện nội
          bộ, vì AI có thể nói ra với khách.
        </p>
        <textarea
          id="ai-knowledge"
          v-model="form.knowledge"
          rows="12"
          :maxlength="form.maxKnowledge"
          :placeholder="KNOWLEDGE_EXAMPLE"
          :class="[inputCls, 'resize-y']"
        />
        <p class="mt-1 text-right text-xs text-slate-500 tabular-nums">
          {{ form.knowledge.length.toLocaleString('vi-VN') }}/{{
            form.maxKnowledge.toLocaleString('vi-VN')
          }}
        </p>
        <label :class="[label, 'mt-3']" for="ai-style">Cách xưng hô, giọng nói</label>
        <textarea
          id="ai-style"
          v-model="form.style"
          rows="2"
          maxlength="5000"
          :class="[inputCls, 'resize-y']"
        />
      </section>

      <section :class="card">
        <label :class="label" for="ai-key">Khóa API BytePlus</label>
        <p :class="help">Khóa được mã hóa và chỉ lưu trên điện thoại chạy worker.</p>
        <input
          id="ai-key"
          v-model="apiKey"
          type="password"
          autocomplete="off"
          :placeholder="
            form.keyTail ? `Đang dùng khóa ...${form.keyTail}, dán khóa mới để đổi` : 'ark-...'
          "
          :class="inputCls"
        />
        <label :class="[label, 'mt-4']" for="ai-model">Model</label>
        <input
          id="ai-model"
          v-model="form.model"
          type="text"
          spellcheck="false"
          autocapitalize="off"
          :class="inputCls"
        />
        <label :class="[label, 'mt-4']" for="ai-url">Địa chỉ API</label>
        <input
          id="ai-url"
          v-model="form.baseUrl"
          type="url"
          spellcheck="false"
          autocapitalize="off"
          :class="inputCls"
        />
      </section>

      <section :class="card" class="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label :class="label" for="ai-wait">Chờ khách nhắn xong (giây)</label>
          <input
            id="ai-wait"
            v-model.number="form.waitSec"
            type="number"
            min="3"
            max="55"
            :class="inputCls"
          />
          <p :class="help">Gộp mấy tin liền nhau thành một câu trả lời.</p>
        </div>
        <div>
          <label :class="label" for="ai-pause">Nghỉ sau khi bạn tự rep (phút)</label>
          <input
            id="ai-pause"
            v-model.number="form.pauseMinutes"
            type="number"
            min="0"
            max="1440"
            :class="inputCls"
          />
          <p :class="help">Trong lúc này AI chỉ soạn sẵn cho khách đó.</p>
        </div>
        <div>
          <label :class="label" for="ai-daily">Tự gửi tối đa (tin mỗi nick, 24 giờ)</label>
          <input
            id="ai-daily"
            v-model.number="form.dailyMax"
            type="number"
            min="1"
            max="1000"
            :class="inputCls"
          />
          <p :class="help">Quá mức thì chuyển sang soạn sẵn.</p>
        </div>
      </section>

      <div class="flex items-center justify-end gap-3">
        <span v-if="dirty" class="text-xs text-amber-300">Chưa lưu</span>
        <button
          type="submit"
          :disabled="saving || !dirty"
          class="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50"
        >
          <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
          <Save v-else class="h-4 w-4" /> Lưu cài đặt
        </button>
      </div>
    </form>

    <aside class="space-y-4 lg:sticky lg:top-0">
      <form :class="card" @submit.prevent="test">
        <h2 class="flex items-center gap-2 text-sm font-bold text-white">
          <FlaskConical class="h-4 w-4 text-sky-400" /> Thử hỏi AI
        </h2>
        <p :class="help">Đóng vai khách rồi hỏi. Không gửi cho ai cả.</p>
        <div
          v-if="testNicks.length > 1"
          role="group"
          aria-label="Thử với nick"
          class="mt-3 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto"
        >
          <button
            v-for="a in testNicks"
            :key="a.key"
            type="button"
            :aria-pressed="testNick === a.key"
            class="flex max-w-full items-center gap-1.5 rounded-full border py-0.5 pr-3 pl-0.5 text-xs font-semibold transition"
            :class="
              testNick === a.key
                ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                : 'border-slate-700 text-slate-300 hover:bg-slate-800'
            "
            @click="testNick = testNick === a.key ? '' : a.key"
          >
            <AiNickAvatar :id="a.id" :platform="a.platform" :name="a.name" />
            <span class="truncate">{{ a.name }}</span>
          </button>
        </div>
        <textarea
          v-model="question"
          rows="2"
          maxlength="1500"
          aria-label="Câu khách hỏi thử"
          placeholder="Áo đen còn size L không shop?"
          :class="[inputCls, 'resize-none']"
        />
        <button
          type="submit"
          :disabled="testing || !question.trim() || dirty || !form.keyTail"
          class="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
        >
          <Loader2 v-if="testing" class="h-4 w-4 animate-spin" />
          {{
            dirty
              ? 'Lưu cài đặt rồi mới thử được'
              : !form.keyTail
                ? 'Nhập khóa API trước'
                : testing
                  ? 'AI đang trả lời...'
                  : 'Hỏi thử'
          }}
        </button>
        <p v-if="testError" role="alert" class="mt-3 text-xs text-rose-300">{{ testError }}</p>
        <div v-if="result" class="mt-3 space-y-2" aria-live="polite">
          <span
            class="inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold"
            :class="VERDICT[result.action].cls"
            >{{ VERDICT[result.action].label }}</span
          >
          <p
            v-if="result.text"
            class="rounded-2xl rounded-tr-md bg-sky-600/90 px-3.5 py-2 text-sm break-words whitespace-pre-line text-white"
          >
            {{ result.text }}
          </p>
          <p v-if="result.reason" class="text-xs text-slate-400">{{ result.reason }}</p>
          <p class="text-xs text-slate-500 tabular-nums">
            {{ (result.ms / 1000).toFixed(1) }} giây, {{ result.tokensIn }} token vào,
            {{ result.tokensOut }} token ra
          </p>
        </div>
      </form>
      <div :class="card" class="text-xs text-slate-400">
        <p>
          Hôm nay AI đã chạy
          <b class="text-slate-200">{{ ai.state.usage.calls.toLocaleString('vi-VN') }}</b> lượt,
          <b class="text-slate-200">{{ ai.state.usage.tokensIn.toLocaleString('vi-VN') }}</b> token
          vào và
          <b class="text-slate-200">{{ ai.state.usage.tokensOut.toLocaleString('vi-VN') }}</b> token
          ra.
        </p>
        <p class="mt-2">
          Nick nào bật AI thì tin nhắn gần đây của khách được gửi sang BytePlus để AI đọc.
        </p>
      </div>
    </aside>
  </div>
</template>
