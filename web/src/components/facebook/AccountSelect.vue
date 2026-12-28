<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, ChevronDown } from 'lucide-vue-next';
import AccountAvatar from '@/components/facebook/AccountAvatar.vue';
import { ACCOUNT_KINDS, type AccountOption } from '@/utils/facebookRail';

/** Ô chọn Trang hoặc nick, có avatar và tên. */
const props = defineProps<{
  label: string;
  options: AccountOption[];
  placeholder?: string;
  disabled?: boolean;
}>();
const model = defineModel<string>({ required: true });

const open = ref(false);
const trigger = ref<HTMLButtonElement | null>(null);

const groups = computed(() =>
  (Object.keys(ACCOUNT_KINDS) as AccountOption['kind'][])
    .map((kind) => ({
      kind,
      title: ACCOUNT_KINDS[kind],
      options: props.options.filter((o) => o.kind === kind),
    }))
    .filter((g) => g.options.length > 0)
);
const TAG_TONE = {
  good: 'bg-[#1f7a45]/40 text-[#7ee0a0]',
  bad: 'bg-[#a03434]/40 text-[#ffb4a8]',
  muted: 'bg-white/8 text-slate-300',
} as const;
const current = computed(() => props.options.find((o) => o.value === model.value));

function close(): void {
  open.value = false;
  trigger.value?.focus();
}
function pick(value: string): void {
  if (value !== model.value) model.value = value;
  close();
}
</script>

<template>
  <div class="relative" @keydown.esc.stop="close">
    <button
      ref="trigger"
      type="button"
      :disabled="disabled"
      class="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-xl bg-[#0e1621] px-2.5 py-1.5 text-left ring-(--chat-accent) transition hover:ring-1 focus-visible:ring-1 focus-visible:outline-none disabled:cursor-default disabled:opacity-50"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-label="`${label}: ${current?.name || placeholder || 'chưa chọn'}`"
      @click="open = !open"
    >
      <AccountAvatar v-if="current" :option="current" />
      <span class="min-w-0 flex-1">
        <span
          class="block truncate text-sm leading-tight font-semibold"
          :class="current ? 'text-slate-100' : 'text-slate-400'"
          >{{ current?.name || placeholder || 'Chưa chọn' }}</span
        >
        <span
          v-if="current && current.kind !== 'all'"
          class="block truncate text-[11px] leading-tight text-slate-400"
          >{{ ACCOUNT_KINDS[current.kind] }}</span
        >
      </span>
      <span
        v-if="current?.tag"
        class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold"
        :class="TAG_TONE[current.tag.tone]"
        >{{ current.tag.text }}</span
      >
      <ChevronDown
        class="h-4 w-4 shrink-0 text-slate-400 transition-transform"
        :class="open ? 'rotate-180' : ''"
      />
    </button>

    <template v-if="open">
      <div class="fixed inset-0 z-30" @click="close" />
      <div
        role="listbox"
        :aria-label="label"
        class="absolute inset-x-0 top-full z-40 mt-1.5 max-h-72 overflow-y-auto rounded-2xl border border-white/10 bg-[#1d2935] p-1.5 shadow-2xl"
      >
        <template v-for="g in groups" :key="g.kind">
          <p v-if="g.title" class="px-2.5 pt-2.5 pb-1 text-[11px] font-semibold text-slate-400">
            {{ g.title }}
          </p>
          <button
            v-for="o in g.options"
            :key="o.value"
            type="button"
            role="option"
            :aria-selected="o.value === model"
            class="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition"
            :class="o.value === model ? 'bg-(--chat-own)' : 'hover:bg-white/8'"
            @click="pick(o.value)"
          >
            <AccountAvatar :option="o" />
            <span class="min-w-0 flex-1 truncate text-sm font-medium text-slate-100">{{
              o.name
            }}</span>
            <span
              v-if="o.tag"
              class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold"
              :class="TAG_TONE[o.tag.tone]"
              >{{ o.tag.text }}</span
            >
            <Check v-if="o.value === model" class="h-4 w-4 shrink-0 text-white" />
          </button>
        </template>
      </div>
    </template>
  </div>
</template>
