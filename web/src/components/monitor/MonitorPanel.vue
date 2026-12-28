<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowLeft, ExternalLink, Loader2, Search, Send, X } from 'lucide-vue-next';
import TelegramAvatar from '@/components/common/TelegramAvatar.vue';
import KeywordBox from '@/components/monitor/KeywordBox.vue';
import MonitorGroups from '@/components/monitor/MonitorGroups.vue';
import ListRow from '@/components/page/ListRow.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import SidePanel from '@/components/page/SidePanel.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useAccountsStore } from '@/stores/accounts';
import {
  DEFAULT_MONITOR_BOT_TOKEN,
  DEFAULT_MONITOR_BOT_USERNAME,
  useMonitorStore,
  type DetectedBotChatItem,
} from '@/stores/monitor';
import { useToastStore } from '@/stores/toast';
import type { MonitorDraft } from '@/utils/monitorDraft';

/** Bảng cài đặt: từ khoá chung, từng nick quét nhóm nào, báo qua bot */
const props = defineProps<{ form: MonitorDraft; scanText: (id: string) => string }>();
const tab = defineModel<string>('tab', { required: true });
const nick = defineModel<string>('nick', { required: true });
defineEmits<{ close: [] }>();

const accounts = useAccountsStore();
const store = useMonitorStore();
const toast = useToastStore();
const finding = ref(false);
const testing = ref(false);
const chats = ref<DetectedBotChatItem[]>([]);
const botName = ref(DEFAULT_MONITOR_BOT_USERNAME);
const hint = ref('');
const nickName = computed(() => accounts.getAccountById(nick.value)?.nick || '');
const token = (): string => (props.form.draft.botToken || DEFAULT_MONITOR_BOT_TOKEN).trim();

async function find(): Promise<void> {
  if (!token()) return void toast.error('Hãy nhập mã bot trước.');
  finding.value = true;
  hint.value = '';
  try {
    const res = await store.detectBotChats(token());
    if (res.bot?.username) botName.value = res.bot.username;
    chats.value = res.chats;
    if (!res.chats.length) {
      hint.value = `Bot @${botName.value} chưa nhận tin nào. Mở bot trên Telegram, bấm Start, rồi bấm lại nút này.`;
    } else if (!props.form.draft.botChatId) {
      props.form.draft.botChatId = res.chats[0].id;
    }
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    finding.value = false;
  }
}
async function test(): Promise<void> {
  if (!token()) return void toast.error('Hãy nhập mã bot trước.');
  testing.value = true;
  try {
    await store.testBotAlert(token(), props.form.draft.botChatId.trim());
    toast.success('Đã gửi tin thử, mở Telegram xem nhé.');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    testing.value = false;
  }
}
</script>

