<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ClipboardPaste, Plus, ScanSearch, SlidersHorizontal, UserPlus } from 'lucide-vue-next';
import NewsBell from '@/components/layout/NewsBell.vue';
import InviteList from '@/components/people/InviteList.vue';
import InviteNicks from '@/components/people/InviteNicks.vue';
import InviteRulesForm from '@/components/people/InviteRulesForm.vue';
import NewScanDialog from '@/components/people/NewScanDialog.vue';
import PasteDialog from '@/components/people/PasteDialog.vue';
import ScanDetail from '@/components/people/ScanDetail.vue';
import ScanList from '@/components/people/ScanList.vue';
import PageDialog from '@/components/page/PageDialog.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageWide from '@/components/page/PageWide.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useGroupShareStore } from '@/stores/groupShare';
import { useLayoutStore } from '@/stores/layout';
import { usePeopleStore } from '@/stores/people';

/** Tìm người, kết bạn: quét người từ bài viết hoặc nhóm, rồi mời kết bạn cách quãng. */
const route = useRoute();
const router = useRouter();
const store = usePeopleStore();
const personal = useFacebookPersonalStore();
const share = useGroupShareStore();
const layout = useLayoutStore();

const tab = computed({
  get: () => (route.query.tab === 'invite' ? 'invite' : 'scan'),
  set: (v: string) => void router.replace({ query: v === 'invite' ? { tab: v } : {} }),
});
const tabs = computed(() => [
  { id: 'scan', label: 'Quét người', icon: ScanSearch },
  { id: 'invite', label: 'Kết bạn', icon: UserPlus, count: store.waitingTotal },
]);
const sub = computed(() =>
  store.waitingTotal ? `${store.waitingTotal} người đang chờ mời` : 'Chưa có ai chờ mời'
);
const gate = computed(() => {
  if (store.loadState === 'outdated') {
    return {
      title: 'Điện thoại chưa có phần Tìm người',
      text: 'Cài bản mới trên điện thoại rồi bấm Thử lại.',
    };
  }
  if (store.loadState === 'error') return { title: 'Chưa tải được', text: store.loadError };
  return null;
});
const loading = computed(
  () => store.loadState === 'idle' || ['idle', 'loading'].includes(personal.loadState)
);

// ---- Kết bạn ----
const NICK_KEY = 'telehub_people_nick';
const saved = ref(localStorage.getItem(NICK_KEY) || '');
const nick = computed(
  () =>
    personal.accounts.find((a) => a.id === saved.value)?.id ||
    store.queues.find((q) => q.items.length && personal.accounts.some((a) => a.id === q.nick))
      ?.nick ||
    personal.accounts[0]?.id ||
    ''
);
function pickNick(id: string): void {
  saved.value = id;
  localStorage.setItem(NICK_KEY, id);
  sheet.value = '';
}
const sheet = ref<'' | 'scan' | 'paste' | 'nicks' | 'rules'>('');

// Điện thoại: mở một lần quét thì kết quả che cả trang, máy tính thì luôn có sẵn một lần quét ở giữa
const inScan = computed(() => tab.value === 'scan' && Boolean(store.opened));
watch(
  () => inScan.value && !layout.isDesktop && !gate.value,
  (on) => (layout.paneOpen = on),
  { immediate: true }
);
watch(
  () => [store.loadState, layout.isDesktop, store.scans[0]?.id, store.opened] as const,
  () => {
    if (layout.isDesktop && !store.opened && store.scans[0]) store.open(store.scans[0].id);
  },
  { immediate: true }
);
const closeScan = (): void => store.open('');

onMounted(() => {
  share.start();
  store.setViewing(true);
});
onBeforeUnmount(() => {
  share.stop();
  store.setViewing(false);
  layout.paneOpen = false;
});
</script>

