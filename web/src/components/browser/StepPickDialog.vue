<script setup lang="ts">
import { computed, ref } from 'vue';
import { Crosshair, PanelRight, Plus, Search, Star } from 'lucide-vue-next';
import KindRow from '@/components/browser/flow/KindRow.vue';
import SampleCard from '@/components/browser/flow/SampleCard.vue';
import SampleDialog from '@/components/browser/flow/SampleDialog.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useLayoutStore } from '@/stores/layout';
import { usePcFlowStore } from '@/stores/pcFlow';
import { isBox, kindOf, PICKABLE, searchKinds, STEP_GROUPS } from '@/utils/pcStepKinds';
import type { PcWorkflowStepType } from '@/utils/pcWorkflowApi';

/** Bảng lớn có mọi việc máy làm được, chia nhóm, kèm ảnh mẫu. Điện thoại thì thành danh sách. */
const props = defineProps<{ noLoop?: boolean; where?: string }>();
const emit = defineEmits<{
  close: [];
  pick: [type: PcWorkflowStepType];
  /** Thu về cột bên phải */
  side: [];
  point: [];
}>();
const flow = usePcFlowStore();
const layout = useLayoutStore();

const search = ref('');
const group = ref('hot');
const groups = computed(() => [
  { id: 'hot', name: 'Hay dùng', icon: Star, kinds: flow.favorites.map(kindOf) },
  ...STEP_GROUPS.map((g) => ({ ...g, kinds: g.kinds.filter((k) => !k.old) })),
]);
const allowed = (type: PcWorkflowStepType): boolean => !props.noLoop || !isBox(type);
/** Điện thoại: nhóm nào cũng hiện, xếp nối nhau. Máy tính: chỉ nhóm đang chọn. */
const sections = computed(() => {
  const q = search.value.trim();
  const list = q
    ? [{ id: 'found', name: '', kinds: searchKinds(q) }]
    : layout.isDesktop
      ? groups.value.filter((g) => g.id === group.value)
      : groups.value;
  return list
    .map((g) => ({
      id: g.id,
      name: q ? `Thấy ${g.kinds.length} bước` : g.name,
      kinds: g.kinds.filter((k) => allowed(k.type)),
    }))
    .filter((g) => g.kinds.length || q);
});
const looking = ref<PcWorkflowStepType | ''>('');
const shown = computed(() => {
  const kinds = sections.value.flatMap((s) => s.kinds);
  return kinds.find((k) => k.type === looking.value) || kinds[0] || null;
});
const zoom = ref('');
/** Máy tính: bấm một dòng là chọn xem, bấm lần nữa mới thêm. Điện thoại: bấm là thêm. */
function press(type: PcWorkflowStepType): void {
  if (!layout.isDesktop || !flow.prefs.samples || looking.value === type) emit('pick', type);
  else looking.value = type;
}
</script>

<template>
  <PageDialog
    title="Thêm bước"
    :sub="where || `${PICKABLE.length} việc máy làm được`"
    size="huge"
    @close="emit('close')"
  >
    <template #actions>
      <label class="mr-2 hidden items-center gap-2.5 font-semibold text-white lg:flex">
        Hiện ảnh mẫu
        <SwitchToggle v-model="flow.prefs.samples" label="Hiện ảnh mẫu" />
      </label>
      <button type="button" class="pbtn mr-1 max-lg:hidden" @click="emit('side')">
        <PanelRight class="h-4 w-4" />
        Thu về cột bên phải
      </button>
    </template>
    <div class="-m-4 flex flex-col lg:h-[min(640px,76vh)] lg:flex-row">
      <nav
        class="hidden w-[225px] shrink-0 space-y-1 overflow-y-auto border-r border-black/30 p-2.5 lg:block"
        aria-label="Nhóm việc"
      >
        <button
          v-for="g in groups"
          :key="g.id"
          type="button"
          class="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left"
          :class="
            !search.trim() && group === g.id
              ? 'bg-(--chat-own) font-semibold text-white'
              : 'hover:bg-white/6'
          "
          @click="
            group = g.id;
            search = '';
          "
        >
          <component :is="g.icon" class="h-4.5 w-4.5 shrink-0 text-(--chat-tick)" />
          <span class="min-w-0 flex-1">{{ g.name }}</span>
          <span class="text-[13px] text-[#a9b8c7]">{{ g.kinds.length }}</span>
        </button>
      </nav>
      <div class="flex min-w-0 flex-1 flex-col">
        <div class="sticky -top-4 z-10 flex gap-2 bg-[#17212b] p-3">
          <label
            class="flex h-[42px] min-w-0 flex-1 items-center gap-2.5 rounded-full bg-[#0e1621] px-3.5 ring-(--chat-accent) focus-within:ring-1"
          >
            <Search class="h-4 w-4 shrink-0 text-[#7f8fa0]" />
            <input
              v-model="search"
              type="search"
              placeholder="Ví dụ: chụp, dán, giá"
              aria-label="Tìm việc muốn làm"
              class="w-full min-w-0 bg-transparent text-[13.5px] outline-none placeholder:text-[#93a3b4] max-lg:text-base"
            />
          </label>
          <button
            type="button"
            class="pbtn !min-h-[42px]"
            title="Mở trang, chạm vào chỗ cần làm"
            @click="emit('point')"
          >
            <Crosshair class="h-4 w-4 text-(--chat-tick)" />
            Chỉ vào trang
          </button>
        </div>
        <div class="min-h-0 flex-1 space-y-4 px-3 pb-4 lg:overflow-y-auto">
          <section v-for="s in sections" :key="s.id">
            <h4 class="mb-1.5 px-1 text-[13px] text-[#a9b8c7]">{{ s.name }}</h4>
            <div class="space-y-1.5">
              <KindRow
                v-for="k in s.kinds"
                :key="k.type"
                :kind="k"
                :on="layout.isDesktop && flow.prefs.samples && shown?.type === k.type"
                pic
                @pick="press(k.type)"
                @sample="zoom = k.type"
              />
            </div>
          </section>
          <p v-if="!sections[0]?.kinds.length" class="px-1 text-[#a9b8c7]">
            Không có bước nào khớp, thử chữ khác.
          </p>
        </div>
      </div>
      <aside
        v-if="shown && flow.prefs.samples"
        class="hidden w-[375px] shrink-0 flex-col border-l border-black/30 bg-[#0e1621] lg:flex"
        aria-label="Ảnh mẫu"
      >
        <div class="min-h-0 flex-1 overflow-y-auto p-4">
          <h4 class="font-bold text-white">{{ shown.name }}</h4>
          <p class="mb-3 text-[13px] text-[#a9b8c7]">{{ shown.hint }}</p>
          <SampleCard :kind="shown.type" @open="zoom = shown.type" />
        </div>
        <div class="p-4 pt-2">
          <button
            type="button"
            class="pbtn is-main w-full !min-h-11"
            @click="emit('pick', shown.type)"
          >
            <Plus class="h-4 w-4" />
            Thêm bước này
          </button>
        </div>
      </aside>
    </div>
  </PageDialog>
  <SampleDialog v-if="zoom" :kind="zoom" @close="zoom = ''" />
</template>
