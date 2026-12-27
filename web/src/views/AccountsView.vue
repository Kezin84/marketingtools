<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  Globe,
  Inbox,
  KeyRound,
  Loader2,
  LogOut,
  Power,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPen,
  Users,
} from 'lucide-vue-next';
import AccountLoginModal from '@/components/accounts/AccountLoginModal.vue';
import AccountProfileModal from '@/components/accounts/AccountProfileModal.vue';
import AddAccountModal from '@/components/accounts/AddAccountModal.vue';
import MoreMenu from '@/components/layout/MoreMenu.vue';
import InfoRow from '@/components/nick/InfoRow.vue';
import NickBody from '@/components/nick/NickBody.vue';
import NickCard from '@/components/nick/NickCard.vue';
import NickPane from '@/components/nick/NickPane.vue';
import NickPicture from '@/components/nick/NickPicture.vue';
import TelegramDialogs from '@/components/nick/TelegramDialogs.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageHead from '@/components/page/PageHead.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useAccountsStore } from '@/stores/accounts';
import { useConfirmStore } from '@/stores/confirm';
import { useMobileAccountStore } from '@/stores/mobileAccount';
import { useToastStore } from '@/stores/toast';
import type { AccountDoc } from '@/types';
import { dispatchWorkerCommand } from '@/utils/commands';
import type { MoreItem } from '@/utils/moreMenu';
import type { NickEntry, NickMark } from '@/utils/nickEntry';
import { usePickedNick } from '@/utils/pickedNick';
import { formatRelativeTime } from '@/utils/time';

const accounts = useAccountsStore();
const confirmModal = useConfirmStore();
const mobile = useMobileAccountStore();
const router = useRouter();
const toast = useToastStore();

const STATUS: Record<AccountDoc['status'], { label: string; tone: NickMark['tone'] }> = {
  online: { label: 'Đang chạy', tone: 'good' },
  connecting: { label: 'Đang kết nối', tone: 'wait' },
  flood_wait: { label: 'Telegram bắt chờ', tone: 'wait' },
  error: { label: 'Đang lỗi', tone: 'bad' },
  offline: { label: 'Đang tắt', tone: 'mute' },
};
const SUB_TONE = { good: 'dim', wait: 'wait', bad: 'bad', mute: 'bad', main: 'dim' } as const;

const rows = computed<NickEntry[]>(() =>
  accounts.orderedAccounts.map((a) => {
    const st = STATUS[a.status] || STATUS.offline;
    const plain = a.proxyEnabled ? 'Có proxy riêng' : 'Chưa có proxy';
    return {
      id: a.id,
      name: a.nick,
      sub: !a.hasSession ? 'Chưa đăng nhập' : a.status === 'online' ? plain : st.label,
      subTone: a.hasSession ? SUB_TONE[st.tone] : 'wait',
      right: a.dialogsCount ? `${a.dialogsCount} nhóm` : '',
      live: a.status === 'online',
      off: ['offline', 'error'].includes(a.status),
      acc: a,
    };
  })
);
const { row, current, open, back } = usePickedNick(() => rows.value.map((r) => r.id));
const acc = computed(() => accounts.getAccountById(current.value));
const entry = computed(() => rows.value.find((r) => r.id === current.value));
const isOn = (id: string): boolean => {
  const a = accounts.getAccountById(id);
  return Boolean(a?.hasSession) && a?.status !== 'offline' && a?.status !== 'error';
};

/** Trả lời của @SpamBot: chỉ coi là ổn khi nó nói rõ, còn lại để người dùng tự đọc */
const spamOk = computed(() =>
  /no limits|good news|không bị (hạn chế|giới hạn)|tin tốt/i.test(acc.value?.spamStatus || '')
);
const line = computed(() =>
  [acc.value?.username && `@${acc.value.username}`, acc.value?.phoneMasked, acc.value?.phoneCountry]
    .filter(Boolean)
    .join(' · ')
);
const marks = computed<NickMark[]>(() => {
  const a = acc.value;
  if (!a) return [];
  return [
    a.hasSession ? STATUS[a.status] || STATUS.offline : { label: 'Chưa đăng nhập', tone: 'wait' },
    a.proxyEnabled
      ? { label: 'Có proxy riêng', tone: 'main' }
      : { label: 'Chưa có proxy', tone: 'mute' },
    ...(a.spamStatus
      ? [
          spamOk.value
            ? ({ label: 'Không bị hạn chế', tone: 'good' } as const)
            : ({ label: 'Xem kết quả hạn chế', tone: 'wait' } as const),
        ]
      : []),
    ...(a.isPremium ? [{ label: 'Premium', tone: 'main' } as const] : []),
  ];
});

