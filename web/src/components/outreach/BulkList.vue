<script setup lang="ts">
import { computed, ref } from 'vue';
import { PencilLine, Plus } from 'lucide-vue-next';
import ListChips from '@/components/inbox/ListChips.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import { doneOf, RUN_LOOK, secondsLeft, type BulkRun } from '@/utils/bulkView';
import type { ListChip } from '@/utils/listChips';
import type { MoreItem } from '@/utils/moreMenu';
import { formatDuration } from '@/utils/outreachApi';
import { shortDay } from '@/utils/time';

/** Cột các đợt gửi của nick đang xem. Dòng đầu là đợt đang soạn. */
const props = defineProps<{
  nick: string;
  runs: BulkRun[];
  draftName: string;
  draftPeople: number;
  menu?: MoreItem[];
}>();
/** Rỗng = đợt đang soạn */
const picked = defineModel<string>({ required: true });
const emit = defineEmits<{ open: [] }>();
defineSlots<{ lead?(): unknown }>();

type Filter = 'all' | 'live' | 'done';
const search = ref('');
const filter = ref<Filter>('all');
const live = (r: BulkRun): boolean => r.state === 'running' || r.state === 'paused';
const chips = computed<ListChip[]>(() =>
  (
    [
      ['all', 'Tất cả', 0],
      ['live', 'Đang gửi', props.runs.filter(live).length],
      ['done', 'Đã xong', 0],
    ] as const
  ).map(([id, label, count]) => ({ id, label, count, on: filter.value === id }))
);
const shown = computed(() => {
  const q = search.value.trim().toLowerCase();
  return props.runs.filter(
    (r) =>
      (!q || r.name.toLowerCase().includes(q)) &&
      (filter.value === 'all' || (filter.value === 'live') === live(r))
  );
});

function subOf(r: BulkRun): string {
  if (r.state === 'running') {
    const left = secondsLeft(r);
    return left ? `Đang gửi, còn khoảng ${formatDuration(left)}` : 'Đang gửi';
  }
  if (r.state === 'paused') return `Đang tạm dừng ở ${doneOf(r)}/${r.total}`;
  const bad = r.count.failed ? `, ${r.count.failed} người lỗi` : '';
  return `${r.state === 'stopped' ? 'Đã dừng, gửi' : 'Đã gửi'} ${r.count.sent}${bad}`;
}
function pick(id: string): void {
  picked.value = id;
  emit('open');
}
</script>

<template>
  <ListPane
    v-model:search="search"
    title="Nhắn hàng loạt"
    :sub="`${nick} · ${runs.length} đợt đã gửi`"
    placeholder="Tìm đợt gửi"
    rail
  >
    <template v-if="$slots.lead" #lead><slot name="lead" /></template>
    <template #actions>
      <button
        type="button"
        class="icon-btn"
        title="Soạn đợt mới"
        aria-label="Soạn đợt mới"
        @click="pick('')"
      >
        <Plus class="h-5 w-5" />
      </button>
      <MoreMenu v-if="menu?.length" :items="menu" label="Tuỳ chọn các đợt gửi" />
    </template>
    <template #filters
      ><ListChips :chips="chips" @pick="filter = $event as Filter"
    /></template>

    <ListRow
      v-if="!search"
      :title="draftName || 'Đợt mới'"
      right="Nháp"
      :sub="draftPeople ? `${draftPeople} người, chưa gửi` : 'Chưa có người nhận'"
      :icon="PencilLine"
      :on="!picked"
      @click="pick('')"
    />
    <ListRow
      v-for="r in shown"
      :key="r.id"
      :title="r.name"
      :right="live(r) ? `${doneOf(r)}/${r.total}` : shortDay(r.createdAt)"
      :sub="subOf(r)"
      :sub-tone="r.state === 'paused' ? 'wait' : 'dim'"
      :icon="RUN_LOOK[r.state].icon"
      :tone="RUN_LOOK[r.state].tone"
      :progress="live(r) ? (doneOf(r) / Math.max(1, r.total)) * 100 : null"
      :on="picked === r.id"
      @click="pick(r.id)"
    />
    <p v-if="!shown.length" class="px-6 py-8 text-center text-xs text-slate-400">
      {{ runs.length ? 'Không có đợt nào khớp.' : 'Các đợt đã gửi sẽ hiện ở đây.' }}
    </p>
  </ListPane>
</template>
