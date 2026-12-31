<script setup lang="ts">
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import ListRow from '@/components/page/ListRow.vue';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { usePeopleStore } from '@/stores/people';
import { queueLine } from '@/utils/peopleQueue';

/** Các nick và hôm nay đã mời được bao nhiêu người */
defineProps<{ nick: string }>();
defineEmits<{ pick: [id: string] }>();
const store = usePeopleStore();
const personal = useFacebookPersonalStore();
const rows = () =>
  personal.accounts.map((a) => {
    const q = store.queueOf(a.id);
    return {
      id: a.id,
      name: store.nickName(a.id),
      right: q.limitNow ? `${q.today}/${q.limitNow}` : `${q.today} hôm nay`,
      progress: q.limitNow ? (q.today / q.limitNow) * 100 : null,
      ...queueLine(q),
    };
  });
</script>

<template>
  <div class="space-y-0.5">
    <ListRow
      v-for="r in rows()"
      :key="r.id"
      :title="r.name"
      :right="r.right"
      :sub="r.text"
      :sub-tone="r.tone"
      :progress="r.progress"
      :on="r.id === nick"
      @click="$emit('pick', r.id)"
    >
      <template #lead><MessengerNickAvatar :id="r.id" size="rail" /></template>
    </ListRow>
  </div>
</template>
