<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { Loader2, Save } from 'lucide-vue-next';
import AiTester from '@/components/ai/AiTester.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useToastStore } from '@/stores/toast';
import { aiApi, type AiGroup, type AiSettings } from '@/utils/aiApi';
import { aiSettingsPath } from '@/utils/platform';

defineProps<{ group: AiGroup; account: string }>();
const emit = defineEmits<{ exchange: [id: string] }>();

const ai = useAiReplyStore();
const toast = useToastStore();
const route = useRoute();

const form = ref<AiSettings | null>(null);
const saved = ref('');
const apiKey = ref('');
const loadError = ref('');
const saving = ref(false);

const dirty = computed(
  () => apiKey.value.trim() !== '' || JSON.stringify(form.value) !== saved.value
);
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
    const { keyTail: _tail, maxKnowledge: _max, baseUrl, model, ...rest } = form.value;
    // Worker mới giữ khóa và model ở trang Cài đặt AI
    const connection = ai.hasModels ? {} : { baseUrl, model, apiKey: apiKey.value.trim() };
    fill(await ai.act(() => aiApi.saveSettings({ ...rest, ...connection })));
    apiKey.value = '';
    toast.success('Đã lưu cài đặt');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    saving.value = false;
  }
}

const card = 'rounded-2xl p-4 lg:p-5 bg-[#17212b]';
const label = 'block text-sm font-semibold text-slate-200';
const help = 'mt-1 text-xs text-slate-400';
const inputCls = 'field mt-1.5';
const KNOWLEDGE_EXAMPLE = `Ví dụ:
Áo thun đen, 150k, còn size M L XL
Áo thun trắng, 150k, hết hàng
Ship 30k toàn quốc, đơn từ 500k miễn ship, giao 2-4 ngày
Đổi size trong 7 ngày nếu còn tag`;
</script>

<template>
  <p v-if="loadError" class="rounded-xl bg-rose-500/10 p-3 text-sm text-[#ffb4a8]">
    {{ loadError }}
    <button type="button" class="ml-1 font-semibold underline" @click="load">Thử lại</button>
  </p>
  <p v-else-if="!form" class="flex items-center gap-2 py-8 text-sm text-slate-400">
    <Loader2 class="h-4 w-4 animate-spin text-(--chat-tick)" /> Đang tải...
  </p>
  <div v-else class="grid grid-cols-1 items-start gap-5 lg:grid-cols-[1fr_340px]">
    <form class="space-y-5" @submit.prevent="save">
      <p
        class="rounded-xl border border-sky-500/25 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-200"
      >
        Mục này dùng chung cho mọi nền tảng để sửa giá một chỗ là đủ. Nick nào bán khác thì ghi ở
        lời dặn riêng trong mục Bật tắt, hoặc thêm kịch bản riêng cho nick đó.
      </p>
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
        <div
          class="mt-3.5 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2.5"
        >
          <div class="min-w-0">
            <p class="text-sm font-semibold text-slate-100">Trả lời đúng ngôn ngữ khách nhắn</p>
            <p class="mt-0.5 text-xs text-slate-400">
              Bảng giá vẫn viết tiếng Việt. Khách nước ngoài nhắn chữ hoặc gửi tin thoại tiếng Anh,
              Trung, Hàn, Nhật, Nga, Thái… thì AI tự hiểu và trả lời đúng ngôn ngữ đó.
            </p>
          </div>
          <SwitchToggle
            :model-value="form.autoLanguage !== false"
            label="Trả lời đúng ngôn ngữ khách nhắn"
            @update:model-value="form.autoLanguage = $event"
          />
        </div>
      </section>

      <section v-if="!ai.hasModels" :class="card">
        <label :class="label" for="ai-key">Khóa API BytePlus</label>
        <p :class="help">Khoá được mã hoá và chỉ lưu trên điện thoại.</p>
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
        <span v-if="dirty" class="text-xs text-[#ffc857]">Chưa lưu</span>
        <button type="submit" :disabled="saving || !dirty" class="pbtn is-main">
          <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
          <Save v-else class="h-4 w-4" /> Lưu cài đặt
        </button>
      </div>
    </form>

    <aside class="space-y-4 lg:sticky lg:top-0">
      <AiTester
        :group="group"
        :account="account"
        :block="
          dirty
            ? 'Lưu cài đặt rồi mới thử được'
            : !ai.state.hasKey
              ? 'Thêm model ở trang Cài đặt AI trước'
              : ''
        "
        @exchange="emit('exchange', $event)"
      />
      <div :class="card" class="text-xs text-slate-400">
        <p>
          Hôm nay cả ba nền tảng đã chạy AI
          <b class="text-slate-200">{{ ai.state.usage.calls.toLocaleString('vi-VN') }}</b> lượt,
          <b class="text-slate-200">{{ ai.state.usage.tokensIn.toLocaleString('vi-VN') }}</b> token
          vào và
          <b class="text-slate-200">{{ ai.state.usage.tokensOut.toLocaleString('vi-VN') }}</b> token
          ra.
        </p>
        <p class="mt-2">
          Nick nào bật AI thì tin nhắn gần đây của khách được gửi sang bên cung cấp AI để đọc.
        </p>
        <RouterLink
          v-if="ai.hasModels"
          :to="aiSettingsPath(route.path)"
          class="mt-2 inline-block font-semibold text-(--chat-tick) hover:text-sky-200"
          >Model và token còn lại</RouterLink
        >
      </div>
    </aside>
  </div>
</template>
