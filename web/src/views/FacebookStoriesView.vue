<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Loader2 } from 'lucide-vue-next';
import FacebookGate from '@/components/facebook/FacebookGate.vue';
import StoryBatchCard from '@/components/facebook/StoryBatchCard.vue';
import StoryComposer from '@/components/facebook/StoryComposer.vue';
import StoryPreview from '@/components/facebook/StoryPreview.vue';
import { useFacebookStore } from '@/stores/facebook';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useFacebookStoriesStore } from '@/stores/facebookStories';
import { useLayoutStore } from '@/stores/layout';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';
import type { StoryJob } from '@/utils/facebookApi';
import { formatDateTimeVN } from '@/utils/time';

const fb = useFacebookStore();
const personal = useFacebookPersonalStore();
const messenger = useMessengerStore();
const store = useFacebookStoriesStore();
const layoutStore = useLayoutStore();
const toast = useToastStore();
const route = useRoute();
const router = useRouter();

type Tab = 'compose' | 'list';
const tab = ref<Tab>('compose');
const tabs = computed<Array<{ id: Tab; label: string }>>(() => [
  { id: 'compose', label: 'Soạn' },
  { id: 'list', label: store.waitingCount ? `Danh sách (${store.waitingCount} đang chờ)` : 'Danh sách' },
]);

async function openJob(id: string): Promise<void> {
  tab.value = 'list';
  store.openId = id;
  await nextTick();
  document.getElementById(`story-${id}`)?.scrollIntoView({ block: 'start' });
}
// Bấm thông báo thì mở đúng tin
watch(
  () => route.query.job,
  async (id) => {
    if (typeof id !== 'string') return;
    await store.load();
    if (route.query.job !== id) return;
    const job = store.jobs.find((j) => j.id === id);
    if (job) {
      await openJob(id);
    } else if (store.loadState === 'ready') {
      toast.info('Tin này không còn trong danh sách.');
    } else {
      toast.error(store.loadError || 'Chưa tải được danh sách');
    }
    void router.replace({ path: route.path });
  },
  { immediate: true }
);

onMounted(() => {
  store.setViewing(true);
  void personal.load(personal.loadState === 'ready');
});
onBeforeUnmount(() => store.setViewing(false));

function onCreated(jobs: StoryJob[]): void {
  tab.value = 'list';
  const due = store.jobs.find((j) => j.batchId === jobs[0]?.batchId && j.state === 'due');
  if (due) store.openId = due.id;
}

const target = computed(
  () =>
    store.draft.targets[0] ||
    (fb.enabledPages[0] ? `page:${fb.enabledPages[0].id}` : `nick:${personal.accounts[0]?.id || ''}`)
);
const targetName = computed(() => {
  const id = target.value.slice(5);
  return target.value.startsWith('page:')
    ? fb.enabledPages.find((p) => p.id === id)?.name || ''
    : messenger.nickName(id);
});
const when = computed(() => {
  const at = store.draft.scheduleOn && store.draft.scheduleAt;
  return at ? formatDateTimeVN(new Date(at).getTime()) : 'Vừa xong';
});
</script>

<template>
  <div class="h-full w-full overflow-y-auto bg-slate-950 text-sm text-slate-200">
    <FacebookGate need="post" :skip="personal.accounts.length > 0">
      <div class="mx-auto max-w-6xl space-y-3 p-3 lg:p-5">
        <h1 class="text-lg font-bold text-white">Story &amp; Reel</h1>

        <div
          v-if="store.loadState === 'outdated' || store.loadState === 'error'"
          class="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center"
        >
          <p class="font-semibold text-white">
            {{ store.loadState === 'outdated' ? 'Worker trên điện thoại chưa có phần Story và Reel' : 'Chưa tải được' }}
          </p>
          <p class="mt-1 text-xs text-slate-400">
            {{ store.loadState === 'outdated' ? 'Cài gói cập nhật mới rồi bấm Thử lại.' : store.loadError }}
          </p>
          <button
            type="button"
            class="mt-3 rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold hover:bg-slate-800"
            @click="store.load()"
          >
            Thử lại
          </button>
        </div>
        <p v-else-if="store.loadState === 'idle'" class="flex justify-center p-8 text-slate-400">
          <Loader2 class="h-5 w-5 animate-spin" />
        </p>

        <template v-else>
          <div
            v-if="!layoutStore.isDesktop"
            class="grid grid-cols-2 gap-1 rounded-xl bg-slate-900 p-1 text-xs font-semibold"
          >
            <button
              v-for="t in tabs"
              :key="t.id"
              type="button"
              class="rounded-lg py-2 transition"
              :class="tab === t.id ? 'bg-slate-700 text-white shadow' : 'text-slate-400'"
              :aria-pressed="tab === t.id"
              @click="tab = t.id"
            >
              {{ t.label }}
            </button>
          </div>
          <div class="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <div v-if="layoutStore.isDesktop || tab === 'compose'" class="min-w-0 space-y-3">
              <StoryPreview
                v-if="!layoutStore.isDesktop && store.draft.files.length"
                :kind="store.draft.kind"
                :files="store.draft.files"
                :text="store.draft.text"
                :target="target"
                :name="targetName"
                :when="when"
              />
              <StoryComposer @created="onCreated" />
            </div>
            <div v-if="layoutStore.isDesktop || tab === 'list'" class="min-w-0 space-y-3">
              <StoryPreview
                v-if="layoutStore.isDesktop && store.draft.files.length"
                :kind="store.draft.kind"
                :files="store.draft.files"
                :text="store.draft.text"
                :target="target"
                :name="targetName"
                :when="when"
              />
              <p
                v-if="store.batches.length === 0"
                class="rounded-2xl border border-slate-800 p-6 text-center text-xs text-slate-400"
              >
                Chưa có story hay reel nào.
              </p>
              <StoryBatchCard v-for="b in store.batches" :key="b.id" :batch="b" />
            </div>
          </div>
        </template>
      </div>
    </FacebookGate>
  </div>
</template>
