<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue';
import {
  BellRing,
  Hand,
  KeyRound,
  ListOrdered,
  Moon,
  Settings2,
  TriangleAlert,
  X,
} from 'lucide-vue-next';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import {
  aiRuns,
  modeOf,
  restOf,
  rulesRun,
  type ChatAutoView,
  type ChatMode,
  type ChatPartId,
} from '@/utils/chatAutoApi';
import { nextMorning, shortClock } from '@/utils/restTime';

/** Bảng nhỏ của nút "ai trả lời khách này" */
const props = defineProps<{ view: ChatAutoView; name: string; nick: string; busy: boolean }>();
const emit = defineEmits<{
  mode: [mode: ChatMode];
  part: [id: ChatPartId, on: boolean];
  rest: [until: number];
  /** Menu và từ khoá đang nghỉ vì vừa rep tay, cho chạy lại luôn */
  resume: [];
  settings: [id: 'ai' | 'auto'];
  close: [];
}>();

const PARTS: Record<ChatPartId, { title: string; icon: Component }> = {
  ask: { title: 'Khách hỏi trúng từ khoá', icon: KeyRound },
  menu: { title: 'Menu cho khách chọn', icon: ListOrdered },
  greet: { title: 'Chào khách', icon: Hand },
  timed: { title: 'Ngoài giờ làm', icon: Moon },
  follow: { title: 'Khách im lặng thì hỏi lại', icon: BellRing },
};

const mode = computed(() => modeOf(props.view));
const rest = computed(() => restOf(props.view));
const paused = computed(() =>
  !rest.value && rulesRun(props.view) ? props.view.auto!.pausedUntil : 0
);
const MODES = computed<Array<{ id: ChatMode; label: string }>>(() =>
  props.view.auto
    ? [
        { id: 'rules', label: 'Theo mẫu' },
        { id: 'ai', label: 'AI' },
        { id: 'both', label: 'Cả hai' },
        { id: 'me', label: 'Tôi' },
      ]
    : [
        { id: 'ai', label: 'AI' },
        { id: 'me', label: 'Tôi' },
      ]
);
const parts = computed(() =>
  mode.value === 'rules' || mode.value === 'both' ? props.view.auto?.parts || [] : []
);
/** Điện thoại chạy gói cũ chưa tắt được từng phần, chưa cho nghỉ được */
const old = computed(() => props.view.ai.restUntil === undefined);

/** Chưa chọn được mục vừa bấm vì nick chưa bật, hoặc cài đặt của nick đang bỏ qua khách này */
const block = ref<{ text: string; go: 'ai' | 'auto' | '' } | null>(null);
watch(
  () => props.view,
  () => (block.value = null)
);
function whyNot(want: ChatMode): typeof block.value {
  const { auto, ai } = props.view;
  if ((want === 'rules' || want === 'both') && auto) {
    if (!auto.account) return { text: `${props.nick} chưa bật trả lời tự động.`, go: 'auto' };
    if (auto.skip === 'excluded') {
      return { text: 'Khách này nằm trong danh sách bỏ qua của nick.', go: 'auto' };
    }
    if (auto.skip) {
      return { text: 'Nick đang bỏ qua các cuộc trò chuyện đã lưu trữ.', go: 'auto' };
    }
  }
  if (want === 'ai' || want === 'both') {
    if (!ai.hasKey) return { text: 'AI chưa có model nào để dùng.', go: 'ai' };
    if (ai.mode === 'off') return { text: `${props.nick} chưa bật AI.`, go: 'ai' };
    if (ai.archived) {
      return {
        text: 'AI không trả lời cuộc trò chuyện đã lưu trữ. Bỏ lưu trữ thì chọn được.',
        go: '',
      };
    }
  }
  return null;
}
function choose(want: ChatMode): void {
  block.value = null;
  if (want === mode.value) return;
  block.value = whyNot(want);
  if (!block.value) emit('mode', want);
}

const told = computed(() => {
  const self = props.view.ai.mode === 'auto';
  if (mode.value === 'rules') {
    return 'Máy trả lời khi trúng một phần đang bật bên dưới. Không trúng thì chờ bạn trả lời.';
  }
  if (mode.value === 'ai') {
    return self
      ? 'AI tự trả lời khách này. Câu nào không chắc thì báo bạn.'
      : 'AI soạn sẵn câu trả lời, bạn duyệt rồi mới gửi.';
  }
  if (mode.value === 'both') {
    return `Trả lời theo mẫu trước. Mẫu không trả lời được thì AI ${self ? 'trả lời' : 'soạn sẵn, chờ bạn duyệt'}.`;
  }
  return 'Máy không trả lời khách này, bạn tự nhắn.';
});
const settings = computed(() =>
  aiRuns(props.view) && !rulesRun(props.view)
    ? { id: 'ai' as const, label: 'Cài đặt AI cho cả nick' }
    : { id: 'auto' as const, label: 'Sửa nội dung cho cả nick' }
);
</script>

