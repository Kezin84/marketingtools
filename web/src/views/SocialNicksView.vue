<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Globe, Inbox, KeyRound, Loader2, Pencil, RotateCcw, Trash2 } from 'lucide-vue-next';
import ProxyFields from '@/components/common/ProxyFields.vue';
import HowTo from '@/components/nick/HowTo.vue';
import InfoRow from '@/components/nick/InfoRow.vue';
import NickBody from '@/components/nick/NickBody.vue';
import NickCard from '@/components/nick/NickCard.vue';
import NickNoteDialog from '@/components/nick/NickNoteDialog.vue';
import NickPane from '@/components/nick/NickPane.vue';
import NickPicture from '@/components/nick/NickPicture.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageHead from '@/components/page/PageHead.vue';
import SocialLinkLogin from '@/components/social/SocialLinkLogin.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useSocialStore } from '@/stores/social';
import { useToastStore } from '@/stores/toast';
import { useChatPlatform } from '@/utils/chatPlatform';
import type { FacebookPersonalProxyInput } from '@/utils/facebookApi';
import type { MessengerPhase } from '@/utils/messengerApi';
import type { NickEntry, NickMark } from '@/utils/nickEntry';
import { usePickedNick } from '@/utils/pickedNick';
import { proxyFormFrom, proxyInput, proxyProblem } from '@/utils/proxyForm';
import { socialHandle, SOCIALS, type SocialAccount, type SocialId } from '@/utils/socialApi';
import { formatRelativeTime } from '@/utils/time';

const props = defineProps<{ platform: SocialId }>();

const info = SOCIALS[props.platform];
const store = useSocialStore(props.platform);
const platform = useChatPlatform(props.platform);
const confirmModal = useConfirmStore();
const router = useRouter();
const toast = useToastStore();

const STATUS: Record<MessengerPhase, NickMark> = {
  connected: { label: 'Đang chạy', tone: 'good' },
  starting: { label: 'Đang nối', tone: 'wait' },
  connecting: { label: 'Đang nối', tone: 'wait' },
  logged_out: { label: 'Hết hạn đăng nhập', tone: 'bad' },
  error: { label: 'Đang lỗi', tone: 'bad' },
};
const phaseOf = (id: string): MessengerPhase => store.states[id]?.phase || 'starting';

const rows = computed<NickEntry[]>(() =>
  store.accounts.map((a) => {
    const phase = phaseOf(a.id);
    const st = STATUS[phase];
    return {
      id: a.id,
      name: a.name,
      sub:
        phase === 'connected'
          ? a.note || (a.proxySummary ? 'Có proxy riêng' : 'Chưa có proxy')
          : st.label,
      subTone: st.tone === 'good' ? 'dim' : st.tone === 'wait' ? 'wait' : 'bad',
      right: '',
      live: phase === 'connected',
      off: st.tone === 'bad',
      src: platform.nickAvatar(a.id),
    };
  })
);
const { row, current, adding, open, add, back } = usePickedNick(() => rows.value.map((r) => r.id));
const acc = computed(() => store.accounts.find((a) => a.id === current.value));
const entry = computed(() => rows.value.find((r) => r.id === current.value));
const marks = computed<NickMark[]>(() =>
  acc.value
    ? [
        STATUS[phaseOf(acc.value.id)],
        acc.value.proxySummary
          ? { label: 'Có proxy riêng', tone: 'main' }
          : { label: 'Chưa có proxy', tone: 'mute' },
      ]
    : []
);

onMounted(() => void store.loadAccounts());

/** Khác null = đang đăng nhập lại nick này thay vì thêm nick */
const target = ref<SocialAccount | null>(null);
const cookie = ref('');
const note = ref('');
const proxy = ref(proxyFormFrom());
const proxyError = computed(() => (target.value ? '' : proxyProblem(proxy.value)));
const submitting = ref(false);
const loginError = ref('');
const editing = ref(false);
/** Chưa có nick nào thì phần chính là chỗ đăng nhập luôn */
const loginOpen = computed(() => adding.value || !acc.value);

