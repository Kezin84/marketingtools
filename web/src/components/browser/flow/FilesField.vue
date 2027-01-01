<script setup lang="ts">
import { computed, inject, ref } from 'vue';
import { FileText, Loader2, Upload, X } from 'lucide-vue-next';
import ChipPop from '@/components/page/ChipPop.vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcFlowStore } from '@/stores/pcFlow';
import { useToastStore } from '@/stores/toast';
import { NAMES } from '@/utils/pcFlowContext';
import { pcFlowApi } from '@/utils/pcFlowApi';

/** Tệp sẽ đưa lên trang: gửi từ máy đang cầm, lấy tệp đã gửi, hoặc ảnh kịch bản vừa chụp. */
const files = defineModel<string>({ required: true });
const flow = usePcFlowStore();
const browser = usePcBrowserStore();
const toast = useToastStore();
const names = inject(
  NAMES,
  computed(() => [])
);

const chosen = computed(() =>
  files.value
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
);
const set = (list: string[]): void => {
  files.value = [...new Set(list)].join('\n');
};
const ready = computed(() => [
  ...names.value
    .filter((n) => n.kind === 'image' || n.kind === 'file')
    .map((n) => ({ value: `{{${n.name}}}`, title: n.name, sub: n.from })),
  ...flow.uploads.map((u) => ({ value: u.name, title: u.name, sub: size(u.size) })),
]);
const size = (n: number): string =>
  n > 1e6
    ? `${(n / 1e6).toFixed(1).replace('.', ',')} MB`
    : `${Math.max(1, Math.round(n / 1e3))} KB`;
const nameOf = (v: string): string => v.replace(/^\{\{(.+)\}\}$/, '$1').replace(/^.*[\\/]/, '');

const picker = ref<HTMLInputElement | null>(null);
const sending = ref('');
async function send(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const list = [...(input.files || [])];
  input.value = '';
  try {
    for (const f of list) {
      sending.value = f.name;
      const res = await pcFlowApi.upload(browser.conn, f);
      flow.patch({ uploads: res.uploads });
      set([...chosen.value, res.name]);
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    sending.value = '';
  }
}
</script>

<template>
  <div>
    <p class="mb-1.5 font-semibold text-white">Tệp cần tải lên</p>
    <input ref="picker" type="file" multiple class="hidden" @change="send" />
    <ul v-if="chosen.length" class="mb-2 space-y-1.5">
      <li
        v-for="f in chosen"
        :key="f"
        class="flex items-center gap-2 rounded-xl bg-[#0e1621] py-1 pr-1 pl-3"
      >
        <FileText class="h-4 w-4 shrink-0 text-(--chat-tick)" />
        <span class="min-w-0 flex-1 truncate" :title="f">{{ nameOf(f) }}</span>
        <button
          type="button"
          class="icon-btn"
          :aria-label="`Bỏ ${nameOf(f)}`"
          @click="set(chosen.filter((x) => x !== f))"
        >
          <X class="h-4 w-4" />
        </button>
      </li>
    </ul>
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class="pbtn" :disabled="Boolean(sending)" @click="picker?.click()">
        <Loader2 v-if="sending" class="h-4 w-4 animate-spin" />
        <Upload v-else class="h-4 w-4" />
        {{ sending ? 'Đang gửi' : 'Gửi tệp lên máy tính' }}
      </button>
      <ChipPop v-if="ready.length" label="Lấy tệp đã có">
        <template #default="{ close }">
          <button
            v-for="r in ready"
            :key="r.value"
            type="button"
            class="flex w-full cursor-pointer items-baseline gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-white/8"
            @click="
              set([...chosen, r.value]);
              close();
            "
          >
            <span class="min-w-0 truncate font-semibold text-white">{{ r.title }}</span>
            <span class="ml-auto shrink-0 text-[12.5px] text-[#93a3b4]">{{ r.sub }}</span>
          </button>
        </template>
      </ChipPop>
    </div>
    <p v-if="sending" class="mt-1.5 truncate text-[13px] text-[#93a3b4]">{{ sending }}</p>
  </div>
</template>
