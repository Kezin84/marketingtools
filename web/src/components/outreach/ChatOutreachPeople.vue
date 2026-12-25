<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Loader2, RefreshCw, Search } from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import { outreachApi, type OutreachPerson, type OutreachPlatform } from '@/utils/outreachApi';
import { formatRelativeTime } from '@/utils/time';

/** Chọn người từ danh bạ Zalo, từ người đã nhắn WhatsApp hoặc từ khách vừa nhắn cho Trang. */
const props = defineProps<{ platform: OutreachPlatform; account: string }>();
const picked = defineModel<OutreachPerson[]>({ required: true });

const MAX_SHOWN = 200;
const people = ref<OutreachPerson[]>([]);
const loading = ref(false);
const error = ref('');
const search = ref('');
const hideGreeted = ref(true);
const onlyUnanswered = ref(false);
let version = 0;

async function load(): Promise<void> {
  const at = ++version;
  loading.value = true;
  error.value = '';
  try {
    const list = await outreachApi.people(props.platform, props.account);
    if (at !== version) return;
    people.value = list;
    const now = new Map(list.map((p) => [p.to, p]));
    picked.value = picked.value.flatMap((p) => now.get(p.to) || []);
  } catch (err) {
    if (at === version) error.value = (err as Error).message;
  } finally {
    if (at === version) loading.value = false;
  }
}
watch(
  [() => props.platform, () => props.account],
  () => {
    people.value = [];
    void load();
  },
  { immediate: true }
);

const chosen = computed(() => new Set(picked.value.map((p) => p.to)));
const matched = computed(() => {
  const q = search.value.trim().toLowerCase();
  return people.value.filter(
    (p) =>
      (!q || p.name.toLowerCase().includes(q)) &&
      (!hideGreeted.value || !p.greetedAt) &&
      (!onlyUnanswered.value || p.unanswered)
  );
});
const allOn = computed(
  () => matched.value.length > 0 && matched.value.every((p) => chosen.value.has(p.to))
);
function toggle(p: OutreachPerson): void {
  picked.value = chosen.value.has(p.to)
    ? picked.value.filter((x) => x.to !== p.to)
    : [...picked.value, p];
}
function toggleAll(): void {
  const shown = new Set(matched.value.map((p) => p.to));
  const rest = picked.value.filter((p) => !shown.has(p.to));
  picked.value = allOn.value ? rest : [...rest, ...matched.value];
}
</script>

<template>
  <div class="space-y-2">
    <div class="flex items-center gap-2">
      <label
        class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 focus-within:border-blue-500"
      >
        <Search class="h-4 w-4 shrink-0 text-slate-500" />
        <input
          v-model="search"
          type="search"
          placeholder="Tìm theo tên"
          aria-label="Tìm theo tên"
          class="w-full min-w-0 bg-transparent py-2 text-base text-slate-100 outline-none placeholder:text-slate-500 lg:text-sm"
        />
      </label>
      <button
        type="button"
        :disabled="loading"
        class="shrink-0 cursor-pointer rounded-xl border border-slate-700 p-2.5 text-slate-300 hover:bg-slate-800 disabled:opacity-60"
        title="Tải lại danh sách"
        aria-label="Tải lại danh sách"
        @click="load"
      >
        <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': loading }" />
      </button>
    </div>
    <div class="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-300">
      <label class="flex cursor-pointer items-center gap-2">
        <input v-model="hideGreeted" type="checkbox" class="accent-sky-500" /> Ẩn người đã chào
      </label>
      <label v-if="platform === 'page'" class="flex cursor-pointer items-center gap-2">
        <input v-model="onlyUnanswered" type="checkbox" class="accent-sky-500" /> Chỉ khách chưa được
        trả lời
      </label>
    </div>
    <p v-if="error" role="alert" class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200">
      {{ error }}
    </p>
    <p v-if="loading && !people.length" class="py-6 text-center text-slate-400">
      <Loader2 class="mx-auto h-5 w-5 animate-spin text-sky-400" />
    </p>
    <p v-else-if="!matched.length && !error" class="py-6 text-center text-xs text-slate-400">
      {{
        people.length
          ? 'Không có ai khớp bộ lọc.'
          : platform === 'page'
            ? 'Chưa có khách nào nhắn cho Trang trong 24 giờ qua.'
            : platform === 'whatsapp'
              ? 'Nick này chưa có cuộc trò chuyện riêng nào.'
              : 'Nick này chưa có bạn bè nào.'
      }}
    </p>
    <template v-else-if="matched.length">
      <label
        class="flex cursor-pointer items-center gap-3 border-b border-slate-800 px-1 pb-2 text-xs font-semibold text-slate-200"
      >
        <input type="checkbox" class="accent-sky-500" :checked="allOn" @change="toggleAll" />
        Chọn tất cả {{ matched.length }} người
      </label>
      <ul class="max-h-72 overflow-y-auto">
        <li v-for="p in matched.slice(0, MAX_SHOWN)" :key="p.to">
          <label
            class="flex cursor-pointer items-center gap-3 rounded-lg px-1 py-1.5 hover:bg-slate-800/60"
          >
            <input
              type="checkbox"
              class="accent-sky-500"
              :checked="chosen.has(p.to)"
              @change="toggle(p)"
            />
            <AccountPicture :src="p.avatar" :name="p.name" size="sm" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm text-slate-100">{{ p.name || 'Khách' }}</span>
              <span v-if="p.greetedAt" class="block text-[11px] text-slate-400"
                >Đã chào {{ formatRelativeTime(p.greetedAt).toLowerCase() }}</span
              >
              <span v-else-if="p.unanswered" class="block text-[11px] text-amber-300"
                >Chưa được trả lời</span
              >
            </span>
          </label>
        </li>
      </ul>
      <p v-if="matched.length > MAX_SHOWN" class="text-center text-xs text-slate-400">
        Còn {{ matched.length - MAX_SHOWN }} người nữa, gõ tên để tìm.
      </p>
    </template>
  </div>
</template>
