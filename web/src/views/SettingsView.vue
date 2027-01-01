<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch, type Component } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  BellRing,
  LogOut,
  MessageSquareMore,
  Mic,
  Music,
  Palette,
  Plus,
  Server,
  Smartphone,
  FolderOpen,
} from 'lucide-vue-next';
import NewsBell from '@/components/layout/NewsBell.vue';
import InfoRow from '@/components/nick/InfoRow.vue';
import NickBody from '@/components/nick/NickBody.vue';
import ListPane from '@/components/page/ListPane.vue';
import ListRow from '@/components/page/ListRow.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageHead from '@/components/page/PageHead.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import NotificationFormatPanel from '@/components/settings/NotificationFormatPanel.vue';
import RingtonePicker from '@/components/settings/RingtonePicker.vue';
import SettingsConnection from '@/components/settings/SettingsConnection.vue';
import SettingsDevice from '@/components/settings/SettingsDevice.vue';
import SettingsKho from '@/components/settings/SettingsKho.vue';
import SettingsRules from '@/components/settings/SettingsRules.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useAuthStore } from '@/stores/auth';
import { useConfirmStore } from '@/stores/confirm';
import { useInboxStore } from '@/stores/inbox';
import { useKhoStore } from '@/stores/kho';
import { useLayoutStore } from '@/stores/layout';
import { useRingtonesStore } from '@/stores/ringtones';
import { useToastStore } from '@/stores/toast';
import { foldText } from '@/utils/listChips';
import { useNoPlatformBar } from '@/utils/noPlatformBar';
import { usePwaState } from '@/utils/pwa';
import { korva, korvaReady } from '@/utils/voice/korva';
import { tinyasr, tinyasrReady } from '@/utils/voice/tinyasr';

const SettingsVoice = defineAsyncComponent(() => import('@/components/settings/SettingsVoice.vue'));

const accounts = useAccountsStore();
const auth = useAuthStore();
const confirm = useConfirmStore();
const inbox = useInboxStore();
const kho = useKhoStore();
const layout = useLayoutStore();
const ringtones = useRingtonesStore();
const toast = useToastStore();
const route = useRoute();
const router = useRouter();
const pwa = usePwaState();
useNoPlatformBar();

