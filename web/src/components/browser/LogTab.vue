<script setup lang="ts">
import { computed } from 'vue';
import { Trash2 } from 'lucide-vue-next';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { formatDateTimeVN } from '@/utils/time';

/** Những việc máy tính đã làm, mới nhất ở trên. */
const logFilter = defineModel<string>({ default: 'all' });
const store = usePcBrowserStore();
const toast = useToastStore();
const rows = computed(() =>
  logFilter.value === 'all' ? store.logs : store.logs.filter((l) => l.profileId === logFilter.value)
);
async function clearAllLogs(): Promise<void> {
  try {
    await store.clearLogs();
    toast.info('Đã xoá nhật ký');
  } catch (err) {
    toast.error((err as Error).message);
  }
}
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto px-3 py-4 lg:px-4">
    <div class="pcard space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <label for="log-filter" class="text-xs text-[#93a3b4]">Hồ sơ</label>
          <select id="log-filter" v-model="logFilter" class="field w-auto py-1.5 text-xs">
            <option value="all">Tất cả</option>
            <option v-for="p in store.profiles" :key="p.id" :value="p.id">
              {{ p.name }}
            </option>
          </select>
        </div>
        <button
          v-if="store.logs.length > 0"
          type="button"
          class="pbtn is-bad"
          @click="clearAllLogs"
        >
          <Trash2 class="h-4 w-4" />
          Xoá nhật ký
        </button>
      </div>

      <div v-if="rows.length === 0" class="py-8 text-center text-xs text-[#93a3b4]">
        Chưa có gì để xem.
      </div>
      <div v-else class="divide-y divide-white/6">
        <div
          v-for="l in rows"
          :key="l.id"
          class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 py-2 text-[13px]"
        >
          <span class="shrink-0 text-[11.5px] tabular-nums text-[#7f8fa0]">
            {{ formatDateTimeVN(l.at) }}
          </span>
          <span
            v-if="l.profileName"
            class="shrink-0 rounded-md bg-white/8 px-2 py-0.5 text-[11.5px] font-semibold text-slate-200"
          >
            {{ l.profileName }}
          </span>
          <span
            class="min-w-0 flex-1 break-words"
            :class="
              l.level === 'ok'
                ? 'text-[#7ee0a0]'
                : l.level === 'warn'
                  ? 'text-[#ffc857]'
                  : l.level === 'error'
                    ? 'text-[#ffb4a8]'
                    : 'text-slate-200'
            "
          >
            {{ l.message }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
