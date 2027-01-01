<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  Bot,
  Download,
  KeyRound,
  Loader2,
  LockKeyhole,
  Monitor,
  Network,
  Plus,
  RefreshCw,
  ScrollText,
  SlidersHorizontal,
  Table2,
  TriangleAlert,
  Users,
} from 'lucide-vue-next';
import BrowserSettingsDialog from '@/components/browser/BrowserSettingsDialog.vue';
import ConnDialog from '@/components/browser/ConnDialog.vue';
import OtherDevices from '@/components/browser/OtherDevices.vue';
import ProfilesPage from '@/components/browser/ProfilesPage.vue';
import ProxyTab from '@/components/browser/ProxyTab.vue';
import RunsPage from '@/components/browser/RunsPage.vue';
import RemotePage from '@/components/browser/remote/RemotePage.vue';
import ScriptsPage from '@/components/browser/ScriptsPage.vue';
import SecretsDialog from '@/components/browser/flow/SecretsDialog.vue';
import TablesPage from '@/components/browser/TablesPage.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import PageWide from '@/components/page/PageWide.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { useLayoutStore } from '@/stores/layout';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { usePcFlowStore } from '@/stores/pcFlow';
import { usePcScriptsStore } from '@/stores/pcScripts';
import { useToastStore } from '@/stores/toast';
import type { MoreItem } from '@/utils/moreMenu';
import { needsHand } from '@/utils/pcProfile';

const store = usePcBrowserStore();
const scripts = usePcScriptsStore();
const flow = usePcFlowStore();
const confirmModal = useConfirmStore();
const fbPersonal = useFacebookPersonalStore();
const layout = useLayoutStore();
const toast = useToastStore();

onMounted(() => {
  store.setViewing(true);
  scripts.setViewing(true);
  void fbPersonal.load(fbPersonal.loadState === 'ready');
});
onBeforeUnmount(() => {
  store.remoteId = '';
  store.setViewing(false);
  scripts.setViewing(false);
});
const online = computed(() => store.status === 'online' && Boolean(store.state));
watch(
  online,
  (on) => {
    if (!on) return;
    void scripts.refresh();
    void flow.load();
  },
  { immediate: true }
);

const tab = ref('profiles');
const tabs = computed(() => {
  const icons = layout.isDesktop;
  return [
    {
      id: 'profiles',
      label: 'Hồ sơ',
      icon: icons ? Users : undefined,
      count: store.profiles.length,
    },
    {
      id: 'scripts',
      label: 'Kịch bản',
      icon: icons ? Bot : undefined,
      count: scripts.workflows.length,
    },
    {
      id: 'tables',
      label: 'Bảng dữ liệu',
      icon: icons ? Table2 : undefined,
      count: flow.tables.length,
    },
    {
      id: 'proxies',
      label: 'Proxy',
      icon: icons ? Network : undefined,
      count: store.proxies.length,
    },
    { id: 'logs', label: 'Nhật ký', icon: icons ? ScrollText : undefined },
  ];
});
const logOf = ref('all');
function showLogs(profileId: string): void {
  logOf.value = profileId;
  logView.value = 'log';
  tab.value = 'logs';
}
const logView = ref('runs');
/** Từ một lượt chạy hỏng, mở đúng bước đó để sửa */
async function editStep(workflowId: string, stepId: string): Promise<void> {
  if (scripts.draft?.id !== workflowId) {
    if (
      scripts.dirty &&
      !(await confirmModal.ask({
        title: 'Bỏ các sửa đổi?',
        message: `Kịch bản "${scripts.draft?.name}" đang sửa dở, chưa lưu.`,
        confirmText: 'Bỏ sửa đổi',
        variant: 'warning',
      }))
    )
      return;
    scripts.openScript(workflowId);
  }
  scripts.focusStep = stepId;
  tab.value = 'scripts';
}

