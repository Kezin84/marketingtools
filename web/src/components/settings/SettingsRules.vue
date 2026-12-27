<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Loader2, Radar } from 'lucide-vue-next';
import InfoRow from '@/components/nick/InfoRow.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useInboxStore } from '@/stores/inbox';
import { useMonitorStore } from '@/stores/monitor';
import { useToastStore } from '@/stores/toast';
import type { NotificationSettingsDoc } from '@/types';

/** Tin nào thì báo. Gạt nút là lưu ngay, riêng ô chữ thì bấm Lưu. */
const inbox = useInboxStore();
const monitor = useMonitorStore();
const router = useRouter();
const toast = useToastStore();
const now = computed(() => inbox.notifSettings);
const archiveQuiet = computed(() => now.value.muteArchive ?? true);

async function save(patch: Partial<NotificationSettingsDoc>, done = ''): Promise<boolean> {
  try {
    await inbox.saveNotificationSettings(patch);
    if (done) toast.success(done);
    return true;
  } catch (err) {
    toast.error(`Chưa lưu được: ${(err as Error).message}`);
    return false;
  }
}
function setArchive(quiet: boolean): void {
  void save(
    quiet
      ? { muteArchive: true, notifyArchivedDm: false, notifyArchivedGroups: false }
      : { muteArchive: false }
  );
}

type Rule = {
  key:
    | 'notifyDm'
    | 'browserNotifEnabled'
    | 'notifyMainGroups'
    | 'notifyGroupReply'
    | 'notifyGroupMention'
    | 'notifyWatchlistGroups'
    | 'notifyArchivedDm'
    | 'notifyArchivedGroups';
  label: string;
  note?: string;
};
const COMMON: Rule[] = [
  { key: 'notifyDm', label: 'Báo khi có tin nhắn riêng', note: 'Cả cuộc gọi tới' },
  {
    key: 'browserNotifEnabled',
    label: 'Hiện thông báo khi đang mở web',
    note: 'Thông báo nổi của máy, lúc đang xem cửa sổ khác',
  },
];
const GROUPS: Rule[] = [
  { key: 'notifyGroupMention', label: 'Báo khi có người nhắc tên nick trong nhóm' },
  { key: 'notifyGroupReply', label: 'Báo khi có người trả lời tin của nick' },
  {
    key: 'notifyMainGroups',
    label: 'Báo mọi tin trong nhóm',
    note: 'Trừ nhóm đã tắt thông báo. Nhiều nick chung một nhóm chỉ báo một lần',
  },
  { key: 'notifyWatchlistGroups', label: 'Báo mọi tin của nhóm đang theo dõi' },
];
const ARCHIVED: Rule[] = [
  { key: 'notifyArchivedDm', label: 'Báo tin nhắn riêng đã lưu trữ' },
  { key: 'notifyArchivedGroups', label: 'Báo nhóm đang theo dõi đã lưu trữ' },
];

// Ô chữ: giữ bản đang gõ, người khác đổi thì chỉ cập nhật khi mình chưa gõ gì
const wordsNow = computed(() => (now.value.keywords || []).join(', '));
const words = ref(wordsNow.value);
watch(wordsNow, (next, old) => {
  if (words.value === old) words.value = next;
});
const botNow = computed(() => ({
  token: now.value.alertBotToken || '',
  chat: now.value.alertBotChatId || '',
}));
const token = ref(botNow.value.token);
const chat = ref(botNow.value.chat);
watch(botNow, (next, old) => {
  if (token.value === old.token) token.value = next.token;
  if (chat.value === old.chat) chat.value = next.chat;
});
const botChanged = computed(
  () => token.value.trim() !== botNow.value.token || chat.value.trim() !== botNow.value.chat
);

const busy = ref('');
async function saveWords(): Promise<void> {
  busy.value = 'words';
  const keywords = words.value
    .split(',')
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);
  if (await save({ keywords }, 'Đã lưu từ khoá')) words.value = keywords.join(', ');
  busy.value = '';
}
async function saveBot(): Promise<void> {
  busy.value = 'bot';
  await save(
    { alertBotToken: token.value.trim(), alertBotChatId: chat.value.trim() },
    'Đã lưu bot báo tin'
  );
  busy.value = '';
}
</script>