interface Section {
  id: string;
  title: string;
  sub: string;
  subTone?: 'dim' | 'wait' | 'bad' | 'good';
  note: string;
  icon: Component;
  /** Chữ khác cũng tìm ra mục này */
  find: string;
}
const sections = computed<Section[]>(() => {
  const allowed = pwa.notificationPermission.value === 'granted';
  const n = inbox.notifSettings;
  return [
    {
      id: 'device',
      title: 'Thông báo trên máy này',
      sub: allowed ? 'Đang bật' : 'Chưa bật',
      subTone: allowed ? 'dim' : 'wait',
      note: 'Bật, gửi thử, đưa app ra màn hình chính',
      icon: Smartphone,
      find: 'pwa push fcm vapid điện thoại iphone android cài app',
    },
    {
      id: 'rules',
      title: 'Báo tin nào',
      sub: (n.muteArchive ?? true) ? 'Không báo chat đã lưu trữ' : 'Báo cả chat đã lưu trữ',
      note: 'Bấm là lưu ngay, dùng cho mọi máy',
      icon: BellRing,
      find: 'thông báo nhóm nhắc tên tag trả lời từ khoá bot archive lọc',
    },
    {
      id: 'look',
      title: 'Kiểu hiện thông báo',
      sub:
        {
          full: 'Hiện đầy đủ',
          hide_content: 'Giấu nội dung',
          private: 'Riêng tư',
          custom: 'Theo mẫu',
        }[n.displayFormat?.inApp?.preset || 'full'] || '',
      note: 'Thông báo hiện những gì, phân biệt từng nick',
      icon: MessageSquareMore,
      find: 'định dạng mẫu ẩn nội dung riêng tư khoá máy ký hiệu emoji popup',
    },
    {
      id: 'sound',
      title: 'Chuông',
      sub: n.soundEnabled ? `Đang dùng: ${ringtones.selected.name}` : 'Đang tắt',
      note: 'Bấm vào chuông để nghe và chọn',
      icon: Music,
      find: 'âm thanh nhạc chuông tiếng tải lên',
    },
    {
      id: 'quick',
      title: 'Kho nội dung',
      sub: inbox.library.length ? `${inbox.library.length} mục soạn sẵn` : 'Chưa có mục nào',
      note: 'Phần chung và riêng của từng nick, mọi nền tảng',
      icon: FolderOpen,
      find: 'tin trả lời nhanh mẫu gõ tắt quick reply ảnh video tệp kho lưu trữ',
    },
    {
      id: 'voice',
      title: 'Giọng nói, Chuyển chữ & Dịch',
      sub:
        korvaReady.value && tinyasrReady.value
          ? `${korva.voices.length} giọng AI & bộ nghe ${tinyasr.packs.length} gói ngôn ngữ`
          : tinyasrReady.value
            ? `Đã cài ${tinyasr.packs.length} gói nghe & dịch 2 chiều`
            : korvaReady.value
              ? `${korva.voices.length} giọng AI & dịch khách nước ngoài`
              : 'Đọc chữ, chuyển tin thoại 75 ngôn ngữ & dịch 2 chiều',
      note: 'KorvaTTS, TinyASR (75 ngôn ngữ) và chế độ dịch khách nước ngoài',
      icon: Mic,
      find: 'ghi âm tin thoại korva tts tinyasr tinylid asr stt chuyển chữ gỡ băng phụ đề dịch ngoại ngữ nước ngoài translate đọc chữ micro voice',
    },
    {
      id: 'connect',
      title: 'Kết nối điện thoại, máy tính',
      sub: accounts.firestoreQuotaExceeded
        ? 'Firebase hết lượt hôm nay'
        : accounts.isWorkerOnline
          ? `Đang chạy, ${accounts.onlineAccounts.length}/${accounts.accounts.length} nick Telegram`
          : 'Chưa kết nối',
      subTone: accounts.isWorkerOnline && !accounts.firestoreQuotaExceeded ? 'dim' : 'wait',
      note: 'Địa chỉ và đường đi của tin nhắn, ảnh',
      icon: Server,
      find: 'worker server địa chỉ tailscale cloudflare url đi thẳng',
    },
    {
      id: 'layout',
      title: 'Giao diện',
      sub: 'Các cột trên máy tính',
      note: 'Chỉ đổi trên máy này',
      icon: Palette,
      find: 'bố cục cột menu thu gọn kích thước',
    },
    {
      id: 'account',
      title: 'Tài khoản đăng nhập',
      sub: auth.user?.email || '',
      note: 'Tài khoản mở SUPER SONAI trên máy này',
      icon: LogOut,
      find: 'đăng xuất logout email',
    },
  ];
});

const search = ref('');
const shown = computed(() => {
  const words = foldText(search.value).split(/\s+/).filter(Boolean);
  return sections.value.filter((s) => {
    const text = foldText(`${s.title} ${s.sub} ${s.find}`);
    return words.every((w) => text.includes(w));
  });
});

// Mục đang mở nằm trên địa chỉ (?muc=sound), để gửi link hoặc bấm quay lại vẫn đúng chỗ
const picked = ref('device');
const open = ref(false);
watch(
  () => String(route.query.muc || ''),
  (id) => {
    if (sections.value.some((s) => s.id === id)) {
      picked.value = id;
      open.value = true;
    } else open.value = false;
  },
  { immediate: true }
);
const current = computed(
  () => sections.value.find((s) => s.id === picked.value) || sections.value[0]
);
const go = (id: string) => router.replace({ query: id ? { muc: id } : {} });

