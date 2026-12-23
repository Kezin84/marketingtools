<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, ChevronDown, Flag, Layers } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useLayoutStore } from '@/stores/layout';
import { facebookPagePicture } from '@/utils/facebookApi';
import type { RailNick } from '@/utils/facebookRail';

/** Ô chọn Trang hoặc nick, dùng trên điện thoại và khi cột bên trái đang ẩn. */
const props = defineProps<{
  /** all, page:ID hoặc nick:ID */
  scope: string;
  total: number;
  counts: Record<string, number>;
  nicks: Array<Pick<RailNick, 'id' | 'name' | 'count'>>;
  /** Tên của mục đầu tiên, bỏ trống = Tất cả Trang */
  allName?: string;
  /** Nhãn trạng thái thay cho số đếm, theo mã page:ID hoặc nick:ID */
  status?: Record<string, { label: string; active: boolean }>;
}>();
const emit = defineEmits<{ select: [scope: string] }>();

const fb = useFacebookStore();
const layoutStore = useLayoutStore();
const open = ref(false);

interface Option {
  scope: string;
  id: string;
  kind: 'all' | 'page' | 'nick';
  name: string;
  count: number;
}
const groups = computed<Array<{ title: string; options: Option[] }>>(() =>
  [
    {
      title: '',
      options: [
        {
          scope: 'all',
          id: '',
          kind: 'all' as const,
          name: props.allName || `Tất cả Trang (${fb.enabledPages.length})`,
          count: props.total,
        },
      ],
    },
    {
      title: 'Nick cá nhân',
      options: props.nicks.map((n) => ({
        scope: `nick:${n.id}`,
        id: n.id,
        kind: 'nick' as const,
        name: n.name,
        count: n.count,
      })),
    },
    {
      title: 'Trang',
      options: fb.enabledPages.map((p) => ({
        scope: `page:${p.id}`,
        id: p.id,
        kind: 'page' as const,
        name: p.name,
        count: props.counts[p.id] || 0,
      })),
    },
  ].filter((g) => g.options.length > 0)
);
const current = computed(
  () =>
    groups.value.flatMap((g) => g.options).find((o) => o.scope === props.scope) ||
    groups.value[0].options[0]
);

function pick(scope: string): void {
  open.value = false;
  emit('select', scope);
}
</script>

<template>
  <div
    class="relative flex gap-2"
    :class="layoutStore.accountRailHidden ? '' : 'lg:hidden'"
    @keydown.esc.stop="open = false"
  >
    <button
      v-if="layoutStore.accountRailHidden"
      type="button"
      class="hidden w-10 shrink-0 items-center justify-center rounded-xl border border-slate-700 text-slate-300 transition hover:bg-slate-800 hover:text-white lg:flex"
      title="Mở lại cột Trang và nick"
      aria-label="Mở lại cột Trang và nick"
      @click="layoutStore.accountRailHidden = false"
    >
      <Flag class="h-4 w-4" />
    </button>
    <button
      type="button"
      class="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-left transition hover:border-slate-600"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-label="`Đang xem ${current.name}. Bấm để chọn Trang hoặc nick`"
      @click="open = !open"
    >
      <span
        v-if="current.kind === 'all'"
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-white"
        ><Layers class="h-4 w-4"
      /></span>
      <FacebookAvatar
        v-else-if="current.kind === 'page'"
        :src="facebookPagePicture(current.id)"
        :name="current.name"
        size="sm"
      />
      <MessengerNickAvatar v-else :id="current.id" size="sm" />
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
        aria-label="Chọn Trang hoặc nick"
        class="absolute inset-x-0 top-full z-40 mt-1.5 max-h-[60dvh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-1.5 shadow-2xl"
      >
        <template v-for="g in groups" :key="g.title">
          <p v-if="g.title" class="px-2.5 pt-2.5 pb-1 text-[11px] font-semibold text-slate-400">
            {{ g.title }}
          </p>
          <button
            v-for="o in g.options"
            :key="o.scope"
            type="button"
            role="option"
            :aria-selected="o.scope === scope"
            class="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition"
            :class="o.scope === scope ? 'bg-sky-500/15' : 'hover:bg-slate-800'"
            @click="pick(o.scope)"
          >
            <span
              v-if="o.kind === 'all'"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-white"
              ><Layers class="h-4 w-4"
            /></span>
            <FacebookAvatar
              v-else-if="o.kind === 'page'"
              :src="facebookPagePicture(o.id)"
              :name="o.name"
              size="sm"
            />
            <MessengerNickAvatar v-else :id="o.id" size="sm" />
            <span class="min-w-0 flex-1 truncate text-[13px] font-medium text-slate-100">{{
              o.name
            }}</span>
            <span
              v-if="status?.[o.scope]"
              class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
              :class="
                status[o.scope].active
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-slate-800 text-slate-400'
              "
              >{{ status[o.scope].label }}</span
            >
            <span
              v-if="o.count"
              class="shrink-0 rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
              >{{ o.count > 99 ? '99+' : o.count }}</span
            >
            <Check v-if="o.scope === scope" class="h-4 w-4 shrink-0 text-sky-400" />
          </button>
        </template>
      </div>
    </template>
  </div>
</template>
