<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Copy, Inbox, KeyRound, Loader2, Pencil, RefreshCw, Trash2 } from 'lucide-vue-next';
import HowTo from '@/components/nick/HowTo.vue';
import InfoRow from '@/components/nick/InfoRow.vue';
import NickBody from '@/components/nick/NickBody.vue';
import NickCard from '@/components/nick/NickCard.vue';
import NickPane from '@/components/nick/NickPane.vue';
import NickPicture from '@/components/nick/NickPicture.vue';
import PageColumns from '@/components/page/PageColumns.vue';
import PageGate from '@/components/page/PageGate.vue';
import PageHead from '@/components/page/PageHead.vue';
import SegTabs from '@/components/page/SegTabs.vue';
import ZaloQrLogin from '@/components/zalo/ZaloQrLogin.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import type { NickEntry, NickMark } from '@/utils/nickEntry';
import { usePickedNick } from '@/utils/pickedNick';
import { formatRelativeTime } from '@/utils/time';
import type { ZaloAccount } from '@/utils/zaloApi';

const zalo = useZaloStore();
const zaloChat = useZaloChatStore();
const confirmModal = useConfirmStore();
const router = useRouter();
const toast = useToastStore();

const STATUS: Record<ZaloAccount['status'], NickMark> = {
  live: { label: 'Còn đăng nhập', tone: 'good' },
  expired: { label: 'Hết hạn đăng nhập', tone: 'bad' },
  error: { label: 'Chưa rõ', tone: 'wait' },
};

const rows = computed<NickEntry[]>(() =>
  zalo.accounts.map((a) => ({
    id: a.id,
    name: a.name,
    sub: a.status === 'live' ? a.note || a.phone || 'Còn đăng nhập' : STATUS[a.status].label,
    subTone: a.status === 'live' ? 'dim' : a.status === 'expired' ? 'bad' : 'wait',
    live: a.status === 'live',
    off: a.status === 'expired',
    src: a.avatarUrl,
  }))
);
const { row, current, adding, open, add, back } = usePickedNick(() => rows.value.map((r) => r.id));
const acc = computed(() => zalo.accounts.find((a) => a.id === current.value));
const entry = computed(() => rows.value.find((r) => r.id === current.value));

onMounted(() => void zalo.load());

const mode = ref('qr');
const MODES = [
  { id: 'qr', label: 'Quét mã QR' },
  { id: 'cookie', label: 'Dán cookie' },
];
/** Khác null = đang đăng nhập lại nick này thay vì thêm nick */
const target = ref<ZaloAccount | null>(null);
const raw = ref('');
const note = ref('');
const submitting = ref(false);
const loginError = ref('');
const loginOpen = computed(() => adding.value || !acc.value);

function openLogin(a: ZaloAccount | null): void {
  target.value = a;
  raw.value = '';
  loginError.value = '';
  add();
}
function finished(name: string, id = ''): void {
  toast.success(`Đã đăng nhập ${name}`);
  raw.value = '';
  note.value = '';
  row.value = id;
  target.value = null;
  zaloChat.nudge();
}
async function submit(): Promise<void> {
  if (submitting.value || !raw.value.trim()) return;
  submitting.value = true;
  loginError.value = '';
  try {
    const res = await zalo.login(raw.value, note.value, target.value?.id);
    finished(res.name, target.value?.id || zalo.accounts.find((a) => a.name === res.name)?.id);
  } catch (err) {
    loginError.value = (err as Error).message;
  } finally {
    submitting.value = false;
  }
}

