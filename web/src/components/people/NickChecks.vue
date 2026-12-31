<script setup lang="ts">
import { Check } from 'lucide-vue-next';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { usePeopleStore } from '@/stores/people';

/** Chọn những nick đi mời kết bạn */
const store = usePeopleStore();
const personal = useFacebookPersonalStore();

function line(id: string): string {
  const q = store.queueOf(id);
  if (q.offline) return q.offline;
  const waiting = store.waitingOf(q);
  const today = q.limitNow ? `Hôm nay ${q.today}/${q.limitNow}` : `Hôm nay ${q.today}`;
  if (q.paused) return `${q.pauseReason ? 'Đang bị dừng' : 'Đang tạm dừng'}, chờ ${waiting}`;
  return `${today}, chờ ${waiting}`;
}
const warn = (id: string): boolean => {
  const q = store.queueOf(id);
  return Boolean(q.offline || q.pauseReason);
};
</script>

<template>
  <div>
    <p class="mb-1 text-[13px] text-[#93a3b4]">Nick nào đi mời</p>
    <button
      v-for="a in personal.accounts"
      :key="a.id"
      type="button"
      role="checkbox"
      :aria-checked="store.pickedNicks.includes(a.id)"
      class="-mx-2 flex w-[calc(100%+16px)] cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-white/5"
      @click="store.flipNick(a.id)"
    >
      <span
        class="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full"
        :class="
          store.pickedNicks.includes(a.id)
            ? 'bg-(--chat-main) text-white'
            : 'border-2 border-white/25'
        "
        ><Check v-if="store.pickedNicks.includes(a.id)" class="h-3.5 w-3.5"
      /></span>
      <MessengerNickAvatar :id="a.id" size="sm" />
      <span class="min-w-0 flex-1">
        <span class="block truncate font-semibold text-white">{{ store.nickName(a.id) }}</span>
        <span
          class="block text-[13px]"
          :class="warn(a.id) ? 'text-[#ffc857]' : 'truncate text-[#93a3b4]'"
          >{{ line(a.id) }}</span
        >
      </span>
    </button>
  </div>
</template>
