<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import {
  CheckCircle2,
  Copy,
  Loader2,
  Pencil,
  RefreshCw,
  Trash2,
  UserPlus,
  UserRound,
  XCircle,
} from 'lucide-vue-next';
import AccountPicture from '@/components/facebook/FacebookAvatar.vue';
import ZaloQrLogin from '@/components/zalo/ZaloQrLogin.vue';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import { useZaloStore } from '@/stores/zalo';
import { useZaloChatStore } from '@/stores/zaloChat';
import type { ZaloAccount } from '@/utils/zaloApi';
import { formatDateTimeVN, formatRelativeTime } from '@/utils/time';

const zalo = useZaloStore();
const zaloChat = useZaloChatStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const mode = ref<'qr' | 'cookie'>('qr');
const raw = ref('');
const note = ref('');
/** Khác null = đang đăng nhập lại nick này thay vì thêm nick */
const target = ref<ZaloAccount | null>(null);
const submitting = ref(false);
const loginError = ref('');
const loginCard = ref<HTMLElement | null>(null);

const checkingId = ref('');
const editingId = ref('');
const editNote = ref('');

const unavailable = computed(() => zalo.loadState === 'outdated' || zalo.loadState === 'error');

onMounted(() => {
  void zalo.load();
});

async function submit(): Promise<void> {
  if (submitting.value || !raw.value.trim()) return;
  submitting.value = true;
  loginError.value = '';
  try {
    const res = await zalo.login(raw.value, note.value, target.value?.id);
    finish(res.name);
  } catch (err) {
    loginError.value = (err as Error).message;
  } finally {
    submitting.value = false;
  }
}

function finish(name: string): void {
  toast.success(`Đã đăng nhập ${name}`);
  raw.value = '';
  note.value = '';
  target.value = null;
  zaloChat.nudge();
}