function resetLayout(): void {
  layout.resetAll();
  toast.success('Các cột đã về như ban đầu');
}
async function signOut(): Promise<void> {
  const ok = await confirm.ask({
    title: 'Đăng xuất khỏi SUPER SONAI?',
    message: 'Chỉ đăng xuất trên máy này. Các nick vẫn chạy bình thường trên điện thoại.',
    confirmText: 'Đăng xuất',
    variant: 'warning',
  });
  if (!ok) return;
  await auth.logout();
  await router.push('/login');
}
</script>

<template>
  <PageColumns :open="open">
    <template #list>
      <ListPane
        v-model:search="search"
        title="Cài đặt"
        sub="Dùng chung mọi nền tảng"
        placeholder="Tìm mục cài đặt"
      >
        <template #actions><NewsBell class="max-lg:hidden" /></template>
        <ListRow
          v-for="s in shown"
          :key="s.id"
          :title="s.title"
          :sub="s.sub"
          :sub-tone="s.subTone"
          :icon="s.icon"
          tone="mute"
          :on="layout.isDesktop && picked === s.id"
          @click="go(s.id)"
        />
        <p v-if="!shown.length" class="px-4 py-8 text-center text-sm text-[#93a3b4]">
          Không có mục nào khớp.
        </p>
      </ListPane>
    </template>

    <PageHead back :title="current.title" :sub="current.note" @back="go('')">
      <template #lead>
        <span
          class="flex h-10 w-10 items-center justify-center rounded-full bg-(--chat-main) text-white"
        >
          <component :is="current.icon" class="h-5 w-5" />
        </span>
      </template>
      <button v-if="picked === 'quick'" type="button" class="pbtn is-main" @click="kho.add()">
        <Plus class="h-4 w-4" /> Thêm vào kho
      </button>
    </PageHead>

    <NickBody :key="picked">
      <SettingsDevice v-if="picked === 'device'" />
      <SettingsRules v-else-if="picked === 'rules'" />
      <NotificationFormatPanel v-else-if="picked === 'look'" />
      <RingtonePicker v-else-if="picked === 'sound'" />
      <SettingsKho v-else-if="picked === 'quick'" />
      <SettingsVoice v-else-if="picked === 'voice'" />
      <SettingsConnection v-else-if="picked === 'connect'" />

      <section v-else-if="picked === 'layout'" class="pcard">
        <InfoRow title="Menu bên trái chỉ hiện biểu tượng">
          <SwitchToggle v-model="layout.navCollapsed" label="Menu bên trái chỉ hiện biểu tượng" />
        </InfoRow>
        <InfoRow title="Hiện cột nick" sub="Cột ảnh các nick ở trang Tin nhắn và các trang khác">
          <SwitchToggle
            :model-value="!layout.accountRailHidden"
            label="Hiện cột nick"
            @update:model-value="layout.accountRailHidden = !$event"
          />
        </InfoRow>
        <InfoRow
          v-if="!layout.accountRailHidden"
          title="Cột nick chỉ hiện ảnh"
          sub="Cho đỡ tốn chỗ"
        >
          <SwitchToggle v-model="layout.accountRailCompact" label="Cột nick chỉ hiện ảnh" />
        </InfoRow>
        <InfoRow
          title="Độ rộng các cột"
          sub="Kéo mép giữa hai cột để đổi, bấm đúp vào mép thì về như cũ"
        >
          <button type="button" class="pbtn" @click="resetLayout">Về như ban đầu</button>
        </InfoRow>
      </section>

      <section v-else class="pcard">
        <InfoRow
          :title="auth.user?.email || 'Đang đăng nhập'"
          sub="Đăng xuất ở đây không ảnh hưởng các nick đang chạy"
        >
          <button type="button" class="pbtn is-bad" @click="signOut">
            <LogOut class="h-4 w-4" /> Đăng xuất
          </button>
        </InfoRow>
      </section>
    </NickBody>
  </PageColumns>
</template>