const checkingId = ref('');
async function check(a: ZaloAccount): Promise<void> {
  checkingId.value = a.id;
  try {
    const res = await zalo.check(a.id);
    if (res.status === 'live') toast.success(`${res.name} còn đăng nhập`);
    else toast.error(res.lastError);
  } catch (err) {
    toast.error((err as Error).message);
  } finally {
    checkingId.value = '';
  }
}
async function checkAll(): Promise<void> {
  try {
    await zalo.checkAll();
    toast.success(`Kiểm tra xong: ${zalo.liveCount}/${zalo.accounts.length} nick còn đăng nhập`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

/** Mã nick đang sửa ghi chú */
const editing = ref('');
const editNote = ref('');
function startNote(a: ZaloAccount): void {
  editing.value = a.id;
  editNote.value = a.note;
}
async function saveNote(a: ZaloAccount): Promise<void> {
  try {
    await zalo.saveNote(a.id, editNote.value);
    editing.value = '';
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function remove(a: ZaloAccount): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xoá ${a.name} khỏi app?`,
    message: 'App sẽ quên phiên đăng nhập và tin nhắn đã lưu của nick này.',
    detail: 'Nick và tin nhắn trên Zalo không bị ảnh hưởng.',
    confirmText: 'Xoá khỏi app',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await zalo.remove(a.id);
    back();
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function copyUid(uid: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(uid);
    toast.success('Đã sao chép mã số');
  } catch {
    toast.error('Không sao chép được');
  }
}

function openInbox(): void {
  zaloChat.selectedAccount = current.value;
  void router.push('/zalo/chat');
}
</script>

<template>
  <PageGate
    v-if="zalo.loadState === 'outdated' || zalo.loadState === 'error'"
    :title="
      zalo.loadState === 'outdated'
        ? 'Worker trên điện thoại chưa có phần Zalo'
        : 'Chưa kết nối được worker'
    "
    :text="zalo.loadState === 'outdated' ? 'Cài bản worker mới rồi bấm Thử lại.' : zalo.loadError"
  >
    <button type="button" class="pbtn is-main" @click="zalo.load()">Thử lại</button>
  </PageGate>
  <PageGate v-else-if="zalo.loadState !== 'ready' && !zalo.accounts.length" loading />
  <PageColumns v-else :open="open">
    <template #list>
      <NickPane
        v-model="row"
        title="Nick Zalo"
        :sub="
          zalo.checkAllProgress
            ? `Đang kiểm tra ${zalo.checkAllProgress.done}/${zalo.checkAllProgress.total}`
            : `${zalo.liveCount}/${rows.length} còn đăng nhập`
        "
        :rows="rows"
        @add="openLogin(null)"
      >
        <template v-if="rows.length > 1" #actions>
          <button
            type="button"
            class="icon-btn"
            title="Kiểm tra lần lượt mọi nick"
            aria-label="Kiểm tra lần lượt mọi nick"
            :disabled="zalo.checkAllProgress !== null"
            @click="checkAll"
          >
            <RefreshCw class="h-4.5 w-4.5" :class="zalo.checkAllProgress ? 'animate-spin' : ''" />
          </button>
        </template>
      </NickPane>
    </template>

    <template v-if="loginOpen">
      <PageHead
        :title="target ? `Đăng nhập lại ${target.name}` : 'Thêm nick Zalo'"
        sub="Bằng mã QR hoặc cookie"
        back
        @back="back"
      >
        <button v-if="acc" type="button" class="pbtn" :disabled="submitting" @click="back">
          Huỷ
        </button>
      </PageHead>
      <NickBody wide>
        <div class="grid grid-cols-1 gap-3.5 xl:grid-cols-[1fr_300px]">
          <section class="pcard space-y-4 self-start">
            <SegTabs v-model="mode" :tabs="MODES" label="Cách đăng nhập" />
            <label v-if="!target" class="block text-[13px] text-[#93a3b4]">
              Ghi chú, bỏ trống cũng được
              <input
                v-model="note"
                type="text"
                maxlength="120"
                placeholder="Ví dụ: nick bán hàng"
                class="field mt-1.5"
              />
            </label>
            <ZaloQrLogin
              v-if="mode === 'qr'"
              :key="target?.id || 'new'"
              :note="note"
              :target="target"
              @done="finished($event.name, $event.id)"
            />
            <form v-else class="space-y-4" autocomplete="off" @submit.prevent="submit">
              <label class="block text-[13px] text-[#93a3b4]">
                Cookie Zalo
                <textarea
                  v-model="raw"
                  rows="6"
                  spellcheck="false"
                  autocapitalize="off"
                  placeholder="Dán đoạn vừa copy vào đây"
                  class="field mt-1.5 resize-y break-all"
                />
              </label>
              <p class="text-[13px] text-[#93a3b4]">
                Nhận lệnh cURL, JSON của tiện ích Cookie-Editor hoặc J2TEAM, và chuỗi cookie thường.
              </p>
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
                :disabled="submitting || !raw.trim()"
              >
                <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
                {{ submitting ? 'Đang đăng nhập' : 'Đăng nhập' }}
              </button>
            </form>
          </section>

          <HowTo v-if="mode === 'qr'" title="Cách đăng nhập">
            <li>
              Mở trang này trên máy tính hoặc một máy khác, bấm
              <b class="text-white">Hiện mã QR</b>.
            </li>
            <li>Trên điện thoại có nick cần thêm, mở Zalo và bấm biểu tượng quét mã QR.</li>
            <li>Quét mã, rồi bấm <b class="text-white">Đăng nhập</b> trên điện thoại.</li>
            <template #note>
              <p>Nếu nick này đang mở Zalo Web ở chỗ khác thì chỗ đó có thể bị đăng xuất.</p>
              <p class="text-[#ffd685]">
                Zalo không hỗ trợ chính thức cách đăng nhập này và có thể khoá nick. Nên thử bằng
                nick phụ trước.
              </p>
            </template>
          </HowTo>
          <HowTo v-else title="Lấy cookie trên máy tính">
            <li>
              Mở
              <a
                href="https://chat.zalo.me"
                target="_blank"
                rel="noopener noreferrer"
                class="text-(--chat-tick) underline"
                >chat.zalo.me</a
              >
              bằng Chrome và đăng nhập nick.
            </li>
            <li>Bấm F12, chọn tab Network, rồi tải lại trang.</li>
            <li>Gõ <b class="text-white">getServerInfo</b> vào ô lọc.</li>
            <li>
              Bấm chuột phải vào dòng hiện ra, chọn Copy, rồi
              <b class="text-white">Copy as cURL</b>.
            </li>
            <li>Dán vào ô Cookie Zalo.</li>
            <template #note>
              <p>
                Không thấy dòng nào thì dùng cách quét mã QR. Đừng đăng xuất Zalo trong trình duyệt
                đó, đăng xuất là cookie hỏng.
              </p>
              <p class="text-[#ffd685]">
                Zalo không hỗ trợ chính thức cách đăng nhập này và có thể khoá nick. Nên thử bằng
                nick phụ trước.
              </p>
            </template>
          </HowTo>
        </div>
      </NickBody>
    </template>

    <template v-else-if="acc && entry">
      <PageHead
        :title="acc.name"
        :sub="[acc.phone, STATUS[acc.status].label.toLowerCase()].filter(Boolean).join(', ')"
        back
        @back="back"
      >
        <template #lead><NickPicture :nick="entry" /></template>
        <button type="button" class="pbtn" @click="openInbox">
          <Inbox class="h-4 w-4" /> <span class="max-sm:hidden">Mở tin nhắn</span>
        </button>
      </PageHead>
      <NickBody>
        <NickCard :nick="entry" line="" :marks="[STATUS[acc.status]]">
          <template #line>
            <span v-if="acc.phone">{{ acc.phone }} · </span>
            <button
              type="button"
              class="inline-flex cursor-pointer items-center gap-1 hover:text-white"
              title="Sao chép mã số"
              @click="copyUid(acc.uid)"
            >
              Mã số {{ acc.uid }} <Copy class="h-3.5 w-3.5" />
            </button>
          </template>
          <button
            type="button"
            class="pbtn"
            :class="acc.status === 'expired' ? 'is-main' : ''"
            @click="openLogin(acc)"
          >
            <KeyRound class="h-4 w-4" /> Đăng nhập lại
          </button>
        </NickCard>
        <p
          v-if="acc.lastError"
          class="rounded-2xl px-4 py-3 break-words"
          :class="
            acc.status === 'expired'
              ? 'bg-[#a03434]/30 text-[#ffb4a8]'
              : 'bg-[#8a5d10]/30 text-[#ffd685]'
          "
        >
          {{ acc.lastError }}
        </p>
        <section class="pcard">
          <InfoRow
            title="Kiểm tra đăng nhập"
            :sub="
              acc.lastCheckedAt
                ? `Kiểm tra lần cuối ${formatRelativeTime(acc.lastCheckedAt).toLowerCase()}`
                : 'Chưa kiểm tra lần nào'
            "
          >
            <button
              type="button"
              class="pbtn"
              :disabled="checkingId !== '' || zalo.checkAllProgress !== null"
              @click="check(acc)"
            >
              <RefreshCw class="h-4 w-4" :class="checkingId === acc.id ? 'animate-spin' : ''" />
              Kiểm tra
            </button>
          </InfoRow>
          <InfoRow title="Ghi chú" :sub="editing === acc.id ? '' : acc.note || 'Chưa ghi gì'">
            <button v-if="editing !== acc.id" type="button" class="pbtn" @click="startNote(acc)">
              <Pencil class="h-4 w-4" /> Sửa
            </button>
            <template v-if="editing === acc.id" #more>
              <form class="mt-1 flex gap-2" @submit.prevent="saveNote(acc)">
                <input
                  v-model="editNote"
                  type="text"
                  maxlength="120"
                  :aria-label="`Ghi chú của ${acc.name}`"
                  placeholder="Ví dụ: nick bán hàng"
                  class="field"
                  autofocus
                />
                <button type="button" class="pbtn" @click="editing = ''">Huỷ</button>
                <button type="submit" class="pbtn is-main">Lưu</button>
              </form>
            </template>
          </InfoRow>
          <InfoRow title="Lần đăng nhập gần nhất" :sub="formatRelativeTime(acc.cookieUpdatedAt)" />
        </section>
        <div class="flex justify-end">
          <button type="button" class="pbtn is-bad" @click="remove(acc)">
            <Trash2 class="h-4 w-4" /> Xoá khỏi app
          </button>
        </div>
      </NickBody>
    </template>
  </PageColumns>
</template>
