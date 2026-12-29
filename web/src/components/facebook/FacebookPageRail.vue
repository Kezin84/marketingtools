<script setup lang="ts">
import { computed } from 'vue';
import { Layers } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import RailItem from '@/components/layout/RailItem.vue';
import RailShell from '@/components/layout/RailShell.vue';
import { useFacebookStore } from '@/stores/facebook';
import { facebookPagePicture, type FacebookStatus } from '@/utils/facebookApi';
import type { RailNick } from '@/utils/facebookRail';
import type { MoreItem } from '@/utils/moreMenu';
import { useRailDrag } from '@/utils/railDrag';

const props = defineProps<{
  /** all, page:ID hoặc nick:ID */
  scope: string;
  allName: string;
  /** Tổng số ở dòng tất cả */
  total: number;
  /** Số của từng Trang */
  counts: Record<string, number>;
  countTitle: string;
  errors: Record<string, string>;
  nicks: RailNick[];
  menu?: MoreItem[];
  /** Mặc định dùng danh sách Trang API; trang Bình luận truyền thêm Trang cookie */
  pages?: FacebookStatus['pages'];
}>();
const emit = defineEmits<{ select: [scope: string] }>();

const fb = useFacebookStore();
const drag = useRailDrag((from, to) => fb.movePage(from, to));
const pageList = computed(() => props.pages ?? fb.apiEnabledPages);
const summary = computed(() =>
  [
    pageList.value.length ? `${pageList.value.length} Trang` : '',
    props.nicks.length ? `${props.nicks.length} nick` : '',
  ]
    .filter(Boolean)
    .join(' · ')
);
</script>

<template>
  <RailShell
    title="Nick Facebook"
    add-to="/facebook/pages"
    add-label="Thêm hoặc bớt Trang"
    :menu="menu"
  >
    <RailItem
      :name="allName"
      :sub="summary"
      :on="scope === 'all'"
      :count="total"
      :count-title="countTitle"
      @click="emit('select', 'all')"
    >
      <span class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
    </RailItem>
    <!-- Nick cá nhân màu Messenger, giống khung chat của nó -->
    <RailItem
      v-for="n in nicks"
      :key="n.id"
      data-chat="messenger"
      :name="n.name"
      :sub="n.bad ? n.label : `Nick · ${n.label}`"
      :on="scope === `nick:${n.id}`"
      :live="!n.bad && !n.busy"
      :off="n.bad"
      :count="n.count"
      :count-title="countTitle"
      @click="emit('select', `nick:${n.id}`)"
    >
      <MessengerNickAvatar :id="n.id" size="rail" />
    </RailItem>
    <div
      v-if="pageList.length && nicks.length"
      class="mx-2 my-1.5 border-t border-white/10"
    />
    <RailItem
      v-for="p in pageList"
      :key="p.id"
      v-bind="drag(p.id)"
      :name="p.name"
      :sub="errors[p.id] ? 'Đang lỗi' : fb.hasPageApi(p) ? 'Trang · Đang nhận tin' : 'Trang · Cookie'"
      :on="scope === `page:${p.id}`"
      :live="!errors[p.id]"
      :off="Boolean(errors[p.id])"
      :count="counts[p.id]"
      :count-title="countTitle"
      @click="emit('select', `page:${p.id}`)"
    >
      <FacebookAvatar :src="facebookPagePicture(p.id)" :name="p.name" size="rail" />
    </RailItem>
  </RailShell>
</template>