function openLogin(a: SocialAccount | null): void {
  target.value = a;
  cookie.value = '';
  loginError.value = '';
  add();
}
function finished(a: SocialAccount): void {
  toast.success(`Đã đăng nhập xong ${a.name}, tin nhắn đang tải về`);
  target.value = null;
  row.value = a.id;
}
async function submit(): Promise<void> {
  if (submitting.value || !cookie.value.trim() || proxyError.value) return;
  submitting.value = true;
  loginError.value = '';
  try {
    const a = await store.login({
      id: target.value?.id || '',
      cookie: cookie.value,
      ...(target.value ? {} : { note: note.value, proxy: proxyInput(proxy.value) }),
    });
    cookie.value = '';
    note.value = '';
    proxy.value = proxyFormFrom();
    finished(a);
  } catch (err) {
    loginError.value = (err as Error).message;
  } finally {
    submitting.value = false;
  }
}

async function save(patch: {
  note: string;
  proxy?: FacebookPersonalProxyInput | null;
}): Promise<void> {
  const a = acc.value;
  if (!a) return;
  await store.update(a.id, patch);
  toast.success(`Đã lưu ${a.name}`);
}

async function reconnect(a: SocialAccount): Promise<void> {
  try {
    await store.reconnect(a.id);
    toast.success(`Đang nối lại ${a.name}`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function remove(a: SocialAccount): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xoá ${a.name} khỏi app?`,
    message: 'App sẽ quên phiên đăng nhập và tin nhắn đã lưu của nick này.',
    detail: info.linked
      ? `Điện thoại sẽ tự gỡ SUPER SONAI khỏi Thiết bị đã liên kết. Tin nhắn trên ${info.name} vẫn còn.`
      : `Nick và tin nhắn trên ${info.name} không bị ảnh hưởng.`,
    confirmText: 'Xoá khỏi app',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await store.removeAccount(a.id);
    back();
  } catch (err) {
    toast.error((err as Error).message);
  }
}

function openInbox(): void {
  store.selectedAccount = current.value;
  void router.push(`/${props.platform}/chat`);
}
</script>

<template>
  <PageGate
    v-if="store.accountsState === 'outdated' || store.accountsState === 'error'"
    :title="
      store.accountsState === 'outdated'
        ? `Worker trên điện thoại chưa có phần ${info.name}`
        : 'Chưa kết nối được worker'
    "
    :text="
      store.accountsState === 'outdated'
        ? 'Cài bản worker mới rồi bấm Thử lại.'
        : store.accountsError
    "
  >
    <button type="button" class="pbtn is-main" @click="store.loadAccounts()">Thử lại</button>
  </PageGate>
  <PageGate v-else-if="store.accountsState !== 'ready' && !store.accounts.length" loading />
  <PageColumns v-else :open="open">
    <template #list>
      <NickPane
        v-model="row"
        :title="`Nick ${info.name}`"
        :sub="`${rows.filter((r) => r.live).length}/${rows.length} đang chạy`"
        :rows="rows"
        @add="openLogin(null)"
      />
    </template>

    <template v-if="loginOpen">
      <PageHead
        :title="target ? `Đăng nhập lại ${target.name}` : `Thêm nick ${info.name}`"
        :sub="info.linked ? 'Quét mã QR giống WhatsApp Web' : 'Đăng nhập bằng cookie'"
        back
        @back="back"
      >
        <button v-if="acc" type="button" class="pbtn" :disabled="submitting" @click="back">
          Huỷ
        </button>
      </PageHead>
      <NickBody wide>
        <SocialLinkLogin
          v-if="info.linked"
          :key="target?.id || 'new'"
          :platform="props.platform"
          :target="target"
          @done="finished"
        />
        <div v-else class="grid grid-cols-1 gap-3.5 xl:grid-cols-[1fr_300px]">
          <form class="pcard space-y-4 self-start" autocomplete="off" @submit.prevent="submit">
            <label class="block text-[13px] text-[#93a3b4]">
              Cookie {{ info.name }}
              <textarea
                v-model="cookie"
                rows="6"
                spellcheck="false"
                autocapitalize="off"
                placeholder="Dán đoạn vừa copy vào đây"
                class="field mt-1.5 resize-y break-all"
              />
            </label>
            <template v-if="!target">
              <label class="block text-[13px] text-[#93a3b4]">
                Ghi chú, bỏ trống cũng được
                <input
                  v-model="note"
                  type="text"
                  maxlength="120"
                  placeholder="Ví dụ: nick bán hàng"
                  class="field mt-1.5"
                />
              </label>
              <ProxyFields v-model="proxy" :disabled="submitting" />
            </template>
            <p
              v-if="loginError"
              role="alert"
              class="rounded-xl bg-[#a03434]/30 px-3 py-2.5 text-[#ffb4a8]"
            >
              {{ loginError }}
            </p>
            <button
              type="submit"
              class="pbtn is-main w-full"
              :disabled="submitting || !cookie.trim() || Boolean(proxyError)"
            >
              <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
              {{ submitting ? 'Đang đăng nhập' : 'Đăng nhập' }}
            </button>
          </form>
          <HowTo title="Lấy cookie trên máy tính">
            <li>
              Mở
              <a
                :href="`https://www.${info.site}`"
                target="_blank"
                rel="noopener noreferrer"
                class="text-(--chat-tick) underline"
                >{{ info.site }}</a
              >
              bằng Chrome và đăng nhập nick.
            </li>
            <li>Cài tiện ích <b class="text-white">Cookie-Editor</b> cho Chrome.</li>
            <li>
              Đứng ở trang {{ info.site }}, bấm biểu tượng Cookie-Editor, chọn
              <b class="text-white">Export</b> rồi <b class="text-white">JSON</b>.
            </li>
            <li>Dán vào ô Cookie {{ info.name }}.</li>
            <template #note>
              <p>Lấy xong thì đóng trang, đừng bấm đăng xuất. Đăng xuất là cookie hỏng.</p>
              <p class="text-[#ffd685]">
                {{ info.name }} không hỗ trợ chính thức cách đăng nhập này và có thể khoá nick. Nên
                thử bằng nick phụ trước.
              </p>
            </template>
          </HowTo>
        </div>
      </NickBody>
    </template>

    <template v-else-if="acc && entry">
      <PageHead
        :title="acc.name"
        :sub="
          [socialHandle(props.platform, acc.username), marks[0].label.toLowerCase()]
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
      </PageHead>
      <NickBody>
        <NickCard
          :nick="entry"
          :line="socialHandle(props.platform, acc.username) || `Mã số ${acc.uid}`"
          :marks="marks"
        >
          <button
            type="button"
            class="pbtn"
            :class="phaseOf(acc.id) === 'logged_out' ? 'is-main' : ''"
            @click="openLogin(acc)"
          >
            <KeyRound class="h-4 w-4" /> Đăng nhập lại
          </button>
        </NickCard>
        <p
          v-if="store.states[acc.id]?.error"
          class="rounded-2xl px-4 py-3 break-words"
          :class="entry.off ? 'bg-[#a03434]/30 text-[#ffb4a8]' : 'bg-[#8a5d10]/30 text-[#ffd685]'"
        >
          {{ store.states[acc.id].error }}
        </p>
        <section class="pcard">
          <InfoRow
            title="Kết nối"
            :sub="
              entry.live
                ? 'Đang nhận tin bình thường'
                : 'Bấm Nối lại, vẫn không được thì đăng nhập lại'
            "
          >
            <button
              type="button"
              class="pbtn"
              :disabled="store.reconnecting !== ''"
              @click="reconnect(acc)"
            >
              <Loader2 v-if="store.reconnecting === acc.id" class="h-4 w-4 animate-spin" />
              <RotateCcw v-else class="h-4 w-4" /> Nối lại
            </button>
          </InfoRow>
          <InfoRow
            title="Proxy"
            :sub="acc.proxySummary || 'Đang dùng chung mạng của điện thoại chạy worker'"
          >
            <button type="button" class="pbtn" @click="editing = true">
              <Globe class="h-4 w-4" /> {{ acc.proxySummary ? 'Đổi proxy' : 'Gắn proxy' }}
            </button>
          </InfoRow>
          <InfoRow title="Ghi chú" :sub="acc.note || 'Chưa ghi gì'">
            <button type="button" class="pbtn" @click="editing = true">
              <Pencil class="h-4 w-4" /> Sửa
            </button>
          </InfoRow>
          <InfoRow title="Lần đăng nhập gần nhất" :sub="formatRelativeTime(acc.cookieUpdatedAt)" />
        </section>
        <div class="flex justify-end">
          <button type="button" class="pbtn is-bad" @click="remove(acc)">
            <Trash2 class="h-4 w-4" /> Xoá khỏi app
          </button>
        </div>
      </NickBody>
      <NickNoteDialog
        v-if="editing"
        :key="acc.id"
        :name="acc.name"
        :note="acc.note"
        :proxy-summary="acc.proxySummary"
        :save="save"
        @close="editing = false"
      />
    </template>
  </PageColumns>
</template>
