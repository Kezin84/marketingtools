<script setup lang="ts">
import { Newspaper, Plus, Users } from 'lucide-vue-next';
import ListRow from '@/components/page/ListRow.vue';
import { usePeopleStore } from '@/stores/people';
import { scanLine, scanProgress } from '@/utils/peopleLook';

/** Cột các lần quét */
defineEmits<{ fresh: [] }>();
const store = usePeopleStore();
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="shrink-0 p-3 pb-2">
      <button type="button" class="pbtn is-main w-full" @click="$emit('fresh')">
        <Plus class="h-4 w-4" /> Quét mới
      </button>
    </div>
    <div class="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
      <ListRow
        v-for="s in store.scans"
        :key="s.id"
        :title="s.title"
        :sub="scanLine(s).text"
        :sub-tone="scanLine(s).tone"
        :icon="s.kind === 'group' ? Users : Newspaper"
        :tone="s.kind === 'group' ? 'good' : 'main'"
        :progress="scanProgress(s)"
        :on="store.openedId === s.id"
        @click="store.open(s.id)"
      />
      <p v-if="!store.scans.length" class="px-4 py-10 text-center text-sm text-[#93a3b4]">
        Chưa có lần quét nào.
      </p>
    </div>
  </div>
</template>
