<script setup lang="ts">
import { computed } from 'vue';
import NickChecks from '@/components/people/NickChecks.vue';
import { usePeopleStore } from '@/stores/people';
import { daysToFinish } from '@/utils/peoplePlan';

/** Chọn nick rồi cho biết chia thế nào, mấy ngày thì xong */
const props = defineProps<{ count: number }>();
const store = usePeopleStore();

const plan = computed(() => {
  const nicks = store.pickedNicks;
  if (!nicks.length) return 'Chọn ít nhất một nick để đi mời.';
  if (!props.count) return 'Tick chọn người muốn kết bạn ở danh sách.';
  const each = Math.ceil(props.count / nicks.length);
  const days = Math.max(
    ...nicks.map((id) => {
      const q = store.queueOf(id);
      return daysToFinish(q, Math.min(5000, store.waitingOf(q) + each));
    })
  );
  const share =
    nicks.length === 1
      ? ''
      : `Chia đều, mỗi nick ${props.count % nicks.length ? 'khoảng ' : ''}${each} người. `;
  return `${share}Tính cả người đang chờ thì ${days <= 1 ? 'trong hôm nay' : `khoảng ${days} ngày`} là xong.`;
});
</script>

<template>
  <div class="space-y-3">
    <NickChecks />
    <p class="border-t border-white/8 pt-3 text-[13.5px] leading-relaxed text-slate-200">
      {{ plan }}
      <span v-if="store.pickedNicks.length > 1" class="text-[#93a3b4]"
        >Hai nick không mời trùng một người.</span
      >
    </p>
  </div>
</template>
