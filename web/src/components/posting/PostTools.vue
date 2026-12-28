<script setup lang="ts">
import { computed, ref } from 'vue';
import { AtSign, FolderOpen, Shuffle, Sparkles } from 'lucide-vue-next';
import ChipPop from '@/components/page/ChipPop.vue';
import PickDialog from '@/components/page/PickDialog.vue';
import { useKhoStore } from '@/stores/kho';
import { useSchedulesStore } from '@/stores/schedules';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment, PostTemplateDoc } from '@/types';
import { filesText, isVoice, khoText, SHARED } from '@/utils/kho';
import { SPIN_EVENT } from '@/utils/spinSelection';
import { extractPlainText } from '@/utils/telegramFormat';

/** Các nút giúp viết bài, nằm dưới ô soạn: tên nhóm, đổi chữ, AI viết lại, lấy từ kho. */
const props = defineProps<{
  /** Kho riêng của các nick đang chọn (khoKey), hiện cùng kho chung */
  kho: string[];
  /** Chỗ nhận chữ, để AI biết đoạn cần viết lại */
  box: HTMLElement | null;
  /** Chèn được tên nhóm, ngày */
  tokens?: boolean;
  /** Nền tảng không có đổi chữ ngẫu nhiên */
  noSpin?: boolean;
}>();
const emit = defineEmits<{
  insert: [token: string];
  take: [html: string, files: MediaAttachment[]];
  template: [t: PostTemplateDoc];
}>();
const store = useKhoStore();
const schedules = useSchedulesStore();
const toast = useToastStore();

const TOKENS = [
  { token: '{group_name}', label: 'Tên nhóm', sub: 'Mỗi nhóm thấy đúng tên nhóm mình' },
  { token: '{date}', label: 'Ngày đăng', sub: 'Ngày của hôm đăng bài' },
];
/** AI viết lại cả bài: bôi đen hết rồi mở bảng đổi câu có sẵn */
function rewrite(): void {
  const field = props.box?.querySelector<HTMLElement>('[data-spin]');
  if (!field) return;
  field.focus();
  const area = field instanceof HTMLTextAreaElement;
  if ((area ? field.value : field.innerText).trim().length < 2) {
    toast.info('Viết trước một câu rồi AI mới viết lại được.');
    return;
  }
  if (area) field.select();
  else window.getSelection()?.selectAllChildren(field);
  window.dispatchEvent(new Event(SPIN_EVENT));
}

const picking = ref(false);
const items = computed(() =>
  [SHARED, ...props.kho].flatMap((key) => store.itemsOf(key)).filter((q) => !isVoice(q))
);
const rows = computed(() => [
  ...schedules.templates.map((t) => ({
    id: `mau:${t.id}`,
    title: t.title,
    sub: `Bài mẫu. ${extractPlainText(t.html) || filesText(t.attachments)}`,
  })),
  ...items.value.map((q) => ({
    id: `kho:${q.id}`,
    title:
      [q.shortcut && `/${q.shortcut}`, q.title].filter(Boolean).join(' ') || khoText(q) || 'Ảnh',
    sub: [khoText(q), filesText(q.attachments)].filter(Boolean).join(', '),
  })),
]);
function take(id: string): void {
  picking.value = false;
  const real = id.slice(4);
  const t = id.startsWith('mau:') && schedules.templates.find((x) => x.id === real);
  if (t) return emit('template', t);
  const q = items.value.find((x) => x.id === real);
  if (q)
    emit(
      'take',
      q.content || '',
      (q.attachments || []).slice(0, 10).map((a) => ({ ...a }))
    );
}
</script>

<template>
  <div class="ml-1 flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
    <slot />
    <ChipPop v-if="tokens" label="Tên nhóm" :icon="AtSign">
      <template #default="{ close }">
        <p class="mb-1.5 px-2 text-xs text-[#93a3b4]">Lúc đăng tự thay bằng chữ thật</p>
        <button
          v-for="t in TOKENS"
          :key="t.token"
          type="button"
          class="block w-full cursor-pointer rounded-lg px-2 py-2 text-left hover:bg-white/6"
          @mousedown.prevent
          @click="
            close();
            emit('insert', t.token);
          "
        >
          <span class="block font-semibold text-white">{{ t.label }}</span>
          <span class="block text-xs text-[#93a3b4]">{{ t.sub }}</span>
        </button>
      </template>
    </ChipPop>
    <button
      v-if="!noSpin"
      type="button"
      class="chip"
      title="Mỗi nhóm nhận một câu khác nhau"
      @mousedown.prevent
      @click="emit('insert', '{Chào cả nhà|Xin chào mọi người|Chào các bác}')"
    >
      <Shuffle class="h-3.5 w-3.5" /> Đổi chữ
    </button>
    <button
      type="button"
      class="chip"
      title="AI viết thêm vài câu cùng ý"
      @mousedown.prevent
      @click="rewrite"
    >
      <Sparkles class="h-3.5 w-3.5" /> AI viết lại
    </button>
    <button type="button" class="chip" @click="picking = true">
      <FolderOpen class="h-3.5 w-3.5" /> Lấy từ kho
    </button>
  </div>
  <PickDialog
    v-if="picking"
    title="Lấy từ kho nội dung"
    :rows="rows"
    @close="picking = false"
    @pick="take"
  />
</template>