const profiles = ref<InstanceType<typeof ProfilesPage> | null>(null);
const dialog = ref<'' | 'conn' | 'settings' | 'secrets'>('');
const phoneMenu = computed<MoreItem[]>(() => [
  {
    label: 'Lấy hồ sơ từ nick Facebook',
    icon: Download,
    disabled: !online.value || tab.value !== 'profiles',
    run: () => profiles.value?.fromPhone(),
  },
  {
    label: 'Cài đặt chạy',
    icon: SlidersHorizontal,
    disabled: !online.value,
    run: () => (dialog.value = 'settings'),
  },
  {
    label: 'Ô mật khẩu',
    icon: LockKeyhole,
    disabled: !online.value || flow.outdated,
    run: () => (dialog.value = 'secrets'),
  },
  { label: 'Nối với máy tính', icon: KeyRound, run: () => (dialog.value = 'conn') },
]);

const sub = computed(() => {
  if (!online.value) {
    return store.status === 'needs_token' ? 'Cần nhập mã kết nối' : 'Chưa nối với máy tính';
  }
  const hand = store.profiles.filter(needsHand).length;
  return `${store.activeCount + store.manualCount} đang chạy, ${hand} cần xử lý`;
});

const installing = ref(false);
async function install(): Promise<void> {
  installing.value = true;
  try {
    await store.setupCamoufox();
    toast.info('Máy tính đang tải, chờ một hai phút');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    installing.value = false;
  }
}
</script>

