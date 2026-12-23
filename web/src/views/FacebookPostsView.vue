<script setup lang="ts">
import { computed, ref } from 'vue';
import { ExternalLink, X } from 'lucide-vue-next';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import FacebookPostComposer from '@/components/facebook/FacebookPostComposer.vue';
import FacebookPostList from '@/components/facebook/FacebookPostList.vue';
import { useFacebookStore } from '@/stores/facebook';
import type { PostKind } from '@/stores/facebookPosts';
import { useLayoutStore } from '@/stores/layout';

const NOTICE_KEY = 'telehub_facebook_live_notice_closed';

const fb = useFacebookStore();
const layoutStore = useLayoutStore();
type Tab = 'compose' | PostKind;
const tab = ref<Tab>('compose');
const noticeClosed = ref(localStorage.getItem(NOTICE_KEY) === '1');

const tabs = computed<Array<{ id: Tab; label: string }>>(() => [
  ...(layoutStore.isDesktop ? [] : [{ id: 'compose' as const, label: 'Soạn bài' }]),
  { id: 'published', label: 'Đã đăng' },
  { id: 'scheduled', label: 'Đã hẹn giờ' },
]);
/** Máy tính luôn thấy ô soạn, nên cột bên phải mặc định là bài đã đăng */
const shown = computed<Tab>(() =>
  layoutStore.isDesktop && tab.value === 'compose' ? 'published' : tab.value
);

function closeNotice(): void {
  noticeClosed.value = true;
  localStorage.setItem(NOTICE_KEY, '1');
}
</script>

<template>
  <FacebookGate need="post">
    <div class="h-full overflow-y-auto bg-slate-950 p-3 text-sm text-slate-200 lg:p-5">
      <div class="mx-auto max-w-6xl space-y-3">
        <h1 class="text-lg font-bold text-white">Đăng bài</h1>
        <div
          v-if="!noticeClosed"
          class="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100"
        >
          <div class="min-w-0 flex-1">
            <p class="font-semibold">Khách có thể chưa thấy bài đăng từ đây</p>
            <p class="mt-0.5">
              Khi app Facebook còn ở chế độ Phát triển, chỉ người có vai trò trong app thấy bài. Bật
              app sang Trực tiếp (Live) thì ai cũng thấy.
            </p>
            <a
              :href="`https://developers.facebook.com/apps/${encodeURIComponent(fb.status?.appId || '')}/`"
              target="_blank"
              rel="noopener noreferrer"
              class="mt-1.5 inline-flex items-center gap-1.5 font-semibold underline"
            >
              Mở app trên Facebook<ExternalLink class="h-3.5 w-3.5" />
            </a>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-amber-500/20"
            aria-label="Đóng lưu ý"
            title="Đã bật Live, không nhắc nữa"
            @click="closeNotice"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <FacebookPostComposer
            v-if="layoutStore.isDesktop"
            class="lg:sticky lg:top-0"
          />
          <div class="min-w-0 space-y-3">
            <div
              class="grid gap-1 rounded-xl bg-slate-900 p-1 text-xs font-semibold"
              :class="layoutStore.isDesktop ? 'grid-cols-2' : 'grid-cols-3'"
            >
              <button
                v-for="t in tabs"
                :key="t.id"
                type="button"
                class="rounded-lg py-2 transition"
                :class="
                  shown === t.id
                    ? 'bg-slate-700 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                "
                :aria-pressed="shown === t.id"
                @click="tab = t.id"
              >
                {{ t.label }}
              </button>
            </div>
            <FacebookPostComposer v-if="shown === 'compose'" />
            <FacebookPostList v-else :kind="shown" />
          </div>
        </div>
      </div>
    </div>
  </FacebookGate>
</template>
