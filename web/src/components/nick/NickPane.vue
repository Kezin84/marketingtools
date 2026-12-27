<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Plus } from 'lucide-vue-next';
import NickPicture from '@/components/nick/NickPicture.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import NewsBell from '@/components/layout/NewsBell.vue';
import PlatformTabs from '@/components/layout/PlatformTabs.vue';
import { useLayoutStore } from '@/stores/layout';
import type { NickEntry } from '@/utils/nickEntry';

/** Cột danh sách của trang Nick: ô đổi nền tảng, ô tìm, từng nick và nút gạt nếu có. */
const props = withDefaults(
  defineProps<{
    title: string;
    sub?: string;
    /** Nick đang mở */
    modelValue: string;
    rows: NickEntry[];
    addLabel?: string;
    ready?: boolean;
  }>(),
  { sub: '', addLabel: 'Thêm nick', ready: true }
);
// Không dùng defineModel: bấm lại đúng nick đang chọn vẫn phải báo để điện thoại mở phần chi tiết
const emit = defineEmits<{ add: []; 'update:modelValue': [id: string] }>();
defineSlots<{
  actions?(): unknown;
  filters?(): unknown;
  end?(p: { nick: NickEntry }): unknown;
  before?(): unknown;
  empty?(): unknown;
  foot?(): unknown;
}>();

// Ô đổi nền tảng đã nằm trong cột này nên đầu trang không hiện thêm
const layout = useLayoutStore();
onMounted(() => layout.railCount++);
onBeforeUnmount(() => layout.railCount--);

const search = ref('');
const shown = computed(() => {
  const q = search.value.trim().toLowerCase();
  return q
    ? props.rows.filter((r) => `${r.name} ${r.sub} ${r.find || ''}`.toLowerCase().includes(q))
    : props.rows;
});
</script>

<template>
  <ListPane
    v-model:search="search"
    :title="title"
    :sub="sub"
    :placeholder="rows.length > 1 ? 'Tìm nick' : ''"
  >
    <template #actions>
      <NewsBell class="max-lg:hidden" />
      <slot name="actions" />
      <button
        type="button"
        class="icon-btn"
        :title="addLabel"
        :aria-label="addLabel"
        @click="emit('add')"
      >
        <Plus class="h-5 w-5" />
      </button>
    </template>
    <template #top>
      <PlatformTabs class="mx-3 mb-2.5 max-lg:hidden" />
    </template>
    <template v-if="$slots.filters" #filters><slot name="filters" /></template>
    <slot name="before" />
    <ListRow
      v-for="n in shown"
      :key="n.id"
      :title="n.name"
      :sub="n.sub"
      :sub-tone="n.subTone"
      :right="n.right"
      :on="layout.isDesktop && modelValue === n.id"
      @click="emit('update:modelValue', n.id)"
    >
      <template #lead><NickPicture :nick="n" /></template>
      <template v-if="$slots.end" #end><slot name="end" :nick="n" /></template>
    </ListRow>
    <p v-if="rows.length && !shown.length" class="px-4 py-8 text-center text-sm text-[#93a3b4]">
      Không có nick nào khớp.
    </p>
    <template v-if="ready && !rows.length">
      <slot name="empty">
        <div class="px-4 py-10 text-center text-sm text-[#93a3b4]">
          <p>Chưa có nick nào.</p>
          <button type="button" class="pbtn is-main mt-3" @click="emit('add')">
            {{ addLabel }}
          </button>
        </div>
      </slot>
    </template>
    <template v-if="$slots.foot" #foot><slot name="foot" /></template>
  </ListPane>
</template>