async function startUpdate(acc: ZaloAccount | null): Promise<void> {
  target.value = acc;
  raw.value = '';
  loginError.value = '';
  if (!acc) return;
  await nextTick();
  loginCard.value?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

async function check(acc: ZaloAccount): Promise<void> {
  checkingId.value = acc.id;
  try {
    const res = await zalo.check(acc.id);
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
    toast.success(`Đã kiểm tra xong: ${zalo.liveCount}/${zalo.accounts.length} nick còn đăng nhập`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function saveNote(acc: ZaloAccount): Promise<void> {
  try {
    await zalo.saveNote(acc.id, editNote.value);
    editingId.value = '';
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function remove(acc: ZaloAccount): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xóa nick ${acc.name}?`,
    message: 'Phiên đăng nhập và tin nhắn đã lưu của nick này sẽ bị xóa khỏi SUPER SONAI.',
    detail: 'Nick và tin nhắn trên Zalo không bị ảnh hưởng.',
    confirmText: 'Xóa nick',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await zalo.remove(acc.id);
    if (target.value?.id === acc.id) void startUpdate(null);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

async function copyUid(uid: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(uid);
    toast.success('Đã sao chép UID');
  } catch {
    toast.error('Không sao chép được');
  }
}

const MODES = [
  { id: 'qr', label: 'Quét mã QR' },
  { id: 'cookie', label: 'Dán cookie' },
] as const;

const STATUS = {
  live: { label: 'Còn đăng nhập', cls: 'bg-emerald-500/15 text-emerald-300' },
  expired: { label: 'Hết hạn', cls: 'bg-rose-500/15 text-rose-300' },
  error: { label: 'Chưa rõ', cls: 'bg-amber-500/15 text-amber-300' },
};

const card = 'rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:p-5';
const inputCls =
  'mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-slate-100 outline-none placeholder:text-slate-500 focus:border-blue-500 lg:text-sm';
const primaryBtn =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50';
const secondaryBtn =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 px-3.5 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50';
</script>

<template>
  <div class="h-full overflow-y-auto bg-slate-950 p-4 text-sm text-slate-200 lg:p-6">
    <div class="mx-auto max-w-5xl space-y-5">
      <header>
        <h1 class="text-lg font-bold text-white">Nick Zalo</h1>
        <p class="mt-1 text-slate-400">Đăng nhập nick Zalo cá nhân bằng mã QR hoặc cookie.</p>
      </header>

      <div v-if="unavailable" :class="card">
        <p class="font-semibold text-white">
          {{
            zalo.loadState === 'outdated'
              ? 'Worker trên điện thoại chưa có phần Zalo'
              : 'Chưa kết nối được worker'
          }}
        </p>
        <p class="mt-1 text-slate-400">
          {{
            zalo.loadState === 'outdated' ? 'Cài bản worker mới rồi bấm Thử lại.' : zalo.loadError
          }}
        </p>
        <button type="button" :class="[secondaryBtn, 'mt-3']" @click="zalo.load()">Thử lại</button>
      </div>

      <template v-else>
        <section
          ref="loginCard"
          :class="card"
          class="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_320px]"
        >
          <div>
            <div class="flex flex-wrap items-center justify-between gap-3">
              <h2 class="font-bold text-white">
                {{ target ? `Đăng nhập lại ${target.name}` : 'Thêm nick' }}
              </h2>
              <div class="flex rounded-xl bg-slate-950 p-1 text-xs font-semibold">
                <button
                  v-for="m in MODES"
                  :key="m.id"
                  type="button"
                  :aria-pressed="mode === m.id"
                  :disabled="submitting"
                  class="rounded-lg px-3 py-1.5 transition"
                  :class="
                    mode === m.id ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                  "
                  @click="mode = m.id"
                >
                  {{ m.label }}
                </button>
              </div>
            </div>

            <template v-if="!target">
              <label class="mt-3 block font-medium" for="zalo-note">Ghi chú (không bắt buộc)</label>
              <input
                id="zalo-note"
                v-model="note"
                type="text"
                maxlength="120"
                placeholder="Ví dụ: nick bán hàng"
                :class="inputCls"
              />
            </template>

            <ZaloQrLogin
              v-if="mode === 'qr'"
              :key="target?.id || 'new'"
              :note="note"
              :target="target"
              @done="finish($event.name)"
            />
            <form v-else @submit.prevent="submit">
              <label class="mt-3 block font-medium" for="zalo-raw">Cookie Zalo</label>
              <textarea
                id="zalo-raw"
                v-model="raw"
                rows="6"
                spellcheck="false"
                autocomplete="off"
                autocapitalize="off"
                placeholder="Dán đoạn vừa copy vào đây"
                :class="[inputCls, 'resize-y font-mono break-all']"
              />
              <p class="mt-1.5 text-xs text-slate-400">
                Nhận lệnh cURL, JSON của tiện ích Cookie-Editor hoặc J2TEAM, và chuỗi cookie thường.
              </p>
              <p
                v-if="loginError"
                role="alert"
                class="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200"
              >
                {{ loginError }}
              </p>
              <button
                type="submit"
                :disabled="submitting || !raw.trim()"
                :class="[primaryBtn, 'mt-4']"
              >
                <Loader2 v-if="submitting" class="h-4 w-4 animate-spin" />
                <UserPlus v-else class="h-4 w-4" />
                {{ submitting ? 'Đang đăng nhập...' : 'Đăng nhập' }}
              </button>
            </form>

            <button
              v-if="target"
              type="button"
              :disabled="submitting"
              :class="[secondaryBtn, 'mt-3']"
              @click="startUpdate(null)"
            >
              Thôi, không đăng nhập lại
            </button>
          </div>

          <aside class="rounded-xl bg-slate-950/70 p-4 text-slate-300">
            <template v-if="mode === 'qr'">
              <h3 class="font-semibold text-white">Cách đăng nhập</h3>
              <ol class="mt-2 list-decimal space-y-1.5 pl-4.5 marker:text-slate-500">
                <li>
                  Mở trang này trên máy tính hoặc một máy khác, bấm
                  <b class="text-white">Hiện mã QR</b>.
                </li>
                <li>Trên điện thoại có nick cần thêm, mở Zalo và bấm biểu tượng quét mã QR.</li>
                <li>Quét mã, rồi bấm <b class="text-white">Đăng nhập</b> trên điện thoại.</li>
              </ol>
              <p class="mt-3 text-slate-400">
                Nếu nick này đang mở Zalo Web ở chỗ khác thì chỗ đó có thể bị đăng xuất.
              </p>
            </template>
            <template v-else>
              <h3 class="font-semibold text-white">Cách lấy cookie trên máy tính</h3>
              <ol class="mt-2 list-decimal space-y-1.5 pl-4.5 marker:text-slate-500">
                <li>
                  Mở
                  <a
                    href="https://chat.zalo.me"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-blue-300 underline"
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
              </ol>
              <p class="mt-3 text-slate-400">
                Không thấy dòng nào thì dùng cách quét mã QR. Đừng đăng xuất Zalo trong trình duyệt
                đó, đăng xuất là cookie hỏng.
              </p>
            </template>
            <p class="mt-2 text-amber-200/90">
              Zalo không hỗ trợ chính thức cách đăng nhập này và có thể khóa nick. Nên thử bằng nick
              phụ trước.
            </p>
          </aside>
        </section>

        <section class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 class="text-base font-bold text-white">
              Nick đã thêm
              <span v-if="zalo.accounts.length" class="font-normal text-slate-400">
                {{ zalo.liveCount }}/{{ zalo.accounts.length }} còn đăng nhập
              </span>
            </h2>
            <button
              v-if="zalo.accounts.length > 1"
              type="button"
              :disabled="zalo.checkAllProgress !== null"
              :class="secondaryBtn"
              @click="checkAll"
            >
              <RefreshCw class="h-4 w-4" :class="zalo.checkAllProgress ? 'animate-spin' : ''" />
              {{
                zalo.checkAllProgress
                  ? `Đang kiểm tra ${zalo.checkAllProgress.done}/${zalo.checkAllProgress.total}`
                  : 'Kiểm tra tất cả'
              }}
            </button>
          </div>

          <div
            v-if="zalo.loadState !== 'ready' && !zalo.accounts.length"
            :class="card"
            class="flex items-center justify-center gap-2 text-slate-400"
          >
            <Loader2 class="h-4 w-4 animate-spin" /> Đang tải...
          </div>
          <div v-else-if="!zalo.accounts.length" :class="card" class="py-8 text-center">
            <UserRound class="mx-auto h-8 w-8 text-slate-600" />
            <p class="mt-2 text-slate-400">Chưa có nick Zalo nào.</p>
          </div>

          <ul v-else class="grid grid-cols-1 gap-3 md:grid-cols-2">
            <li
              v-for="acc in zalo.accounts"
              :key="acc.id"
              class="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/80 p-4"
            >
              <div class="flex items-center gap-3">
                <AccountPicture :src="acc.avatarUrl" :name="acc.name" />
                <div class="min-w-0 flex-1">
                  <p class="truncate font-bold text-white" :title="acc.name">
                    {{ acc.name }}
                  </p>
                  <button
                    type="button"
                    class="flex max-w-full items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
                    title="Sao chép UID"
                    @click="copyUid(acc.uid)"
                  >
                    <span class="truncate">UID {{ acc.uid }}</span>
                    <Copy class="h-3 w-3 shrink-0" />
                  </button>
                </div>
                <span
                  class="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                  :class="STATUS[acc.status].cls"
                >
                  <CheckCircle2 v-if="acc.status === 'live'" class="h-3 w-3" />
                  <XCircle v-else class="h-3 w-3" />
                  {{ STATUS[acc.status].label }}
                </span>
              </div>

              <form
                v-if="editingId === acc.id"
                class="mt-3 flex items-center gap-2"
                @submit.prevent="saveNote(acc)"
              >
                <input
                  v-model="editNote"
                  type="text"
                  maxlength="120"
                  :aria-label="`Ghi chú của ${acc.name}`"
                  class="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-base text-slate-100 outline-none focus:border-blue-500 lg:text-sm"
                />
                <button type="submit" :class="secondaryBtn">Lưu</button>
              </form>
              <button
                v-else
                type="button"
                class="mt-3 flex items-center gap-1.5 self-start text-left text-slate-300 hover:text-white"
                @click="
                  editingId = acc.id;
                  editNote = acc.note;
                "
              >
                <span :class="acc.note ? '' : 'text-slate-500'">{{
                  acc.note || 'Thêm ghi chú'
                }}</span>
                <Pencil class="h-3 w-3 shrink-0 text-slate-500" />
              </button>

              <p class="mt-2 text-xs text-slate-400">
                <span v-if="acc.phone">SĐT {{ acc.phone }} · </span>
                <span :title="formatDateTimeVN(acc.lastCheckedAt)"
                  >Kiểm tra {{ formatRelativeTime(acc.lastCheckedAt) }}</span
                >
              </p>
              <p
                v-if="acc.lastError"
                class="mt-2 rounded-xl px-3 py-2 text-xs"
                :class="STATUS[acc.status].cls"
              >
                {{ acc.lastError }}
              </p>

              <div class="mt-auto flex flex-wrap items-center gap-2 pt-3">
                <button
                  type="button"
                  :disabled="checkingId !== '' || zalo.checkAllProgress !== null"
                  :class="secondaryBtn"
                  @click="check(acc)"
                >
                  <RefreshCw class="h-4 w-4" :class="checkingId === acc.id ? 'animate-spin' : ''" />
                  Kiểm tra
                </button>
                <button
                  type="button"
                  :disabled="submitting"
                  :class="secondaryBtn"
                  @click="startUpdate(acc)"
                >
                  Đăng nhập lại
                </button>
                <button
                  type="button"
                  class="ml-auto rounded-xl p-2 text-slate-400 hover:bg-rose-500/10 hover:text-rose-300"
                  :aria-label="`Xóa nick ${acc.name}`"
                  title="Xóa nick"
                  @click="remove(acc)"
                >
                  <Trash2 class="h-4 w-4" />
                </button>
              </div>
            </li>
          </ul>
        </section>
      </template>
    </div>
  </div>
</template>
