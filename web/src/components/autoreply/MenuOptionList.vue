<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowDown, ArrowUp, ChevronDown, CornerDownRight, Plus, Trash2 } from 'lucide-vue-next';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import { useConfirmStore } from '@/stores/confirm';
import type { AutoReplyMenuAction, AutoReplyMenuOption } from '@/types';
import {
  MENU_MAX_DEPTH,
  MENU_MAX_OPTIONS,
  createMenuOption,
  getMenuOptionProblem,
} from '@/utils/autoReplyMenu';

const props = withDefaults(defineProps<{ depth?: number }>(), { depth: 1 });
const options = defineModel<AutoReplyMenuOption[]>({ required: true });

const confirmModal = useConfirmStore();
// Mỗi lần chỉ mở một mục cho gọn màn hình điện thoại
const openId = ref<string | null>(null);

const ACTIONS: { value: AutoReplyMenuAction; label: string; hint: string }[] = [
  { value: 'reply', label: 'Trả lời', hint: 'Gửi nội dung bên dưới, khách chọn tiếp mục khác được.' },
  { value: 'submenu', label: 'Mở menu con', hint: 'Đưa ra thêm các lựa chọn nhỏ hơn.' },
  {
    value: 'human',
    label: 'Chuyển người thật',
    hint: 'Gửi lời nhắn (nếu có), báo về máy bạn rồi menu tạm nghỉ với khách này. Hợp với mục cần khách gửi thông tin, như Đặt hàng.',
  },
];
const availableActions = computed(() =>
  ACTIONS.filter((a) => a.value !== 'submenu' || props.depth < MENU_MAX_DEPTH)
);

function actionLabel(o: AutoReplyMenuOption): string {
  if (o.action === 'submenu') return `Menu con · ${o.children.length} mục`;
  return o.action === 'human' ? 'Chuyển người thật' : 'Trả lời';
}

function addOption() {
  const option = createMenuOption();
  options.value.push(option);
  openId.value = option.id;
}

function move(index: number, step: -1 | 1) {
  const [item] = options.value.splice(index, 1);
  options.value.splice(index + step, 0, item);
}

async function remove(index: number) {
  const o = options.value[index];
  const isBlank = !o.title.trim() && !o.replyHtml && !o.replyAttachments.length && !o.children.length;
  if (!isBlank) {
    const ok = await confirmModal.ask({
      title: 'Xoá mục này?',
      message: `Xoá "${o.title.trim() || `Mục ${index + 1}`}"${o.children.length ? ` cùng ${o.children.length} mục con` : ''} khỏi menu?`,
      confirmText: 'Xoá',
      variant: 'warning',
    });
    if (!ok) return;
  }
  const at = options.value.findIndex((x) => x.id === o.id);
  if (at >= 0) options.value.splice(at, 1);
}

function setKeywords(o: AutoReplyMenuOption, raw: string) {
  o.keywords = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
}
</script>