<template>
  <div class="flex flex-col gap-3 px-4 pt-2.5 pb-2">
    <header class="flex items-center gap-2">
      <h2 class="min-w-0 flex-1 truncate text-[15.5px] font-bold text-white">
        Ai trả lời khách này?
      </h2>
      <button type="button" class="icon-btn -mr-2" aria-label="Đóng" @click="emit('close')">
        <X class="h-5 w-5" />
      </button>
    </header>

    <div
      role="radiogroup"
      aria-label="Ai trả lời khách này"
      class="flex gap-[3px] rounded-xl bg-[#0e1621] p-[3px]"
    >
      <button
        v-for="m in MODES"
        :key="m.id"
        type="button"
        role="radio"
        :aria-checked="mode === m.id"
        :disabled="busy"
        class="h-9 min-w-0 flex-1 cursor-pointer rounded-[9px] text-[13px] font-semibold whitespace-nowrap transition max-lg:h-11"
        :class="mode === m.id ? 'bg-(--chat-main) text-white' : 'text-[#c3cfda] hover:bg-white/7'"
        @click="choose(m.id)"
      >
        {{ m.label }}
      </button>
    </div>

    <div v-if="block" role="alert" class="rounded-xl bg-[#f5c451]/13 px-3 py-2.5 text-[13.5px]">
      <p class="flex gap-2.5 text-[#ffe2a6]">
        <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0 text-[#ffc857]" />{{ block.text }}
      </p>
      <button
        v-if="block.go"
        type="button"
        class="chip mt-2 ml-6.5"
        @click="emit('settings', block.go)"
      >
        Mở cài đặt để bật
      </button>
    </div>
    <div v-else-if="rest || paused" class="rounded-xl bg-[#f5c451]/13 px-3 py-2.5 text-[13.5px]">
      <p class="flex gap-2.5 text-[#ffe2a6]">
        <Moon class="mt-0.5 h-4 w-4 shrink-0 text-[#ffc857]" />
        <span v-if="rest">Máy đang nghỉ với khách này tới {{ shortClock(rest) }}.</span>
        <span v-else
          >Vừa có người nhắn tay hoặc khách xin gặp người thật, nên menu và từ khoá nghỉ tới
          {{ shortClock(paused) }}.</span
        >
      </p>
      <button
        type="button"
        class="chip mt-2 ml-6.5"
        :disabled="busy"
        @click="rest ? emit('rest', 0) : emit('resume')"
      >
        Cho chạy lại ngay
      </button>
    </div>
    <p
      v-else
      class="rounded-xl px-3 py-2.5 text-[13.5px] leading-[19px]"
      :class="mode === 'me' ? 'bg-white/6 text-[#c3cfda]' : 'bg-[#5fd38a]/12 text-[#c9f0d7]'"
    >
      {{ told }}
    </p>

    <section v-if="parts.length" aria-label="Từng phần theo mẫu">
      <h3 class="pb-0.5 text-[13px] text-[#93a3b4]">Máy trả lời theo mẫu khi</h3>
      <div v-for="p in parts" :key="p.id" class="flex min-h-[50px] items-center gap-3 py-1.5">
        <span
          class="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full"
          :class="p.nick && p.chat ? 'bg-[#5fd38a]/15 text-[#7ee0a0]' : 'bg-white/7 text-[#93a3b4]'"
        >
          <component :is="PARTS[p.id].icon" class="h-4 w-4" />
        </span>
        <span class="min-w-0 flex-1">
          <b class="block truncate text-sm leading-5 font-semibold text-white">{{
            PARTS[p.id].title
          }}</b>
          <span class="block truncate text-[12.5px] leading-[17px] text-[#93a3b4]">{{
            !p.nick ? 'Nick chưa bật phần này' : p.chat ? p.text : 'Tắt với khách này'
          }}</span>
        </span>
        <button v-if="!p.nick" type="button" class="chip" @click="emit('settings', 'auto')">
          Cài đặt
        </button>
        <SwitchToggle
          v-else
          :model-value="p.chat"
          :label="PARTS[p.id].title"
          :disabled="busy"
          @update:model-value="emit('part', p.id, $event)"
        />
      </div>
    </section>

    <div v-if="mode !== 'me' && !rest && !old" class="flex flex-wrap items-center gap-2">
      <span class="text-[13px] text-[#93a3b4]">Tạm nghỉ</span>
      <button
        type="button"
        class="chip"
        :disabled="busy"
        @click="emit('rest', Date.now() + 3600_000)"
      >
        1 giờ
      </button>
      <button type="button" class="chip" :disabled="busy" @click="emit('rest', nextMorning())">
        Tới 7 giờ sáng
      </button>
    </div>
    <p v-if="old" class="text-[13px] text-[#93a3b4]">
      Cài gói mới cho điện thoại thì bật tắt được từng phần và cho máy nghỉ riêng khách này.
    </p>

    <footer class="border-t border-white/8 pt-1">
      <button
        type="button"
        class="flex min-h-10 cursor-pointer items-center gap-2 text-[13.5px] font-semibold text-(--chat-tick) hover:underline"
        @click="emit('settings', settings.id)"
      >
        <Settings2 class="h-4 w-4" /> {{ settings.label }}
      </button>
    </footer>
  </div>
</template>
