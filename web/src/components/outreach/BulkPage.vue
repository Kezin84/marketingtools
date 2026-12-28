<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { PencilLine, Search } from 'lucide-vue-next';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import NewsBell from '@/components/layout/NewsBell.vue';
import PageWide from '@/components/page/PageWide.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import { doneOf, isLive, RUN_LOOK, RUN_TONE, runLine, type BulkRun } from '@/utils/bulkView';
import { foldText } from '@/utils/listChips';
import type { MoreItem } from '@/utils/moreMenu';

/** Khung trang Nhắn hàng loạt: soạn đợt mới, các đợt đang gửi, các đợt đã xong. */
const props = defineProps<{
  /** Nick đang chọn */
  sub: string;
  runs: BulkRun[];
  /** Có đếm khách trả lời không */
  replies: boolean;
  menu?: MoreItem[];
}>();
/** Đợt đang mở, rỗng = chưa mở đợt nào */
const open = defineModel<string>({ required: true });
defineSlots<{ rail(): unknown; lead?(): unknown; compose(): unknown; run(): unknown }>();

const tab = ref<'new' | 'live' | 'done'>('new');
const lists = computed(() => ({
  live: props.runs.filter(isLive),
  done: props.runs.filter((r) => !isLive(r)),
}));
const current = computed(() => props.runs.find((r) => r.id === open.value));
// Mở một đợt từ thông báo, hoặc đợt đang xem vừa gửi xong: tab đi theo đợt đó
watch(
  current,
  (r) => {
    if (r) tab.value = isLive(r) ? 'live' : 'done';
  },
  { immediate: true }
);
const picked = computed({
  get: () => tab.value,
  set: (id: string) => {
    tab.value = id as typeof tab.value;
    // Chỉ có một đợt thì mở luôn, khỏi bấm thêm lần nữa
    const list = id === 'new' ? [] : lists.value[id as 'live' | 'done'];
    open.value = list.length === 1 ? list[0].id : '';
  },
});
const list = computed(() => (tab.value === 'new' ? [] : lists.value[tab.value]));
const search = ref('');
const shown = computed(() => {
  const q = foldText(search.value.trim());
  return list.value.filter((r) => !q || foldText(r.name).includes(q));
});
const pct = (r: BulkRun, n: number): string => `${(n / Math.max(1, r.total)) * 100}%`;
</script>

<template>
  <PageWide title="Nhắn hàng loạt" :sub="sub">
    <template #rail><slot name="rail" /></template>
    <template #lead><slot name="lead" /></template>
    <template #tabs>
      <SegTabs
        v-model="picked"
        fit
        label="Phần của trang"
        :tabs="[
          { id: 'new', label: 'Soạn đợt mới' },
          { id: 'live', label: 'Đang gửi', count: lists.live.length },
          { id: 'done', label: 'Đã xong', count: lists.done.length },
        ]"
      />
    </template>
    <template #actions>
      <NewsBell class="max-lg:hidden" />
      <MoreMenu v-if="tab === 'done' && !current && menu?.length" :items="menu" label="Tuỳ chọn" />
    </template>

    <slot v-if="tab === 'new'" name="compose" />
    <slot v-else-if="current" name="run" />
    <div v-else class="min-h-0 flex-1 overflow-y-auto p-3 lg:p-4">
      <label
        v-if="list.length > 6"
        class="mb-3 flex h-[42px] max-w-md items-center gap-2.5 rounded-full bg-[#17212b] px-3.5 ring-(--chat-accent) focus-within:ring-1"
      >
        <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
        <input
          v-model="search"
          type="search"
          placeholder="Tìm đợt gửi"
          aria-label="Tìm đợt gửi"
          class="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-[#7f8fa0] lg:text-sm"
        />
      </label>
      <ul class="space-y-2.5">
        <li v-for="r in shown" :key="r.id">
          <button
            type="button"
            class="flex w-full cursor-pointer items-center gap-3.5 rounded-2xl bg-[#17212b] px-4 py-3 text-left hover:bg-[#1c2834]"
            @click="open = r.id"
          >
            <span
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white"
              :class="RUN_TONE[RUN_LOOK[r.state].tone]"
              ><component :is="RUN_LOOK[r.state].icon" class="h-5 w-5"
            /></span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[15px] font-bold text-white">{{ r.name }}</span>
              <span class="block truncate text-[13px] text-[#93a3b4]">{{ runLine(r) }}</span>
              <span
                v-if="isLive(r)"
                class="mt-2 flex h-1.5 overflow-hidden rounded-full bg-white/12"
              >
                <span class="bg-[#4dcd7e]" :style="{ width: pct(r, r.count.sent) }" />
                <span class="bg-[#ff8a7a]" :style="{ width: pct(r, r.count.failed) }" />
                <span class="bg-[#ffc857]" :style="{ width: pct(r, r.count.skipped) }" />
              </span>
            </span>
            <span class="shrink-0 text-right text-[13px] text-[#93a3b4]">
              <b class="block text-[15px] text-white tabular-nums">{{
                isLive(r) ? `${doneOf(r)}/${r.total}` : `${r.count.sent} đã gửi`
              }}</b>
              <span v-if="replies && r.replied" :class="r.open ? 'text-[#7ee0a0]' : ''"
                >{{ r.replied }} khách trả lời</span
              >
              <span v-else-if="r.count.failed" class="text-[#ffb4a8]"
                >{{ r.count.failed }} lỗi</span
              >
            </span>
          </button>
        </li>
      </ul>
      <div v-if="!shown.length" class="py-16 text-center text-[#93a3b4]">
        <p>
          {{
            search
              ? 'Không có đợt nào khớp.'
              : tab === 'live'
                ? 'Không có đợt nào đang gửi.'
                : 'Chưa có đợt nào gửi xong.'
          }}
        </p>
        <button v-if="!search" type="button" class="pbtn is-main mt-4" @click="picked = 'new'">
          <PencilLine class="h-4 w-4" /> Soạn đợt mới
        </button>
      </div>
    </div>
  </PageWide>
</template>
