<script setup lang="ts">
import { computed } from 'vue';
import { Layers } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import RailItem from '@/components/layout/RailItem.vue';
import RailShell from '@/components/layout/RailShell.vue';
import RailResizer from '@/components/layout/RailResizer.vue';
import { useLayoutStore } from '@/stores/layout';
import type { ChatNick } from '@/utils/chatNicks';
import { phaseNickState } from '@/utils/nickState';

/** Cột nick bên trái trang tin nhắn của Zalo, Instagram, Threads, WhatsApp */
const props = defineProps<{
  /** Tên nền tảng */
  service: string;
  nicks: ChatNick[];
  /** Trang thêm nick */
  addTo: string;
}>();
/** all hoặc mã nick */
const selected = defineModel<string>({ required: true });

const layout = useLayoutStore();
const rows = computed(() => props.nicks.map((n) => ({ n, state: phaseNickState(n.phase) })));
const total = computed(() => props.nicks.reduce((sum, n) => sum + n.unread, 0));
</script>

<template>
  <template v-if="!layout.accountRailHidden">
    <RailShell
      class="hidden lg:flex"
      :title="`Nick ${service}`"
      :add-to="addTo"
      :add-label="`Thêm nick ${service}`"
    >
      <RailItem
        name="Tất cả nick"
        :sub="`${nicks.length} nick`"
        :on="selected === 'all'"
        :count="total"
        count-title="Cuộc trò chuyện chưa đọc"
        @click="selected = 'all'"
      >
        <span class="rail-all"><Layers class="h-1/2 w-1/2" /></span>
      </RailItem>
      <RailItem
        v-for="{ n, state } in rows"
        :key="n.id"
        :name="n.name"
        :sub="state.sub"
        :on="selected === n.id"
        :live="state.live"
        :off="state.off"
        :count="n.unread"
        count-title="Cuộc trò chuyện chưa đọc"
        @click="selected = n.id"
      >
        <AccountPicture :src="n.avatarUrl" :name="n.name" size="rail" />
      </RailItem>
    </RailShell>
    <RailResizer />
  </template>
</template>