const loginFor = ref('');
const loginTab = ref<'auth' | 'proxy'>('auth');
const profileFor = ref('');
const dialogsFor = ref('');
const showAdd = ref(false);
const syncingAll = ref(false);
/** Mã nick → việc đang chạy */
const busy = ref<Record<string, string>>({});
const working = computed(() => busy.value[current.value] || '');

function openLogin(tab: 'auth' | 'proxy'): void {
  loginTab.value = tab;
  loginFor.value = current.value;
}

async function syncAll(): Promise<void> {
  syncingAll.value = true;
  try {
    const res = await dispatchWorkerCommand<{
      synced?: number;
      profiles?: Array<Partial<AccountDoc> & { accountId: string }>;
    }>('sync_all_profiles', {});
    for (const { accountId, ...p } of res.profiles || []) {
      accounts.patchAccountLocal(accountId, {
        nick: p.nick,
        firstName: p.firstName,
        lastName: p.lastName,
        username: p.username,
        bio: p.bio,
        hasPhoto: p.hasPhoto,
        isPremium: p.isPremium,
        avatarUpdatedAt: p.avatarUpdatedAt ?? Date.now(),
      });
    }
    toast.success(`Đã cập nhật tên và ảnh của ${res.synced ?? 0} nick`);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    syncingAll.value = false;
  }
}

async function run(id: string, action: string, type: string): Promise<void> {
  if (busy.value[id]) return;
  busy.value = { ...busy.value, [id]: action };
  const name = accounts.getAccountById(id)?.nick || 'nick';
  try {
    const res = await dispatchWorkerCommand<Record<string, unknown>>(type, {}, id);
    if (type === 'sync_dialogs') {
      toast.success(
        `Đã tải ${res.count ?? 0} nhóm và cuộc trò chuyện, ${res.archivedCount ?? 0} trong lưu trữ`
      );
    } else if (type === 'check_spambot')
      toast.info(`Telegram trả lời: ${String(res.status || '')}`);
    else if (type === 'connect_account') toast.success(`Đã bật ${name}`);
    else if (type === 'disconnect_account') toast.success(`Đã tạm tắt ${name}`);
    else toast.success('Đã làm xong');
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    const next = { ...busy.value };
    delete next[id];
    busy.value = next;
  }
}

/** Nút gạt ở danh sách: nick chưa đăng nhập thì mở phần đăng nhập */
function flip(id: string, on: boolean): void {
  if (!accounts.getAccountById(id)?.hasSession) {
    row.value = id;
    openLogin('auth');
  } else void run(id, 'power', on ? 'connect_account' : 'disconnect_account');
}

async function logout(a: AccountDoc): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Đăng xuất ${a.nick}?`,
    message: 'Muốn dùng lại nick này thì phải nhận mã đăng nhập mới từ Telegram.',
    confirmText: 'Đăng xuất',
    variant: 'danger',
  });
  if (ok) await run(a.id, 'logout', 'logout_account');
}

async function remove(a: AccountDoc): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xoá ${a.nick} khỏi app?`,
    message: 'App sẽ quên phiên đăng nhập của nick này.',
    detail: 'Tài khoản Telegram trên điện thoại không bị ảnh hưởng.',
    confirmText: 'Xoá khỏi app',
    variant: 'danger',
  });
  if (!ok) return;
  await run(a.id, 'delete', 'delete_account');
  back();
}

function openInbox(): void {
  mobile.pickInboxAccount(current.value);
  void router.push('/inbox');
}

