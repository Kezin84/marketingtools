<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Layers } from 'lucide-vue-next';
import AiNickAvatar from '@/components/ai/AiNickAvatar.vue';
import { MANY, scopeKey, useOutreachStore } from '@/stores/outreach';
import { OUTREACH_PLATFORMS, type OutreachGroup, type OutreachPlatform } from '@/utils/outreachApi';

/** Chọn nick để chào khách. PC là cột bên trái, điện thoại là hàng kéo ngang. */
const props = defineProps<{ group: OutreachGroup }>();
const picked = defineModel<string>({ required: true });

const TITLE: Record<OutreachPlatform, string> = {
  messenger: 'Nick cá nhân',
  page: 'Trang',
  zalo: 'Nick Zalo',
  instagram: 'Nick Instagram',
  threads: 'Nick Threads',
  whatsapp: 'Nick WhatsApp',
};
const store = useOutreachStore();
const sections = computed(() =>
  OUTREACH_PLATFORMS[props.group]
    .map((platform) => ({
      platform,
      nicks: store.states[platform]?.nicks || [],
      dayMax: store.states[platform]?.dayMax || 0,
    }))
    .filter((s) => s.nicks.length > 0)
);
const running = computed(() => {
  const set = new Set<string>();
  for (const s of sections.value) {
    for (const c of store.states[s.platform]?.campaigns || []) {
      if (c.state === 'running') for (const n of c.nicks) set.add(scopeKey(s.platform, n.id));
    }
  }
  return set;
});

/** Điện thoại: nick đang chọn luôn nằm trong tầm nhìn của hàng kéo ngang */
const rail = ref<HTMLElement>();
watch(
  [picked, () => sections.value.length],
  () => {
    const box = rail.value;
    const on = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !on) return;
    const gap = on.getBoundingClientRect().left - box.getBoundingClientRect().left;
    box.scrollTo({ left: box.scrollLeft + gap - (box.clientWidth - on.offsetWidth) / 2, behavior: 'smooth' });
  },
  { flush: 'post', immediate: true }
);

const rowCls = (on: boolean): string[] => [
  'flex shrink-0 cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition lg:w-full',
  on ? 'border-sky-500/50 bg-sky-500/12' : 'border-transparent hover:bg-slate-800/60',
];
</script>

<template>
  <nav
    ref="rail"
    aria-label="Chọn nick"
    class="flex gap-1 overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70 p-1.5 lg:max-h-full lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto"
  >
    <template v-for="s in sections" :key="s.platform">
      <p
        class="hidden px-2.5 pt-2 pb-1 text-[11px] font-bold tracking-wide text-slate-500 uppercase lg:block"
      >
        {{ TITLE[s.platform] }}
      </p>
      <button
        v-if="s.platform !== 'page' && s.nicks.length > 1"
        type="button"
        :aria-pressed="picked === scopeKey(s.platform, MANY)"
        :class="rowCls(picked === scopeKey(s.platform, MANY))"
        @click="picked = scopeKey(s.platform, MANY)"
      >
        <span
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-sky-600 text-white"
          ><Layers class="h-4 w-4"
        /></span>
        <span class="min-w-0">
          <span class="block truncate text-xs font-semibold text-white">Chia nhiều nick</span>
          <span class="block truncate text-[11px] text-slate-400">{{ s.nicks.length }} nick</span>
        </span>
      </button>
      <button
        v-for="n in s.nicks"
        :key="n.id"
        type="button"
        :aria-pressed="picked === scopeKey(s.platform, n.id)"
        :title="n.offline || n.name"
        :class="rowCls(picked === scopeKey(s.platform, n.id))"
        @click="picked = scopeKey(s.platform, n.id)"
      >
        <AiNickAvatar :id="n.id" :platform="s.platform" :name="n.name" />
        <span class="max-w-36 min-w-0">
          <span class="block truncate text-xs font-semibold text-white">{{ n.name }}</span>
          <span class="flex items-center gap-1.5 text-[11px] text-slate-400">
            <span
              class="h-1.5 w-1.5 shrink-0 rounded-full"
              :class="n.offline ? 'bg-amber-400' : 'bg-emerald-400'"
            />
            <span class="truncate">{{
              n.offline
                ? 'Mất kết nối'
                : running.has(scopeKey(s.platform, n.id))
                  ? `Đang gửi, ${n.today}/${s.dayMax}`
                  : `24 giờ: ${n.today}/${s.dayMax}`
            }}</span>
          </span>
        </span>
      </button>
    </template>
  </nav>
</template>