<template>
  <section class="pcard">
    <h3 class="mb-3 font-semibold text-white">Mọi nền tảng</h3>
    <InfoRow v-for="r in COMMON" :key="r.key" :title="r.label" :sub="r.note">
      <SwitchToggle
        :model-value="now[r.key]"
        :label="r.label"
        @update:model-value="save({ [r.key]: $event })"
      />
    </InfoRow>
  </section>

  <section class="pcard">
    <h3 class="mb-3 font-semibold text-white">Nhóm Telegram</h3>
    <InfoRow v-for="r in GROUPS" :key="r.key" :title="r.label" :sub="r.note">
      <SwitchToggle
        :model-value="now[r.key]"
        :label="r.label"
        @update:model-value="save({ [r.key]: $event })"
      />
    </InfoRow>
  </section>

  <section class="pcard">
    <InfoRow
      title="Không báo chat Telegram đã lưu trữ"
      sub="Không chuông, không thông báo, không cộng vào số chưa đọc"
    >
      <SwitchToggle
        :model-value="archiveQuiet"
        label="Không báo chat Telegram đã lưu trữ"
        @update:model-value="setArchive"
      />
    </InfoRow>
    <template v-if="!archiveQuiet">
      <InfoRow v-for="r in ARCHIVED" :key="r.key" :title="r.label">
        <SwitchToggle
          :model-value="now[r.key] ?? false"
          :label="r.label"
          @update:model-value="save({ [r.key]: $event })"
        />
      </InfoRow>
    </template>
  </section>

  <section class="pcard">
    <form @submit.prevent="saveWords">
      <label class="block font-semibold text-white" for="notify-words"
        >Từ khoá trong nhóm Telegram</label
      >
      <p class="mt-0.5 text-[13px] text-[#93a3b4]">
        Nhóm nào có từ này là báo ngay. Các từ cách nhau bằng dấu phẩy.
      </p>
      <div class="mt-2.5 flex gap-2">
        <input
          id="notify-words"
          v-model="words"
          type="text"
          placeholder="giá bao nhiêu, đặt hàng, còn hàng không"
          class="field flex-1"
        />
        <button
          type="submit"
          class="pbtn is-main"
          :disabled="words.trim() === wordsNow || busy !== ''"
        >
          <Loader2 v-if="busy === 'words'" class="h-4 w-4 animate-spin" /> Lưu
        </button>
      </div>
    </form>
    <div class="mt-3.5 flex flex-wrap items-center gap-3 border-t border-black/25 pt-3.5">
      <p class="min-w-[170px] flex-1 text-[13px] text-[#93a3b4]">
        Muốn đặt từ khoá riêng cho từng nick, từng nhóm thì dùng trang Tìm khách trong nhóm.
      </p>
      <button type="button" class="pbtn" @click="router.push('/monitor')">
        <Radar class="h-4 w-4" /> Mở trang đó
        <span v-if="monitor.unreadCount" class="count">{{ monitor.unreadCount }}</span>
      </button>
    </div>
  </section>

  <section class="pcard">
    <InfoRow
      title="Gửi bản sao qua bot Telegram"
      sub="Tin cần báo được gửi thêm về Telegram riêng của anh"
    >
      <SwitchToggle
        :model-value="Boolean(now.alertBotEnabled)"
        label="Gửi bản sao qua bot Telegram"
        @update:model-value="save({ alertBotEnabled: $event })"
      />
      <template v-if="now.alertBotEnabled" #more>
        <form class="mt-3 grid gap-3 sm:grid-cols-2" @submit.prevent="saveBot">
          <label class="text-[13px] text-[#93a3b4]">
            Mã của bot, lấy từ @BotFather
            <input
              v-model="token"
              type="text"
              spellcheck="false"
              autocomplete="off"
              class="field mt-1.5"
            />
          </label>
          <label class="text-[13px] text-[#93a3b4]">
            Chat ID Telegram của anh
            <input
              v-model="chat"
              type="text"
              spellcheck="false"
              autocomplete="off"
              class="field mt-1.5"
            />
          </label>
          <button
            type="submit"
            class="pbtn is-main justify-self-start"
            :disabled="!botChanged || busy !== ''"
          >
            <Loader2 v-if="busy === 'bot'" class="h-4 w-4 animate-spin" /> Lưu bot
          </button>
        </form>
      </template>
    </InfoRow>
  </section>
</template>