<template>
  <SidePanel
    title="Cài đặt tìm khách"
    :sub="form.draft.enabled ? 'Đang quét tin trong nhóm' : 'Đang tắt'"
    @close="$emit('close')"
  >
    <template #actions>
      <SwitchToggle v-model="form.draft.enabled" label="Bật tìm khách trong nhóm" class="mr-1" />
    </template>
    <SegTabs
      v-model="tab"
      label="Mục cài đặt"
      class="mb-5"
      :tabs="[
        { id: 'words', label: 'Từ khoá' },
        { id: 'nicks', label: 'Nick và nhóm' },
        { id: 'bot', label: 'Báo qua bot' },
      ]"
    />

    <div v-if="tab === 'words'" class="space-y-6">
      <KeywordBox
        v-model="form.draft.globalKeywords"
        title="Từ khoá chung"
        note="Tin nào có một trong các từ này thì bắt lại. Không phân biệt chữ hoa."
        placeholder="Ví dụ: áo khoác, nguồn sỉ"
      />
      <KeywordBox
        v-model="form.draft.globalExcludeKeywords"
        title="Bỏ qua tin có từ này"
        note="Để khỏi bắt nhầm bài quảng cáo, tuyển người."
        placeholder="Ví dụ: tuyển, liên hệ"
        minus
      />
      <section v-if="form.draft.ignoredSenders.length">
        <h4 class="flex items-baseline justify-between gap-2 text-sm font-semibold text-white">
          Người đã bỏ qua
          <span class="text-xs font-normal text-slate-400"
            >{{ form.draft.ignoredSenders.length }} người</span
          >
        </h4>
        <p class="mt-0.5 text-[13px] text-slate-400">
          Không bắt tin của những người này. Bấm dấu X rồi Lưu để bắt lại.
        </p>
        <ul class="mt-2.5 flex flex-wrap gap-1.5">
          <li
            v-for="s in form.draft.ignoredSenders"
            :key="s.id"
            class="chip !cursor-default !pr-1.5"
          >
            <span class="max-w-52 truncate">{{ s.name }}</span>
            <button
              type="button"
              class="cursor-pointer rounded-full p-1 hover:bg-white/10"
              :aria-label="`Bắt lại tin của ${s.name}`"
              @click="
                form.draft.ignoredSenders = form.draft.ignoredSenders.filter((x) => x.id !== s.id)
              "
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </li>
        </ul>
      </section>
      <section class="space-y-4 border-t border-black/30 pt-5">
        <div class="flex items-center justify-between gap-3">
          <span>
            <b class="block text-white">Không bắt trùng</b>
            <span class="text-[13px] text-slate-400"
              >Nhiều nick chung một nhóm thì mỗi tin chỉ bắt một lần.</span
            >
          </span>
          <SwitchToggle v-model="form.draft.dedupeAcrossAccounts" label="Không bắt trùng" />
        </div>
        <label class="flex items-center justify-between gap-3">
          <span>
            <b class="block text-white">Giữ tối đa</b>
            <span class="text-[13px] text-slate-400">Vượt mức thì tự xoá tin cũ nhất.</span>
          </span>
          <select v-model.number="form.draft.maxHitsStored" class="field !w-32">
            <option :value="200">200 tin</option>
            <option :value="500">500 tin</option>
            <option :value="1000">1000 tin</option>
          </select>
        </label>
      </section>
    </div>

    <template v-else-if="tab === 'nicks'">
      <div v-if="!nickName" class="-mx-2 space-y-0.5">
        <ListRow
          v-for="a in accounts.orderedAccounts"
          :key="a.id"
          :title="a.nick"
          :sub="scanText(a.id)"
          @click="nick = a.id"
        >
          <template #lead>
            <TelegramAvatar
              :account-id="a.id"
              entity-id="me"
              :has-photo="a.hasPhoto"
              :name="a.nick"
              :fallback-color="a.color"
              size="rail"
            />
          </template>
          <template #end>
            <SwitchToggle
              :model-value="form.rule(a.id).enabled"
              :label="`Quét bằng ${a.nick}`"
              @update:model-value="form.setRule(a.id, { enabled: $event })"
            />
          </template>
        </ListRow>
      </div>
      <template v-else>
        <button type="button" class="chip mb-4" @click="nick = ''">
          <ArrowLeft class="h-3.5 w-3.5" /> Tất cả nick
        </button>
        <MonitorGroups :id="nick" :key="nick" :name="nickName" :form="form" />
      </template>
    </template>

    <div v-else class="space-y-5">
      <div class="flex items-center justify-between gap-3">
        <span>
          <b class="block text-white">Nhắn cho tôi qua bot Telegram</b>
          <span class="text-[13px] text-slate-400">Bắt được tin là bot nhắn liền.</span>
        </span>
        <SwitchToggle v-model="form.draft.botAlertEnabled" label="Báo qua bot Telegram" />
      </div>
      <template v-if="form.draft.botAlertEnabled">
        <label class="block">
          <span class="mb-1.5 block text-[13px] text-slate-400">Mã bot, lấy từ @BotFather</span>
          <input
            v-model="form.draft.botToken"
            type="text"
            class="field font-mono"
            autocomplete="off"
            placeholder="1234567890:AAH..."
          />
        </label>
        <div>
          <label class="block">
            <span class="mb-1.5 block text-[13px] text-slate-400">Mã cuộc trò chuyện nhận tin</span>
            <input
              v-model="form.draft.botChatId"
              type="text"
              class="field font-mono"
              autocomplete="off"
              placeholder="123456789"
            />
          </label>
          <div class="mt-2.5 flex flex-wrap gap-2">
            <button type="button" class="pbtn" :disabled="finding" @click="find">
              <Loader2 v-if="finding" class="h-4 w-4 animate-spin" />
              <Search v-else class="h-4 w-4" /> Tự tìm mã
            </button>
            <button
              type="button"
              class="pbtn"
              :disabled="testing || !form.draft.botChatId.trim()"
              @click="test"
            >
              <Loader2 v-if="testing" class="h-4 w-4 animate-spin" />
              <Send v-else class="h-4 w-4" /> Gửi thử
            </button>
            <a
              :href="`https://t.me/${botName}`"
              data-in-app
              target="_blank"
              rel="noopener noreferrer"
              class="pbtn"
            >
              <ExternalLink class="h-4 w-4" /> Mở bot
            </a>
          </div>
        </div>
        <div v-if="chats.length" class="-mx-2 space-y-0.5">
          <ListRow
            v-for="c in chats"
            :key="c.id"
            :title="c.title"
            :sub="c.username ? `@${c.username}` : c.id"
            :icon="Send"
            :on="form.draft.botChatId === c.id"
            @click="form.draft.botChatId = c.id"
          />
        </div>
        <p v-else-if="hint" class="text-[13px] text-[#ffc857]">{{ hint }}</p>
        <p v-else-if="!form.draft.botChatId.trim()" class="text-[13px] text-slate-400">
          Mở bot trên Telegram, bấm Start, rồi quay lại bấm "Tự tìm mã".
        </p>
      </template>
    </div>

    <template v-if="form.dirty" #foot>
      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" :disabled="form.saving" @click="form.discard()">
          Bỏ thay đổi
        </button>
        <button type="button" class="pbtn is-main" :disabled="form.saving" @click="form.save()">
          <Loader2 v-if="form.saving" class="h-4 w-4 animate-spin" /> Lưu
        </button>
      </div>
    </template>
  </SidePanel>
</template>
