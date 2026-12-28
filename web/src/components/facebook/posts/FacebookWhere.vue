<script setup lang="ts">
import { computed } from 'vue';
import { Check, ChevronRight, House, UsersRound } from 'lucide-vue-next';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import BulkStep from '@/components/outreach/BulkStep.vue';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import type { PickRow } from '@/utils/nickPicker';

/** Bước 1: đăng lên tường hay vào nhóm, bằng Trang và nick nào */
const props = defineProps<{
  places: PickRow[];
  picked: Set<string>;
  wide: boolean;
  /** Vào nhóm: mỗi nơi đã chọn bao nhiêu nhóm, bấm vào để chọn nhóm */
  groups?: (id: string) => number;
}>();
const where = defineModel<'wall' | 'group'>('where', { required: true });
const TABS = [
  { id: 'wall', label: 'Lên tường', icon: House },
  { id: 'group', label: 'Vào nhóm', icon: UsersRound },
];
const tab = computed({
  get: () => where.value as string,
  set: (id) => (where.value = id as 'wall' | 'group'),
});
function say(p: PickRow): string {
  if (!props.groups) return p.off ? p.sub : p.section || '';
  const n = props.groups(p.id);
  return n ? `${n} nhóm` : p.off ? 'Cần kiểm tra lại' : 'Chọn nhóm';
}
const emit = defineEmits<{ toggle: [id: string]; all: [] }>();
const all = computed(() => props.places.every((p) => props.picked.has(p.id)));
</script>

<template>
  <BulkStep :n="1" title="Đăng ở đâu">
    <template #end>
      <SegTabs v-model="tab" fit label="Đăng ở đâu" :tabs="TABS" :class="wide ? '' : 'w-full'" />
    </template>
    <p class="flex gap-3 text-[13px] text-[#93a3b4]">
      <span class="min-w-0 flex-1">{{
        groups ? 'Bấm vào Trang hoặc nick để chọn nhóm' : 'Trang và nick cá nhân chọn chung một chỗ'
      }}</span>
      <button
        v-if="!groups && places.length > 1"
        type="button"
        class="shrink-0 cursor-pointer text-(--chat-tick) hover:underline"
        @click="emit('all')"
      >
        {{ all ? 'Bỏ chọn hết' : 'Chọn hết' }}
      </button>
    </p>
    <FacebookGate need="post" inline />
    <div
      class="grid max-h-[272px] gap-2 overflow-y-auto"
      :class="wide ? 'grid-cols-2' : ''"
      style="--av: 38px"
    >
      <button
        v-for="p in places"
        :key="p.id"
        type="button"
        :role="groups ? undefined : 'checkbox'"
        :aria-checked="groups ? undefined : picked.has(p.id)"
        :aria-label="`${p.name}, ${groups ? say(p) : p.section}`"
        class="flex min-w-0 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--chat-tick)"
        :class="picked.has(p.id) ? 'bg-(--chat-own)/70' : 'bg-[#0e1621] hover:bg-[#121d2a]'"
        @click="emit('toggle', p.id)"
      >
        <AccountPicture :src="p.src" :name="p.name" size="rail" />
        <span class="min-w-0 flex-1">
          <span class="block truncate font-semibold text-white">{{ p.name }}</span>
          <span
            class="block truncate text-[13px]"
            :class="
              p.off && !groups?.(p.id)
                ? 'text-[#ffc857]'
                : groups && picked.has(p.id)
                  ? 'text-(--chat-tick)'
                  : 'text-[#b7c4d1]'
            "
            >{{ say(p) }}</span
          >
        </span>
        <ChevronRight v-if="groups" class="h-4.5 w-4.5 shrink-0 text-[#93a3b4]" />
        <span
          v-else
          class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
          :class="picked.has(p.id) ? 'bg-(--chat-main) text-white' : 'border-2 border-white/30'"
          ><Check v-if="picked.has(p.id)" class="h-3.5 w-3.5"
        /></span>
      </button>
    </div>
  </BulkStep>
</template>