<template>
  <PageGate v-if="loading && !gate" loading />
  <PageGate v-else-if="gate" :title="gate.title" :text="gate.text">
    <button type="button" class="pbtn is-main" @click="store.retry()">Thử lại</button>
  </PageGate>
  <PageGate
    v-else-if="!personal.accounts.length"
    title="Chưa có nick Facebook cá nhân"
    text="Tìm người và kết bạn cần dùng nick cá nhân. Thêm nick trước rồi quay lại đây."
  >
    <RouterLink to="/facebook/personal" class="pbtn is-main">Thêm nick cá nhân</RouterLink>
  </PageGate>
  <PageWide v-else title="Tìm người, kết bạn" :sub="sub">
    <template #tabs>
      <SegTabs v-model="tab" fit :tabs="tabs" label="Phần của Tìm người" />
    </template>
    <template #actions>
      <template v-if="tab === 'invite'">
        <button type="button" class="pbtn max-lg:hidden" @click="sheet = 'paste'">
          <ClipboardPaste class="h-4 w-4" /> Dán danh sách
        </button>
        <button type="button" class="pbtn max-xl:hidden" @click="tab = 'scan'">
          <ScanSearch class="h-4 w-4" /> Lấy từ lần quét
        </button>
        <button
          type="button"
          class="icon-btn lg:hidden"
          aria-label="Dán danh sách"
          @click="sheet = 'paste'"
        >
          <Plus class="h-5 w-5" />
        </button>
        <button
          type="button"
          class="icon-btn xl:hidden"
          title="Cách mời"
          aria-label="Cách mời"
          @click="sheet = 'rules'"
        >
          <SlidersHorizontal class="h-5 w-5" />
        </button>
      </template>
      <NewsBell class="max-lg:hidden" />
    </template>

    <div v-if="tab === 'scan'" class="flex min-h-0 flex-1">
      <div
        class="flex min-h-0 w-full shrink-0 flex-col border-r border-black/30 bg-[#17212b] lg:w-[270px] xl:w-[290px]"
      >
        <ScanList @fresh="sheet = 'scan'" />
      </div>
      <div
        v-if="store.opened"
        class="flex min-h-0 min-w-0 flex-1 max-lg:absolute max-lg:inset-0 max-lg:z-20 max-lg:bg-[#0e1621]"
      >
        <ScanDetail @back="closeScan" />
      </div>
      <div v-else class="m-auto max-w-sm p-6 text-center max-lg:hidden">
        <ScanSearch class="mx-auto h-10 w-10 text-[#42525f]" />
        <p class="mt-3 font-semibold text-white">Quét người từ bài viết hoặc nhóm</p>
        <p class="mt-1 text-[#93a3b4]">
          Lấy những người bình luận, thả cảm xúc, chia sẻ dưới một bài, hoặc thành viên của một
          nhóm. Xem danh sách rồi tick chọn người muốn kết bạn.
        </p>
      </div>
    </div>

    <div v-else class="flex min-h-0 flex-1">
      <div
        class="min-h-0 w-[270px] shrink-0 overflow-y-auto border-r border-black/30 bg-[#17212b] p-2 max-lg:hidden xl:w-[290px]"
      >
        <InviteNicks :nick="nick" @pick="pickNick" />
      </div>
      <InviteList :nick="nick" @nicks="sheet = 'nicks'" @paste="sheet = 'paste'" />
      <aside
        aria-label="Cách mời"
        class="min-h-0 w-[310px] shrink-0 overflow-y-auto border-l border-black/30 bg-[#17212b] p-4 max-xl:hidden"
      >
        <h3 class="mb-3 text-[15px] font-bold text-white">
          Cách mời của {{ store.nickName(nick) }}
        </h3>
        <InviteRulesForm :key="nick" :nick="nick" />
      </aside>
    </div>

    <NewScanDialog v-if="sheet === 'scan'" @close="sheet = ''" />
    <PasteDialog v-if="sheet === 'paste'" @close="sheet = ''" />
    <PageDialog v-if="sheet === 'nicks'" title="Chọn nick" @close="sheet = ''">
      <InviteNicks :nick="nick" @pick="pickNick" />
    </PageDialog>
    <PageDialog
      v-if="sheet === 'rules'"
      :title="`Cách mời của ${store.nickName(nick)}`"
      @close="sheet = ''"
    >
      <InviteRulesForm :key="nick" :nick="nick" />
    </PageDialog>
  </PageWide>
</template>
