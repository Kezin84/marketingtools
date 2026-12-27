<script setup lang="ts">
import { computed, ref } from 'vue';
import { AlertTriangle, Check, Upload, X } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useToastStore } from '@/stores/toast';
import type { ScopeDraft } from '@/utils/bulkDraft';
import { parseBulkTargetText } from '@/utils/targetParser';

/** Dán hoặc tải danh sách người nhận, chọn nick để chia nhau gửi. */
const props = defineProps<{ draft: ScopeDraft; multi: boolean }>();

const accounts = useAccountsStore();
const toast = useToastStore();
const fileInput = ref<HTMLInputElement | null>(null);
const showBad = ref(false);
const MAX_CHIPS = 300;

const parsed = computed(() =>
  parseBulkTargetText(props.draft.rawListText, { allowTopics: false })
);

async function readFile(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const cleaned = (await file.text()).replace(/^\uFEFF/, '').trim();
    if (!cleaned) {
      toast.error('Tệp này không có nội dung.');
      return;
    }
    const d = props.draft;
    d.rawListText = [d.rawListText.trim(), cleaned].filter(Boolean).join('\n');
    toast.success(`Đã thêm tệp "${file.name}", hiện có ${parsed.value.valid.length} người.`);
  } catch (err) {
    toast.error(`Không đọc được tệp: ${(err as Error).message}`);
  }
}

function removePerson(username: string) {
  const lower = username.toLowerCase();
  const kept: string[] = [];
  for (const line of props.draft.rawListText.split(/\r?\n/)) {
    const found = parseBulkTargetText(line, { allowTopics: false }).valid;
    if (!found.some((p) => p.username.toLowerCase() === lower)) {
      kept.push(line);
      continue;
    }
    for (const p of found) {
      if (p.username.toLowerCase() === lower) continue;
      kept.push(p.customName ? `${p.normalizedTarget}, ${p.customName}` : p.normalizedTarget);
    }
  }
  props.draft.rawListText = kept.join('\n');
}

function toggleNick(id: string) {
  const list = props.draft.multiAccountIds;
  props.draft.multiAccountIds = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}
</script>

