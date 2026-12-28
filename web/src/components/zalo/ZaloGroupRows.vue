<script setup lang="ts">
import { Loader2 } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import ListRow from '@/components/page/ListRow.vue';
import NickTick from '@/components/page/NickTick.vue';
import { useZaloChatStore } from '@/stores/zaloChat';
import type { ZaloGroupPick } from '@/utils/zaloGroupPick';

/** Các dòng nhóm có ô chọn */
const props = defineProps<{ pick: ZaloGroupPick }>();
const chat = useZaloChatStore();
const { source, all, shown, mine, others, toggle, reload } = props.pick;
</script>

<template>
  <p v-if="source?.loading && !all.length" class="py-10 text-center">
    <Loader2 class="mx-auto h-5 w-5 animate-spin text-(--chat-tick)" />
  </p>
  <p
    v-else-if="source?.error"
    role="alert"
    class="mx-1 mb-2 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[13px] text-[#ffb4a8]"
  >
    {{ source.error }}
    <button type="button" class="cursor-pointer font-semibold underline" @click="reload">
      Thử lại
    </button>
  </p>
  <p v-else-if="!shown.length" class="px-4 py-10 text-center text-sm text-[#93a3b4]">
    {{ all.length ? 'Không có nhóm nào khớp.' : 'Nick này chưa có nhóm nào.' }}
  </p>
  <ListRow
    v-for="g in shown"
    :key="g.chat"
    :title="g.name"
    :sub="
      others.has(g.chat)
        ? `Đã chọn ở ${chat.nickName(others.get(g.chat)!)}`
        : `${g.total} người${g.admin ? ', mình quản lý' : ''}`
    "
    :sub-tone="others.has(g.chat) ? 'wait' : 'dim'"
    style="content-visibility: auto; contain-intrinsic-size: auto 60px"
    @click="toggle(g)"
  >
    <template #lead><AccountPicture :src="g.avatar" :name="g.name" size="rail" /></template>
    <template #end>
      <NickTick :on="mine.has(g.chat)" :label="`Chọn ${g.name}`" @flip="toggle(g)" />
    </template>
  </ListRow>
</template>
