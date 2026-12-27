<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { BellRing, Download, Loader2, Send } from 'lucide-vue-next';
import HowTo from '@/components/nick/HowTo.vue';
import InfoRow from '@/components/nick/InfoRow.vue';
import { useInboxStore } from '@/stores/inbox';
import { useToastStore } from '@/stores/toast';
import { usePwaState } from '@/utils/pwa';

/** Thông báo trên máy đang cầm: bật, gửi thử, cài app ra màn hình chính. */
const inbox = useInboxStore();
const toast = useToastStore();
const pwa = usePwaState();
onMounted(() => pwa.refreshNotificationPermission());

const busy = ref('');
async function run(name: string, fn: () => Promise<string>): Promise<void> {
  if (busy.value) return;
  busy.value = name;
  try {
    const done = await fn();
    if (done) toast.success(done);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    busy.value = '';
  }
}

const ready = computed(
  () => pwa.notificationPermission.value === 'granted' && inbox.fcmTokenRegistered
);
const state = computed<{ text: string; tone: 'good' | 'wait' | 'bad' }>(() => {
  switch (pwa.notificationPermission.value) {
    case 'granted':
      return ready.value
        ? { text: 'Đang bật, nhận được cả khi khoá màn hình', tone: 'good' }
        : { text: 'Chỉ báo khi đang mở app. Bấm Bật để nhận cả khi khoá màn hình', tone: 'wait' };
    case 'denied':
      return {
        text: 'Máy đang chặn thông báo. Mở cài đặt của trình duyệt, cho phép trang này gửi thông báo',
        tone: 'bad',
      };
    case 'unsupported':
      return { text: 'Trình duyệt này không gửi được thông báo', tone: 'bad' };
    default:
      return { text: 'Chưa bật', tone: 'wait' };
  }
});
const enable = () => run('enable', () => inbox.enableBrowserAndFcmPush(key.value));
const sendTest = () => run('test', () => inbox.sendTestNotification());
const install = () =>
  run('install', async () =>
    (await pwa.promptPwaInstall()) === 'accepted' ? 'Đã đưa SUPER SONAI ra màn hình chính' : ''
  );

// Khoá đẩy thông báo của Firebase, chỉ cần dán một lần cho mọi máy
const saved = ref(inbox.getEffectiveVapidKey().trim());
const key = ref(saved.value);
watch(
  () => inbox.notifSettings.fcmVapidKey,
  (v) => {
    const next = (v || '').trim();
    if (key.value.trim() === saved.value || !key.value.trim()) key.value = next;
    saved.value = next;
  }
);
const keyChanged = computed(() => key.value.trim() !== saved.value);
const saveKey = () =>
  run('key', async () => {
    const next = key.value.trim();
    await inbox.saveVapidKey(next);
    saved.value = next;
    key.value = next;
    return 'Đã lưu khoá';
  });
</script>

<template>
  <section class="pcard">
    <InfoRow title="Thông báo trên máy này" :sub="state.text" :tone="state.tone">
      <button
        type="button"
        class="pbtn"
        :class="ready ? '' : 'is-main'"
        :disabled="busy !== ''"
        @click="enable"
      >
        <Loader2 v-if="busy === 'enable'" class="h-4 w-4 animate-spin" />
        <BellRing v-else class="h-4 w-4" /> {{ ready ? 'Bật lại' : 'Bật' }}
      </button>
      <template v-if="inbox.fcmLastError && !inbox.fcmTokenRegistered" #more>
        <p
          role="alert"
          class="mt-2.5 rounded-xl bg-[#a03434]/30 px-3 py-2.5 break-words text-[#ffb4a8]"
        >
          Chưa bật được phần báo khi khoá màn hình: {{ inbox.fcmLastError }}
        </p>
      </template>
    </InfoRow>
    <InfoRow title="Gửi thử một thông báo" sub="Xem máy này có nhận được không">
      <button type="button" class="pbtn" :disabled="busy !== ''" @click="sendTest">
        <Loader2 v-if="busy === 'test'" class="h-4 w-4 animate-spin" />
        <Send v-else class="h-4 w-4" /> Gửi thử
      </button>
    </InfoRow>
    <InfoRow
      title="Đưa SUPER SONAI ra màn hình chính"
      :sub="
        pwa.isStandalone.value
          ? 'Máy này đang mở bằng app rồi'
          : pwa.canInstall.value
            ? 'Mở như một app riêng, có số tin chưa đọc trên biểu tượng'
            : pwa.isIos.value
              ? 'Làm theo các bước bên dưới'
              : 'Mở menu của trình duyệt, chọn Cài đặt ứng dụng hoặc Thêm vào màn hình chính'
      "
      :tone="pwa.isStandalone.value ? 'good' : 'dim'"
    >
      <button
        v-if="pwa.canInstall.value"
        type="button"
        class="pbtn is-main"
        :disabled="busy !== ''"
        @click="install"
      >
        <Loader2 v-if="busy === 'install'" class="h-4 w-4 animate-spin" />
        <Download v-else class="h-4 w-4" /> Cài
      </button>
    </InfoRow>
  </section>

  <HowTo
    v-if="pwa.isIos.value && !pwa.isStandalone.value"
    title="Nhận thông báo trên iPhone, iPad (từ iOS 16.4)"
  >
    <li>Ở thanh dưới của Safari, bấm nút Chia sẻ.</li>
    <li>Chọn Thêm vào MH chính, rồi bấm Thêm.</li>
    <li>Mở SUPER SONAI từ màn hình chính, vào lại đây bấm Bật.</li>
  </HowTo>
  <HowTo v-if="pwa.isIos.value && pwa.isStandalone.value" title="iPhone không nghe chuông?">
    <li>Tắt chế độ im lặng và chế độ Tập trung, rồi tăng âm lượng.</li>
    <li>Vào Cài đặt iPhone, Thông báo, SUPER SONAI, bật Âm thanh nếu có.</li>
    <template #note>
      <p>Chuông anh chọn chỉ kêu khi đang mở app. Lúc khoá máy, iPhone dùng tiếng báo của máy.</p>
    </template>
  </HowTo>

  <details class="pcard group" :open="!saved">
    <summary class="flex cursor-pointer list-none items-center gap-3 font-semibold text-white">
      <span class="flex-1">Khoá gửi thông báo của Firebase</span>
      <span class="text-[13px] font-normal" :class="saved ? 'text-[#7ee0a0]' : 'text-[#ffc857]'">{{
        saved ? 'Đã có' : 'Chưa có'
      }}</span>
    </summary>
    <p class="mt-2 text-[13px] text-[#93a3b4]">
      Dán một lần, dùng cho mọi máy. Lấy ở Firebase Console, Project Settings, Cloud Messaging, Web
      Push certificates, Key pair.
    </p>
    <form class="mt-3 flex gap-2" @submit.prevent="saveKey">
      <input
        v-model="key"
        type="text"
        spellcheck="false"
        autocapitalize="off"
        aria-label="Khoá gửi thông báo của Firebase"
        class="field flex-1"
      />
      <button type="submit" class="pbtn is-main" :disabled="!keyChanged || busy !== ''">
        <Loader2 v-if="busy === 'key'" class="h-4 w-4 animate-spin" /> Lưu
      </button>
    </form>
  </details>
</template>