<template>
  <div class="space-y-5">
    <section v-if="multi" class="space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <h4 class="font-bold text-white">
          Gửi bằng {{ draft.multiAccountIds.length }}/{{ accounts.orderedAccounts.length }} nick
        </h4>
        <button
          type="button"
          class="chip"
          @click="
            draft.multiAccountIds = draft.multiAccountIds.length
              ? []
              : accounts.onlineAccounts.map((a) => a.id)
          "
        >
          {{ draft.multiAccountIds.length ? 'Bỏ chọn hết' : 'Chọn nick đang chạy' }}
        </button>
      </div>
      <div class="max-h-64 space-y-0.5 overflow-y-auto rounded-xl bg-[#0e1621] p-1.5">
        <button
          v-for="acc in accounts.orderedAccounts"
          :key="acc.id"
          type="button"
          role="checkbox"
          :aria-checked="draft.multiAccountIds.includes(acc.id)"
          class="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-white/5"
          @click="toggleNick(acc.id)"
        >
          <TelegramAvatar
            :account-id="acc.id"
            entity-id="me"
            :has-photo="acc.hasPhoto"
            :name="acc.nick"
            :fallback-color="acc.color"
            size="xs"
          />
          <span class="min-w-0 flex-1 truncate font-semibold">{{ acc.nick }}</span>
          <span v-if="acc.status !== 'online'" class="text-xs text-[#ffb4a8]">Đang tắt</span>
          <span
            class="flex h-5 w-5 items-center justify-center rounded-full border-2"
            :class="
              draft.multiAccountIds.includes(acc.id)
                ? 'border-(--chat-main) bg-(--chat-main) text-white'
                : 'border-slate-500 text-transparent'
            "
            ><Check class="h-3 w-3 stroke-[3]"
          /></span>
        </button>
      </div>
      <label class="flex flex-wrap items-center gap-2 text-[13px] text-slate-300">
        Mỗi nick gửi tối đa
        <input
          v-model.number="draft.maxPerAccount"
          type="number"
          min="1"
          max="100"
          class="field !w-20 text-center"
        />
        người mỗi lượt
      </label>
    </section>

    <section class="space-y-2.5">
      <h4 class="font-bold text-white">Danh sách khách</h4>
      <textarea
        v-model="draft.rawListText"
        rows="8"
        aria-label="Danh sách khách"
        placeholder="Mỗi dòng một người, thêm tên sau dấu phẩy nếu có:&#10;@khachhang_01&#10;https://t.me/khachhang_02&#10;t.me/khachhang_03, Anh Minh"
        class="field resize-y font-mono text-[13px] leading-relaxed"
      />
      <div class="flex flex-wrap items-center gap-1.5">
        <button type="button" class="chip" @click="fileInput?.click()">
          <Upload class="h-3.5 w-3.5" /> Tải tệp .txt, .csv
        </button>
        <button
          v-if="draft.rawListText.trim()"
          type="button"
          class="chip"
          @click="draft.rawListText = ''"
        >
          Xoá hết
        </button>
        <input
          ref="fileInput"
          type="file"
          accept=".txt,.csv,text/plain,text/csv"
          class="hidden"
          @change="readFile"
        />
      </div>
      <p v-if="draft.rawListText.trim()" class="text-[13px] text-slate-300">
        <b class="text-white">{{ parsed.valid.length }}</b> người<template
          v-if="parsed.duplicates.length"
          >, bỏ {{ parsed.duplicates.length }} người trùng</template
        >
        <button
          v-if="parsed.invalid.length"
          type="button"
          class="ml-1 cursor-pointer text-[#ffb4a8] underline decoration-dotted underline-offset-4"
          @click="showBad = !showBad"
        >
          {{ parsed.invalid.length }} dòng không đọc được
        </button>
      </p>
      <ul
        v-if="showBad && parsed.invalid.length"
        class="max-h-36 space-y-1 overflow-y-auto rounded-xl bg-[#a03434]/20 p-2.5 text-xs text-[#ffc4ba]"
      >
        <li v-for="(bad, i) in parsed.invalid" :key="i" class="flex justify-between gap-2">
          <span class="truncate font-mono">{{ bad.rawInput }}</span>
          <span class="shrink-0">{{ bad.message }}</span>
        </li>
      </ul>
      <p
        v-if="!multi && parsed.valid.length > 30"
        class="flex items-start gap-2 rounded-xl bg-[#8a5d10]/30 p-2.5 text-xs text-[#ffe2a6]"
      >
        <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0" />
        <span
          >Nhắn người lạ nên giữ 10 tới 30 người mỗi lượt cho một nick. Danh sách dài thì chọn
          <b>Tổng quan & Đa nick</b> ở cột nick để chia cho nhiều nick.</span
        >
      </p>
      <div v-if="parsed.valid.length" class="flex max-h-56 flex-wrap gap-1.5 overflow-y-auto">
        <span
          v-for="p in parsed.valid.slice(0, MAX_CHIPS)"
          :key="p.username"
          class="inline-flex items-center gap-1 rounded-lg bg-white/6 py-1 pr-1 pl-2.5 text-xs"
        >
          {{ p.customName || `@${p.username}` }}
          <button
            type="button"
            class="cursor-pointer rounded p-0.5 text-slate-400 hover:text-[#ffb4a8]"
            :aria-label="`Bỏ ${p.username}`"
            @click="removePerson(p.username)"
          >
            <X class="h-3 w-3" />
          </button>
        </span>
        <span v-if="parsed.valid.length > MAX_CHIPS" class="px-1 py-1 text-xs text-slate-400"
          >và {{ parsed.valid.length - MAX_CHIPS }} người nữa</span
        >
      </div>
    </section>
  </div>
</template>
