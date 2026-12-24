<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, ChevronDown, Layers } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';

/** Ô chọn nick Zalo trên điện thoại, mục đầu là Mẫu chung. */
const props = defineProps<{
  nicks: Array<{ id: string; name: string; avatar: string }>;
  status: Record<string, { label: string; active: boolean }>;
}>();
/** default = Mẫu chung */
const model = defineModel<string>({ required: true });

const open = ref(false);
const options = computed(() => [{ id: 'default', name: 'Mẫu chung', avatar: '' }, ...props.nicks]);
const current = computed(() => options.value.find((o) => o.id === model.value) || options.value[0]);

function pick(id: string): void {
  open.value = false;
  model.value = id;
}
</script>

<template>
  <div class="relative lg:hidden" @keydown.esc.stop="open = false">
    <button
      type="button"
      class="flex min-h-11 w-full items-center gap-2.5 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-left"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-label="`Đang sửa ${current.name}. Bấm để chọn nick`"
      @click="open = !open"
    >
      <span
        v-if="current.id === 'default'"
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30"
        ><Layers class="h-4 w-4"
      /></span>
      <FacebookAvatar v-else :src="current.avatar" :name="current.name" size="sm" />
      <span class="min-w-0 flex-1 truncate text-[13px] font-semibold text-slate-100">{{
        current.name
      }}</span>
      <ChevronDown
        class="h-4 w-4 shrink-0 text-slate-400 transition-transform"
        :class="open ? 'rotate-180' : ''"
      />
    </button>
    <template v-if="open">
      <div class="fixed inset-0 z-30" @click="open = false" />
      <div
        role="listbox"
        aria-label="Chọn nick Zalo"
        class="absolute inset-x-0 top-full z-40 mt-1.5 max-h-[60dvh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-1.5 shadow-2xl"
      >
        <button
          v-for="o in options"
          :key="o.id"
          type="button"
          role="option"
          :aria-selected="o.id === current.id"
          class="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition hover:bg-slate-800"
          :class="o.id === current.id ? 'bg-sky-500/12' : ''"
          @click="pick(o.id)"
        >
          <span
            v-if="o.id === 'default'"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-sky-400"
            ><Layers class="h-4 w-4"
          /></span>
          <FacebookAvatar v-else :src="o.avatar" :name="o.name" size="sm" />
          <span class="min-w-0 flex-1 truncate text-[13px] font-semibold text-slate-100">{{
            o.name
          }}</span>
          <span
            v-if="o.id !== 'default' && status[o.id]"
            class="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
            :class="
              status[o.id].active
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-slate-800 text-slate-400'
            "
            >{{ status[o.id].label }}</span
          >
          <Check v-if="o.id === current.id" class="h-4 w-4 shrink-0 text-sky-400" />
        </button>
      </div>
    </template>
  </div>
</template>