<template>
  <div class="space-y-2">
    <div
      v-for="(o, i) in options"
      :key="o.id"
      class="overflow-hidden rounded-xl border bg-slate-950/60"
      :class="openId === o.id ? 'border-teal-500/50' : 'border-slate-800'"
    >
      <div class="flex items-center gap-1 pr-1.5">
        <button
          type="button"
          class="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left"
          :aria-expanded="openId === o.id"
          @click="openId = openId === o.id ? null : o.id"
        >
          <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-teal-500/15 text-xs font-bold text-teal-300">
            {{ i + 1 }}
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate font-semibold" :class="o.title.trim() ? 'text-white' : 'text-slate-500'">
              {{ o.title.trim() || 'Mục chưa đặt tên' }}
            </span>
            <span class="block truncate text-[11px]" :class="getMenuOptionProblem(o) ? 'text-amber-400' : 'text-slate-400'">
              {{ actionLabel(o) }}{{ getMenuOptionProblem(o) ? ` · ${getMenuOptionProblem(o)}` : '' }}
            </span>
          </span>
          <ChevronDown class="h-4 w-4 shrink-0 text-slate-400 transition" :class="openId === o.id ? 'rotate-180' : ''" />
        </button>
        <button
          type="button"
          class="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-25"
          :disabled="i === 0"
          :aria-label="`Đưa mục ${i + 1} lên`"
          @click="move(i, -1)"
        >
          <ArrowUp class="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          class="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-25"
          :disabled="i === options.length - 1"
          :aria-label="`Đưa mục ${i + 1} xuống`"
          @click="move(i, 1)"
        >
          <ArrowDown class="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          class="rounded-lg p-2 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
          :aria-label="`Xoá mục ${i + 1}`"
          @click="remove(i)"
        >
          <Trash2 class="h-3.5 w-3.5" />
        </button>
      </div>

      <div v-if="openId === o.id" class="space-y-3 border-t border-slate-800 p-3">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label class="block">
            <span class="mb-1 block text-[11px] text-slate-400">Tên mục khách nhìn thấy</span>
            <input
              v-model="o.title"
              type="text"
              maxlength="80"
              placeholder="VD: Xem bảng giá"
              class="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-teal-500"
            />
          </label>
          <label class="block">
            <span class="mb-1 block text-[11px] text-slate-400">Từ khoá, cách nhau dấu phẩy (không bắt buộc)</span>
            <input
              :value="o.keywords.join(', ')"
              type="text"
              placeholder="VD: giá, bảng giá"
              class="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-teal-500"
              @change="setKeywords(o, ($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>

        <div>
          <span class="mb-1 block text-[11px] text-slate-400">Khi khách chọn mục này</span>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="a in availableActions"
              :key="a.value"
              type="button"
              :aria-pressed="o.action === a.value"
              class="rounded-lg border px-3 py-1.5 text-xs font-semibold transition"
              :class="
                o.action === a.value
                  ? 'border-teal-500/60 bg-teal-500/20 text-teal-200'
                  : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              "
              @click="o.action = a.value"
            >
              {{ a.label }}
            </button>
          </div>
          <p class="mt-1.5 text-[11px] text-slate-400">
            {{ ACTIONS.find((a) => a.value === o.action)?.hint }}
          </p>
        </div>

        <div>
          <span class="mb-1 block text-[11px] text-slate-400">
            {{
              o.action === 'submenu'
                ? 'Lời dẫn trước menu con (bỏ trống thì dùng tên mục)'
                : o.action === 'human'
                  ? 'Lời nhắn gửi khách (không bắt buộc)'
                  : 'Nội dung trả lời & ảnh'
            }}
          </span>
          <TelegramEditor
            v-model="o.replyHtml"
            v-model:attachments="o.replyAttachments"
            :compact="true"
            placeholder="Dùng được {name} là tên khách, {nick} là tên nick"
          />
        </div>

        <div v-if="o.action === 'submenu'" class="border-l-2 border-teal-500/30 pl-2.5 sm:pl-3">
          <p class="mb-2 flex items-center gap-1.5 font-semibold text-slate-200">
            <CornerDownRight class="h-3.5 w-3.5 text-teal-400" />
            Các mục con của "{{ o.title.trim() || `Mục ${i + 1}` }}"
          </p>
          <MenuOptionList v-model="o.children" :depth="depth + 1" />
        </div>
      </div>
    </div>

    <button
      v-if="options.length < MENU_MAX_OPTIONS"
      type="button"
      class="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-700 text-xs font-semibold text-slate-300 transition hover:border-teal-500/60 hover:text-teal-200"
      @click="addOption"
    >
      <Plus class="h-3.5 w-3.5" />
      {{ depth > 1 ? 'Thêm mục con' : 'Thêm mục' }}
    </button>
    <p v-else class="text-center text-[11px] text-slate-500">Tối đa {{ MENU_MAX_OPTIONS }} mục mỗi menu.</p>
  </div>
</template>