<template>
  <PageWide title="Trình duyệt ảo" :sub="layout.isDesktop && online ? '' : sub">
    <template #tabs>
      <SegTabs v-model="tab" :tabs="tabs" label="Mục trình duyệt ảo" fit scroll class="lg:max-xl:[&_svg]:hidden" />
    </template>
    <template #actions>
      <div class="hidden flex-1 lg:block" />
      <button
        type="button"
        class="pbtn max-lg:hidden"
        title="Kết nối với máy tính"
        @click="dialog = 'conn'"
      >
        <span
          class="h-2.5 w-2.5 shrink-0 rounded-full"
          :class="
            online
              ? 'bg-[#4dcd7e]'
              : store.status === 'needs_token'
                ? 'bg-[#ffc857]'
                : 'bg-slate-500'
          "
        />
        <span :class="online ? 'max-xl:sr-only' : ''">{{
          online
            ? 'PC đang nối'
            : store.status === 'needs_token'
              ? 'Nhập mã kết nối'
              : 'PC chưa nối'
        }}</span>
      </button>
      <button
        type="button"
        class="icon-btn max-lg:hidden"
        title="Ô mật khẩu cho kịch bản"
        aria-label="Ô mật khẩu cho kịch bản"
        :disabled="!online || flow.outdated"
        @click="dialog = 'secrets'"
      >
        <LockKeyhole class="h-4.5 w-4.5" />
      </button>
      <button
        type="button"
        class="icon-btn max-lg:hidden"
        title="Cài đặt chạy"
        aria-label="Cài đặt chạy"
        :disabled="!online"
        @click="dialog = 'settings'"
      >
        <SlidersHorizontal class="h-4.5 w-4.5" />
      </button>
      <button
        v-if="online && tab === 'profiles'"
        type="button"
        class="icon-btn lg:hidden"
        aria-label="Thêm hồ sơ"
        @click="profiles?.add()"
      >
        <Plus class="h-5 w-5" />
      </button>
      <span class="lg:hidden"><MoreMenu :items="phoneMenu" /></span>
    </template>

    <!-- Chưa nối được với máy tính -->
    <div v-if="!online" class="min-h-0 flex-1 overflow-y-auto p-4">
      <div v-if="store.status === 'idle'" class="py-16 text-center text-[#93a3b4]">
        <Loader2 class="mx-auto h-6 w-6 animate-spin" />
      </div>
      <div v-else class="pcard mx-auto max-w-xl">
        <div class="flex items-center gap-3">
          <component
            :is="store.status === 'needs_token' ? KeyRound : Monitor"
            class="h-6 w-6 shrink-0 text-(--chat-tick)"
          />
          <h2 class="text-base font-bold text-white">
            {{
              store.status === 'needs_token'
                ? 'Nhập mã kết nối một lần là xong'
                : 'Chưa nối được với máy tính'
            }}
          </h2>
        </div>
        <p v-if="store.status === 'needs_token'" class="mt-3 text-[#b7c4d1]">
          Mở tệp <code class="text-white">xem-ma-ket-noi.bat</code> trên máy tính để lấy mã.
        </p>
        <ol v-else-if="!store.fromAfar" class="mt-3 list-decimal space-y-1.5 pl-5 text-[#b7c4d1]">
          <li>Bật máy tính.</li>
          <li>
            Vào thư mục <code class="text-white">C:\marketingtool\pc-browser</code>, chạy
            <code class="text-white">cai-tu-chay-ngam.bat</code>. Chỉ làm một lần, lần sau mở máy là
            tự chạy.
          </li>
          <li>Đang dùng thiết bị khác thì làm theo phần bên dưới.</li>
        </ol>
        <div class="mt-4 flex flex-wrap gap-2">
          <button type="button" class="pbtn is-main" @click="dialog = 'conn'">
            <KeyRound class="h-4 w-4" />
            Nhập mã kết nối
          </button>
          <button
            type="button"
            class="pbtn"
            :disabled="store.loading"
            @click="store.refresh(false)"
          >
            <RefreshCw class="h-4 w-4" :class="store.loading ? 'animate-spin' : ''" />
            Thử lại
          </button>
        </div>
        <OtherDevices
          class="mt-5 border-t border-white/8 pt-4"
          :title="store.fromAfar ? 'Kiểm tra lần lượt' : undefined"
        />
      </div>
    </div>

    <template v-else-if="store.state">
      <div
        v-if="store.outdated || flow.outdated"
        class="flex shrink-0 items-start gap-2.5 bg-[#3a301c] px-4 py-2.5 text-[13px] text-[#ffc857]"
      >
        <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          Phần trình duyệt ảo trên máy tính còn bản cũ nên
          {{ store.outdated ? 'chưa gắn được kịch bản' : 'các bước mới chưa dùng được' }}. Hãy khởi động lại
          máy tính, hoặc tắt rồi chạy lại <code>bat-trinh-duyet-ao.bat</code>.
        </span>
      </div>
      <div
        v-if="!store.state.camoufoxInstalled"
        class="flex shrink-0 flex-wrap items-center gap-3 bg-[#3a301c] px-4 py-2.5 text-[#ffc857]"
      >
        <span class="min-w-0 flex-1"
          >Máy tính cần tải trình duyệt trước, khoảng 100 MB, chỉ một lần.</span
        >
        <button
          type="button"
          class="pbtn is-main"
          :disabled="installing || store.state.camoufoxInstalling"
          @click="install"
        >
          <Loader2
            v-if="installing || store.state.camoufoxInstalling"
            class="h-4 w-4 animate-spin"
          />
          <Download v-else class="h-4 w-4" />
          {{ store.state.camoufoxInstalling ? 'Đang tải' : 'Tải về' }}
        </button>
      </div>

      <ProfilesPage v-if="tab === 'profiles'" ref="profiles" @logs="showLogs" />
      <ProxyTab v-else-if="tab === 'proxies'" />
      <ScriptsPage v-else-if="tab === 'scripts'" />
      <TablesPage v-else-if="tab === 'tables'" />
      <RunsPage v-else v-model:log-of="logOf" v-model:view="logView" @edit="editStep" />
    </template>
  </PageWide>

  <RemotePage
    v-if="store.remoteId"
    :id="store.remoteId"
    @pick="(id) => (store.remoteId = id)"
    @close="store.remoteId = ''"
  />
  <ConnDialog v-if="dialog === 'conn'" @close="dialog = ''" />
  <SecretsDialog v-if="dialog === 'secrets'" @close="dialog = ''" />
  <BrowserSettingsDialog v-if="dialog === 'settings'" @close="dialog = ''" />
</template>
