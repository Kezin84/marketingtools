<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronDown, Copy, Plus, Search, Trash2 } from 'lucide-vue-next';
import TelegramEditor from '@/components/composer/TelegramEditor.vue';
import { useConfirmStore } from '@/stores/confirm';
import type { AutoReplyAskSet } from '@/types';
import { ASK_MAX_SETS, cloneAskSets, createAskSet, getAskSetProblem } from '@/utils/autoReplyMenu';

const sets = defineModel<AutoReplyAskSet[]>({ required: true });

const confirmModal = useConfirmStore();
const openId = ref<string | null>(null);
const search = ref('');

const visibleSets = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return sets.value;
  return sets.value.filter(
    (s) => s.id === openId.value || [s.name, ...s.keywords].some((t) => t.toLowerCase().includes(q))
  );
});

const titleOf = (s: AutoReplyAskSet) => s.name.trim() || s.keywords[0] || '';

function addSet() {
  const s = createAskSet();
  sets.value.push(s);
  search.value = '';
  openId.value = s.id;
}

function duplicateSet(s: AutoReplyAskSet) {
  const copy = { ...cloneAskSets([s])[0], id: createAskSet().id, name: `${titleOf(s)} (bản sao)` };
  sets.value.splice(sets.value.findIndex((x) => x.id === s.id) + 1, 0, copy);
  openId.value = copy.id;
}

async function removeSet(s: AutoReplyAskSet) {
  if (s.name.trim() || s.keywords.length || s.replyHtml || s.replyAttachments.length) {
    const ok = await confirmModal.ask({
      title: 'Xoá bộ từ khoá?',
      message: `Xoá bộ "${titleOf(s) || 'chưa đặt tên'}" cùng câu trả lời của nó?`,
      confirmText: 'Xoá',
      variant: 'warning',
    });
    if (!ok) return;
  }
  const at = sets.value.findIndex((x) => x.id === s.id);
  if (at >= 0) sets.value.splice(at, 1);
}

function setKeywords(s: AutoReplyAskSet, raw: string) {
  s.keywords = [...new Set(raw.split(/[,\n]/).map((k) => k.trim()).filter(Boolean))];
}
</script>

<template>
  <div class="space-y-2">
    <label v-if="sets.length > 6" class="relative block">
      <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
      <input v-model="search" type="search" placeholder="Tìm bộ từ khoá" aria-label="Tìm bộ từ khoá" class="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-amber-500 pl-9" />
    </label>

    <div
      v-for="s in visibleSets"
      :key="s.id"
      class="overflow-hidden rounded-xl border bg-slate-950/60"
      :class="openId === s.id ? 'border-amber-500/50' : 'border-slate-800'"
    >
      <div class="flex items-center gap-1 pr-1.5">
        <button
          type="button"
          class="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left"
          :aria-expanded="openId === s.id"
          @click="openId = openId === s.id ? null : s.id"
        >
          <span class="min-w-0 flex-1">
            <span class="block truncate font-semibold" :class="titleOf(s) ? 'text-white' : 'text-slate-500'">
              {{ titleOf(s) || 'Bộ chưa đặt tên' }}
            </span>
            <span class="block truncate text-[11px]" :class="getAskSetProblem(s) ? 'text-amber-400' : 'text-slate-400'">
              {{ getAskSetProblem(s) || s.keywords.join(', ') }}
            </span>
          </span>
          <ChevronDown class="h-4 w-4 shrink-0 text-slate-400 transition" :class="openId === s.id ? 'rotate-180' : ''" />
        </button>
        <button
          type="button"
          class="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-25"
          title="Nhân đôi"
          :disabled="sets.length >= ASK_MAX_SETS"
          :aria-label="`Nhân đôi bộ ${titleOf(s)}`"
          @click="duplicateSet(s)"
        >
          <Copy class="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          class="rounded-lg p-2 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
          title="Xoá"
          :aria-label="`Xoá bộ ${titleOf(s)}`"
          @click="removeSet(s)"
        >
          <Trash2 class="h-3.5 w-3.5" />
        </button>
      </div>

      <div v-if="openId === s.id" class="space-y-3 border-t border-slate-800 p-3">
        <div class="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <label class="block">
            <span class="mb-1 block text-[11px] text-slate-400">Tên bộ (chỉ mình bạn thấy)</span>
            <input v-model="s.name" type="text" maxlength="60" placeholder="VD: Tôm sú" class="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-amber-500" />
          </label>
          <label class="block">
            <span class="mb-1 block text-[11px] text-slate-400">Từ khoá, cách nhau dấu phẩy. Thêm cả tên khách hay gõ sai</span>
            <input
              :value="s.keywords.join(', ')"
              type="text"
              placeholder="VD: tôm sú, tôm xú, tôm to"
              class="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-amber-500"
              @change="setKeywords(s, ($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>

        <div>
          <span class="mb-1 block text-[11px] text-slate-400">Câu trả lời & ảnh</span>
          <TelegramEditor
            v-model="s.replyHtml"
            v-model:attachments="s.replyAttachments"
            :compact="true"
            placeholder="VD: Dạ tôm sú hôm nay còn ạ, 250k/kg."
          />
        </div>

        <div class="flex flex-wrap gap-x-6 gap-y-2">
          <label class="flex cursor-pointer items-center gap-2 text-slate-200">
            <input v-model="s.onlyQuestions" type="checkbox" class="h-4 w-4 shrink-0 accent-amber-500" />
            Chỉ trả lời khi khách đặt câu hỏi
          </label>
          <label class="flex cursor-pointer items-center gap-2 text-slate-200">
            <input v-model="s.handoff" type="checkbox" class="h-4 w-4 shrink-0 accent-amber-500" />
            Trả lời xong vẫn nhắc tôi vào chốt
          </label>
        </div>
      </div>
    </div>

    <p v-if="search.trim() && visibleSets.length === 0" class="py-2 text-center text-slate-500">
      Không có bộ nào khớp "{{ search.trim() }}".
    </p>

    <button
      v-if="sets.length < ASK_MAX_SETS"
      type="button"
      class="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-700 text-xs font-semibold text-slate-300 transition hover:border-amber-500/60 hover:text-amber-200"
      @click="addSet"
    >
      <Plus class="h-3.5 w-3.5" />
      Thêm bộ từ khoá
    </button>
  </div>
</template>
