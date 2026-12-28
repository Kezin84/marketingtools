<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue';
import { Loader2, Save, X } from 'lucide-vue-next';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import PlainBar from '@/components/page/PlainBar.vue';
import { useLayoutStore } from '@/stores/layout';
import type { MediaAttachment } from '@/types';
import type { ReplyDraft, SendLabel } from '@/utils/replyParts';

/** Nhập nội dung của tin vừa bấm trong khung xem trước. */
const props = defineProps<{
  draft: ReplyDraft;
  /** Đổi nick thì ô soạn phải mở lại từ đầu */
  scope: string;
  state: SendLabel;
  page: boolean;
  dirty: boolean;
  saving: boolean;
}>();
const html = defineModel<string>('html', { required: true });
const files = defineModel<MediaAttachment[]>('files', { required: true });
const emit = defineEmits<{ close: []; save: [] }>();

const layout = useLayoutStore();
const box = ref<HTMLElement | null>(null);
const rich = ref<InstanceType<typeof TelegramEditor> | null>(null);
const plain = ref<InstanceType<typeof PlainBar> | null>(null);
function insert(token: string): void {
  if (props.draft.files) rich.value?.insertToken(token);
  else plain.value?.insert(token);
}

/** Bấm tin nào là gõ được ngay. Điện thoại thì không, bàn phím bật lên che mất */
async function focus(): Promise<void> {
  if (!layout.isDesktop) return;
  await nextTick();
  const el = box.value?.querySelector<HTMLElement>('[contenteditable], textarea');
  el?.focus({ preventScroll: true });
  if (el instanceof HTMLTextAreaElement) el.setSelectionRange(el.value.length, el.value.length);
  else if (el) {
    const end = window.getSelection();
    end?.selectAllChildren(el);
    end?.collapseToEnd();
  }
}
onMounted(focus);
watch(() => [props.scope, props.draft.key], focus);
</script>

<template>
  <div class="flex min-h-full flex-col text-sm" @keydown.esc.stop="emit('close')">
    <header class="flex min-h-[61px] items-center gap-1 border-b border-black/30 py-2 pr-2 pl-4">
      <div class="min-w-0 flex-1">
        <h3 class="text-[15.5px] leading-snug font-bold text-white">Nhập nội dung</h3>
        <p class="truncate text-xs text-[#93a3b4]" :title="draft.label">Cho {{ draft.label }}</p>
      </div>
      <button type="button" class="icon-btn" aria-label="Đóng" @click="emit('close')">
        <X class="h-5 w-5" />
      </button>
    </header>
    <div ref="box" class="reply-box flex-1 space-y-3 p-4">
      <TelegramEditor
        v-if="draft.files"
        ref="rich"
        :key="`${scope}/${draft.key}`"
        v-model="html"
        v-model:attachments="files"
        bar
        tall
        compact
        no-tokens
        :placeholder="draft.hint"
      />
      <PlainBar
        v-else
        ref="plain"
        :key="`${scope}/say/${draft.key}`"
        v-model="html"
        text-only
        :maxlength="3000"
        :label="draft.label"
        :placeholder="draft.hint"
      />
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="mr-0.5 text-[13px] text-slate-400">Chèn</span>
        <button type="button" class="chip" @mousedown.prevent @click="insert('{name}')">
          Tên khách
        </button>
        <button type="button" class="chip" @mousedown.prevent @click="insert('{nick}')">
          Tên {{ page ? 'Trang' : 'nick' }}
        </button>
      </div>
      <p class="reply-state" :class="`is-${state.tone}`">{{ state.text }}</p>
    </div>
    <footer class="flex gap-2 border-t border-black/30 p-3">
      <button type="button" class="pbtn" :class="dirty ? '' : 'flex-1'" @click="emit('close')">
        Đóng
      </button>
      <button
        v-if="dirty"
        type="button"
        class="pbtn is-main flex-1"
        :disabled="saving"
        @click="emit('save')"
      >
        <Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
        <Save v-else class="h-4 w-4" /> Lưu
      </button>
    </footer>
  </div>
</template>

<style scoped>
.reply-box :deep(textarea) {
  min-height: 132px;
  border-radius: 16px;
}
.reply-state {
  font-size: 13px;
  color: #93a3b4;
}
.reply-state.is-yes {
  color: #7ee0a0;
}
.reply-state.is-wait {
  color: #ffc857;
}
</style>
