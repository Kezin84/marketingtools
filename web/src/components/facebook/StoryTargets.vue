<script setup lang="ts">
import { computed } from 'vue';
import { Check } from 'lucide-vue-next';
import FacebookAvatar from '@/components/facebook/FacebookAvatar.vue';
import MessengerNickAvatar from '@/components/facebook/MessengerNickAvatar.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useMessengerStore } from '@/stores/messenger';
import { facebookPagePicture } from '@/utils/facebookApi';

/** Chọn nhiều Trang và nick. Bấm trước đăng trước. */
const props = defineProps<{
  /** Lý do chưa đăng được bằng Trang, rỗng = dùng được */
  pagesBlocked: string;
  /** Giờ đăng của từng acc đã chọn */
  times: Record<string, string>;
}>();
const picked = defineModel<string[]>({ required: true });

const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();

const groups = computed(() =>
  [
    {
      id: 'page',
      title: 'Trang',
      note: 'Tới giờ SUPER SONAI tự đăng',
      blocked: props.pagesBlocked,
      items: fb.enabledPages.map((p) => ({ key: `page:${p.id}`, id: p.id, name: p.name })),
    },
    {
      id: 'nick',
      title: 'Nick cá nhân',
      note: 'Tới giờ điện thoại nhắc, mình bấm đăng',
      blocked: '',
      items: personal.accounts.map((a) => ({
        key: `nick:${a.id}`,
        id: a.id,
        name: messenger.nickName(a.id),
      })),
    },
  ].filter((g) => g.items.length)
);
type Group = (typeof groups.value)[number];

const allPicked = (g: Group) => g.items.every((x) => picked.value.includes(x.key));
function toggle(key: string): void {
  picked.value = picked.value.includes(key)
    ? picked.value.filter((k) => k !== key)
    : [...picked.value, key];
}
function toggleAll(g: Group): void {
  const keys = g.items.map((x) => x.key);
  picked.value = allPicked(g)
    ? picked.value.filter((k) => !keys.includes(k))
    : [...picked.value, ...keys.filter((k) => !picked.value.includes(k))];
}
</script>

<template>
  <div class="space-y-3">
    <section v-for="g in groups" :key="g.id" :aria-label="g.title">
      <div class="mb-1.5 flex items-end justify-between gap-2">
        <div class="min-w-0">
          <h3 class="text-xs font-bold text-white">
            {{ g.title }}
            <span class="font-medium text-slate-400">
              {{ g.items.filter((x) => picked.includes(x.key)).length }}/{{ g.items.length }}
            </span>
          </h3>
          <p class="text-[11px] text-slate-400">{{ g.note }}</p>
        </div>
        <button
          v-if="!g.blocked && g.items.length > 1"
          type="button"
          class="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-blue-300 hover:bg-slate-800"
          @click="toggleAll(g)"
        >
          {{ allPicked(g) ? 'Bỏ chọn' : 'Chọn tất cả' }}
        </button>
      </div>
      <p v-if="g.blocked" class="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
        {{ g.blocked }}
        <RouterLink to="/facebook/pages" class="font-semibold underline">Mở Trang &amp; kết nối</RouterLink>
      </p>
      <div v-else class="grid max-h-60 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
        <button
          v-for="x in g.items"
          :key="x.key"
          type="button"
          role="checkbox"
          :aria-checked="picked.includes(x.key)"
          :aria-label="x.name"
          class="flex min-w-0 items-center gap-2 rounded-xl border px-2 py-1.5 text-left transition"
          :class="
            picked.includes(x.key)
              ? 'border-blue-500/70 bg-blue-500/15'
              : 'border-slate-700 hover:bg-slate-800/60'
          "
          @click="toggle(x.key)"
        >
          <FacebookAvatar v-if="g.id === 'page'" :src="facebookPagePicture(x.id)" :name="x.name" size="sm" />
          <MessengerNickAvatar v-else :id="x.id" size="sm" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-xs font-semibold text-white">{{ x.name }}</span>
            <span v-if="times[x.key]" class="block truncate text-[11px] text-blue-200">{{ times[x.key] }}</span>
          </span>
          <span
            class="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border"
            :class="picked.includes(x.key) ? 'border-blue-500 bg-blue-600 text-white' : 'border-slate-600'"
          >
            <Check v-if="picked.includes(x.key)" class="h-3.5 w-3.5" />
          </span>
        </button>
      </div>
    </section>
  </div>
</template>