const menu = computed<MoreItem[]>(() => [
  { label: 'Xem nhóm và kênh', icon: Users, run: () => (dialogsFor.value = current.value) },
  { label: 'Đổi proxy', icon: Globe, run: () => openLogin('proxy') },
  { label: 'Phần đăng nhập', icon: KeyRound, run: () => openLogin('auth') },
]);
</script>

<template>
  <PageColumns :open="open">
    <template #list>
      <NickPane
        v-model="row"
        title="Nick Telegram"
        :sub="`${accounts.onlineAccounts.length}/${rows.length} đang chạy`"
        :rows="rows"
        add-label="Thêm nick Telegram"
        @add="showAdd = true"
      >
        <template #actions>
          <button
            type="button"
            class="icon-btn"
            title="Lấy lại tên và ảnh mới nhất của mọi nick"
            aria-label="Lấy lại tên và ảnh mới nhất của mọi nick"
            :disabled="syncingAll || !accounts.onlineAccounts.length"
            @click="syncAll"
          >
            <RefreshCw class="h-4.5 w-4.5" :class="syncingAll ? 'animate-spin' : ''" />
          </button>
        </template>
        <template #before>
          <p
            v-if="accounts.firestoreQuotaExceeded"
            class="mx-1 mb-2 rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[13px] text-[#ffb4a8]"
          >
            Firebase đã hết lượt dùng miễn phí hôm nay, danh sách có thể không cập nhật. 15:00
            Google cấp lại lượt mới. Muốn chạy ngay thì chuyển Firebase sang gói Blaze.
          </p>
          <p
            v-else-if="!accounts.isWorkerOnline"
            class="mx-1 mb-2 rounded-xl bg-[#8a5d10]/30 px-3 py-2.5 text-[13px] text-[#ffd685]"
          >
            Điện thoại chạy worker đang tắt hoặc mất mạng. Mở Termux trên điện thoại rồi chạy
            <b>telehub restart</b>.
          </p>
        </template>
        <template #end="{ nick }">
          <Loader2
            v-if="busy[nick.id] === 'power'"
            class="mx-3 h-4.5 w-4.5 shrink-0 animate-spin"
            aria-label="Đang làm"
          />
          <SwitchToggle
            v-else
            :model-value="isOn(nick.id)"
            :label="`${isOn(nick.id) ? 'Tạm tắt' : 'Bật'} ${nick.name}`"
            :disabled="Boolean(busy[nick.id])"
            @update:model-value="flip(nick.id, $event)"
          />
        </template>
      </NickPane>
    </template>

    <template v-if="acc && entry">
      <PageHead
        :title="acc.nick"
        :sub="
          [acc.username && `@${acc.username}`, marks[0].label.toLowerCase()]
            .filter(Boolean)
            .join(', ')
        "
        back
        @back="back"
      >
        <template #lead><NickPicture :nick="entry" /></template>
        <button type="button" class="pbtn" @click="openInbox">
          <Inbox class="h-4 w-4" /> <span class="max-sm:hidden">Mở tin nhắn</span>
        </button>
        <MoreMenu :items="menu" />
      </PageHead>
      <NickBody>
        <NickCard :nick="entry" :line="line" :marks="marks" :note="acc.bio">
          <button
            v-if="!acc.hasSession"
            type="button"
            class="pbtn is-main"
            @click="openLogin('auth')"
          >
            <KeyRound class="h-4 w-4" /> Đăng nhập
          </button>
          <button
            v-else-if="acc.status === 'online'"
            type="button"
            class="pbtn"
            @click="profileFor = acc.id"
          >
            <UserPen class="h-4 w-4" /> Sửa tên, ảnh
          </button>
          <button
            v-else
            type="button"
            class="pbtn is-main"
            :disabled="Boolean(working)"
            @click="run(acc.id, 'power', 'connect_account')"
          >
            <Loader2 v-if="working === 'power'" class="h-4 w-4 animate-spin" />
            <Power v-else class="h-4 w-4" /> Bật nick
          </button>
        </NickCard>

        <p
          v-if="acc.lastError"
          class="rounded-2xl bg-[#a03434]/30 px-4 py-3 break-words text-[#ffb4a8]"
        >
          {{ acc.lastError }}
        </p>

        <section class="pcard">
          <InfoRow
            title="Nhóm và kênh"
            :sub="
              acc.lastSyncedAt
                ? `${acc.dialogsCount ?? 0} nhóm và cuộc trò chuyện, tải ${formatRelativeTime(acc.lastSyncedAt).toLowerCase()}`
                : 'Chưa tải lần nào'
            "
          >
            <button type="button" class="pbtn" @click="dialogsFor = acc.id">
              <Users class="h-4 w-4" /> Xem
            </button>
            <button
              type="button"
              class="pbtn"
              :disabled="Boolean(working) || acc.status !== 'online'"
              @click="run(acc.id, 'sync', 'sync_dialogs')"
            >
              <RefreshCw class="h-4 w-4" :class="working === 'sync' ? 'animate-spin' : ''" /> Tải
              lại
            </button>
          </InfoRow>
          <InfoRow
            title="Proxy"
            :sub="
              acc.proxyEnabled
                ? acc.proxySummary || 'Có địa chỉ mạng riêng'
                : 'Đang dùng chung mạng của điện thoại chạy worker'
            "
          >
            <button type="button" class="pbtn" @click="openLogin('proxy')">
              <Globe class="h-4 w-4" /> {{ acc.proxyEnabled ? 'Đổi proxy' : 'Gắn proxy' }}
            </button>
          </InfoRow>
          <InfoRow
            title="Kiểm tra bị hạn chế"
            :sub="
              acc.spamStatus || 'Hỏi @SpamBot của Telegram xem nick có bị hạn chế nhắn tin không'
            "
            :tone="acc.spamStatus ? (spamOk ? 'good' : 'wait') : 'dim'"
          >
            <button
              type="button"
              class="pbtn"
              :disabled="Boolean(working) || acc.status !== 'online'"
              @click="run(acc.id, 'spam', 'check_spambot')"
            >
              <Loader2 v-if="working === 'spam'" class="h-4 w-4 animate-spin" />
              <ShieldCheck v-else class="h-4 w-4" /> Kiểm tra
            </button>
          </InfoRow>
          <InfoRow
            title="Tên thiết bị"
            :sub="`${acc.deviceModel || 'Chưa đặt'}. Telegram thấy tên này trong mục Thiết bị của nick.`"
          />
        </section>

        <div class="flex flex-wrap gap-2.5">
          <template v-if="acc.hasSession">
            <button
              v-if="isOn(acc.id)"
              type="button"
              class="pbtn"
              :disabled="Boolean(working)"
              @click="run(acc.id, 'power', 'disconnect_account')"
            >
              <Loader2 v-if="working === 'power'" class="h-4 w-4 animate-spin" />
              <Power v-else class="h-4 w-4" /> Tạm tắt nick
            </button>
            <button type="button" class="pbtn" :disabled="Boolean(working)" @click="logout(acc)">
              <LogOut class="h-4 w-4" /> Đăng xuất
            </button>
          </template>
          <button
            type="button"
            class="pbtn is-bad ml-auto"
            :disabled="Boolean(working)"
            @click="remove(acc)"
          >
            <Trash2 class="h-4 w-4" /> Xoá khỏi app
          </button>
        </div>
      </NickBody>
    </template>
    <div v-else class="flex flex-1 items-center justify-center p-6 text-sm text-[#93a3b4]">
      Thêm nick Telegram để bắt đầu.
    </div>

    <TelegramDialogs
      v-if="dialogsFor && accounts.getAccountById(dialogsFor)"
      :account="accounts.getAccountById(dialogsFor)!"
      @close="dialogsFor = ''"
    />
    <AccountLoginModal
      :account="accounts.getAccountById(loginFor) || null"
      :initial-tab="loginTab"
      @close="loginFor = ''"
    />
    <AccountProfileModal
      :account="accounts.getAccountById(profileFor) || null"
      @close="profileFor = ''"
    />
    <AddAccountModal :open="showAdd" @close="showAdd = false" />
  </PageColumns>
</template>
