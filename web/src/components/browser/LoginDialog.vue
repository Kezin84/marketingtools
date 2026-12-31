<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { AlertTriangle, Check, Cookie, Globe, Loader2, RefreshCw, Search } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import {
  facebookApi,
  WorkerOutdatedError,
  type FacebookPersonalAccount,
} from '@/utils/facebookApi';
import type { PcBrowserProfile } from '@/utils/pcBrowserApi';

/** Đưa đăng nhập Facebook vào hồ sơ: lấy từ nick đã lưu trên điện thoại hoặc dán tay. */
const props = defineProps<{ profile: PcBrowserProfile }>();
const emit = defineEmits<{ close: [] }>();
const fbPersonal = useFacebookPersonalStore();
const store = usePcBrowserStore();
const toast = useToastStore();

const cookieMode = ref<'pick' | 'paste'>('pick');
const cookiePickedNickId = ref('');
const cookieNickSearch = ref('');
const cookieCopyProxy = ref(true);
const cookieText = ref('');
const cookieBusy = ref(false);
const cookieErr = ref('');

const FB_STATUS_RANK: Record<FacebookPersonalAccount['status'], number> = {
  live: 0,
  checkpoint: 1,
  expired: 2,
  error: 3,
};

const fbCookieAccounts = computed(() => {
  const targetUid = props.profile.fbUid || '';
  return [...fbPersonal.accounts]
    .filter((a) => a.hasCookie)
    .sort((a, b) => {
      if (targetUid) {
        if (a.uid === targetUid && b.uid !== targetUid) return -1;
        if (b.uid === targetUid && a.uid !== targetUid) return 1;
      }
      return (
        FB_STATUS_RANK[a.status] - FB_STATUS_RANK[b.status] || a.name.localeCompare(b.name, 'vi')
      );
    });
});

const filteredFbCookieAccounts = computed(() => {
  const q = cookieNickSearch.value.trim().toLowerCase();
  if (!q) return fbCookieAccounts.value;
  return fbCookieAccounts.value.filter((a) =>
    `${a.name} ${a.uid} ${a.username} ${a.note} ${a.proxySummary}`.toLowerCase().includes(q)
  );
});

const pickedFbAccount = computed(
  () => fbCookieAccounts.value.find((a) => a.id === cookiePickedNickId.value) || null
);

onMounted(() => {
  void fbPersonal.load(fbPersonal.loadState === 'ready');
  const { fbUid } = props.profile;
  const exact = fbPersonal.accounts.find((a) => a.hasCookie && fbUid && a.uid === fbUid);
  cookiePickedNickId.value = exact?.id || '';
});

async function submitCookies(): Promise<void> {
  if (cookieMode.value === 'pick') {
    if (!cookiePickedNickId.value) {
      cookieErr.value = 'Hãy chọn một nick Facebook trong danh sách bên trên.';
      return;
    }
  } else if (!cookieText.value.trim()) {
    cookieErr.value = 'Hãy dán cookie Facebook vào ô bên trên.';
    return;
  }

  cookieBusy.value = true;
  cookieErr.value = '';
  try {
    let rawCookie = cookieText.value;
    let copiedProxy = false;

    if (cookieMode.value === 'pick') {
      let session;
      try {
        session = await facebookApi.personalExportSession(cookiePickedNickId.value);
      } catch (err) {
        if (err instanceof WorkerOutdatedError) {
          throw new Error(
            'Điện thoại đang dùng bản cũ nên chưa lấy được đăng nhập của nick. Hãy cập nhật điện thoại, hoặc chọn Dán tay.'
          );
        }
        throw err;
      }
      rawCookie = session.cookie;
      if (cookieCopyProxy.value && session.proxy) {
        await store.updateProfile(props.profile.id, {
          proxyId: null,
          proxy: session.proxy,
        });
        copiedProxy = true;
      }
    }

    const res = await store.importCookies(props.profile.id, rawCookie);
    emit('close');
    const suffix = copiedProxy ? ', đã chép kèm proxy' : '';
    if (res.status === 'ready') toast.success(`${res.message}${suffix}`);
    else toast.error(res.message);
  } catch (err) {
    cookieErr.value = (err as Error).message;
  } finally {
    cookieBusy.value = false;
  }
}
</script>

<template>
  <PageDialog
    :title="`Đăng nhập Facebook cho ${profile.name}`"
    sub="Đăng nhập chỉ lưu trên máy tính của bạn"
    wide
    @close="!cookieBusy && emit('close')"
  >
    <form class="space-y-3.5" @submit.prevent="submitCookies">
      <!-- Chọn nguồn: Từ nick FB đã lưu hoặc Dán tay -->
      <div class="grid grid-cols-2 gap-2">
        <button
          type="button"
          class="cursor-pointer rounded-xl border px-3 py-2 text-left transition"
          :class="
            cookieMode === 'pick'
              ? 'border-(--chat-accent) bg-(--chat-accent)/15 text-white'
              : 'border-white/10 bg-[#0e1621] text-slate-300 hover:border-white/20'
          "
          :disabled="cookieBusy"
          @click="cookieMode = 'pick'"
        >
          <span class="block text-[13px] font-semibold">Lấy từ nick đã lưu</span>
          <span class="block text-[11.5px] text-[#93a3b4]">
            {{ fbCookieAccounts.length }} nick đang đăng nhập trên điện thoại
          </span>
        </button>
        <button
          type="button"
          class="cursor-pointer rounded-xl border px-3 py-2 text-left transition"
          :class="
            cookieMode === 'paste'
              ? 'border-(--chat-accent) bg-(--chat-accent)/15 text-white'
              : 'border-white/10 bg-[#0e1621] text-slate-300 hover:border-white/20'
          "
          :disabled="cookieBusy"
          @click="cookieMode = 'paste'"
        >
          <span class="block text-[13px] font-semibold">Dán tay</span>
          <span class="block text-[11.5px] text-[#93a3b4]">Dạng c_user=...; xs=... hoặc JSON</span>
        </button>
      </div>

      <!-- Chế độ 1: Lấy từ nick đã lưu -->
      <div v-if="cookieMode === 'pick'" class="space-y-3">
        <div class="flex items-center gap-2">
          <div class="relative flex-1">
            <Search
              class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7f8fa0]"
            />
            <input
              v-model="cookieNickSearch"
              type="search"
              placeholder="Tìm tên nick, UID, ghi chú"
              class="field !pl-9 !py-1.5 text-sm"
              :disabled="cookieBusy"
            />
          </div>
          <button
            type="button"
            class="icon-btn"
            title="Tải lại danh sách nick FB"
            :disabled="cookieBusy || fbPersonal.loadState === 'loading'"
            @click="fbPersonal.load(false)"
          >
            <RefreshCw
              class="h-4 w-4"
              :class="fbPersonal.loadState === 'loading' && 'animate-spin'"
            />
          </button>
        </div>

        <div
          v-if="fbPersonal.loadState === 'loading' && !fbCookieAccounts.length"
          class="py-8 text-center text-xs text-[#93a3b4]"
        >
          <Loader2 class="mx-auto mb-2 h-5 w-5 animate-spin text-(--chat-accent)" />
          Đang tải danh sách nick
        </div>

        <p
          v-else-if="fbPersonal.loadError && !fbCookieAccounts.length"
          class="rounded-xl bg-rose-500/10 p-3 text-xs text-rose-200"
        >
          {{ fbPersonal.loadError }}
        </p>

        <div
          v-else-if="!fbCookieAccounts.length"
          class="rounded-xl bg-[#0e1621] p-5 text-center text-xs text-[#93a3b4]"
        >
          Chưa có nick Facebook nào đang đăng nhập trên điện thoại. Hãy chọn Dán tay.
        </div>

        <div v-else class="max-h-60 space-y-1.5 overflow-y-auto pr-1">
          <button
            v-for="acc in filteredFbCookieAccounts"
            :key="acc.id"
            type="button"
            class="flex w-full cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition"
            :class="
              cookiePickedNickId === acc.id
                ? 'border-(--chat-accent) bg-(--chat-accent)/15'
                : 'border-white/8 bg-[#0e1621] hover:border-white/20'
            "
            :disabled="cookieBusy"
            @click="cookiePickedNickId = acc.id"
          >
            <span
              class="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border transition"
              :class="
                cookiePickedNickId === acc.id
                  ? 'border-(--chat-main) bg-(--chat-main) text-white'
                  : 'border-slate-500 text-transparent'
              "
            >
              <Check class="h-3 w-3" />
            </span>
            <span class="min-w-0 flex-1 space-y-0.5">
              <span class="flex flex-wrap items-center gap-1.5">
                <strong class="truncate text-[13.5px] text-white">{{ acc.name || acc.uid }}</strong>
                <span
                  class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                  :class="
                    acc.status === 'live'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : acc.status === 'checkpoint'
                        ? 'bg-rose-500/15 text-rose-300'
                        : 'bg-amber-500/15 text-amber-200'
                  "
                >
                  {{
                    acc.status === 'live'
                      ? 'Hoạt động'
                      : acc.status === 'checkpoint'
                        ? 'Bị xác minh'
                        : 'Hết hạn'
                  }}
                </span>
                <span
                  v-if="profile.fbUid && acc.uid === profile.fbUid"
                  class="rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[11px] text-sky-200"
                >
                  Khớp hồ sơ này
                </span>
              </span>
              <span
                class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-[#93a3b4]"
              >
                <span>UID {{ acc.uid }}</span>
                <span class="inline-flex items-center gap-1">
                  <Globe
                    class="h-3 w-3"
                    :class="acc.proxyEnabled ? 'text-sky-300' : 'opacity-50'"
                  />
                  {{ acc.proxyEnabled ? acc.proxySummary : 'Không có proxy' }}
                </span>
                <span
                  v-if="acc.missingDeviceCookies.length"
                  class="inline-flex items-center gap-1 text-amber-300"
                >
                  <AlertTriangle class="h-3 w-3" />
                  Thiếu {{ acc.missingDeviceCookies.join(', ') }}
                </span>
              </span>
            </span>
          </button>
        </div>

        <div
          v-if="pickedFbAccount?.proxyEnabled"
          class="flex items-center justify-between gap-3 rounded-xl bg-[#0e1621] p-3"
        >
          <div class="min-w-0 flex-1">
            <p class="text-[13px] font-semibold text-white">Dùng luôn proxy của nick này</p>
            <p class="text-xs text-[#93a3b4]">
              {{ pickedFbAccount.proxySummary }}, Hai bên chung một IP, đỡ bị xác minh.
            </p>
          </div>
          <SwitchToggle
            v-model="cookieCopyProxy"
            label="Dùng luôn proxy của nick này"
            :disabled="cookieBusy"
          />
        </div>
      </div>

      <!-- Chế độ 2: Dán cookie tay -->
      <div v-else>
        <label class="block text-[13px] text-[#93a3b4]" for="cookie-input">
          Dán chuỗi cookie (<code>c_user=...; xs=...; datr=...;</code>) hoặc mảng JSON từ tiện ích
          xuất cookie
        </label>
        <textarea
          id="cookie-input"
          v-model="cookieText"
          rows="5"
          spellcheck="false"
          placeholder="c_user=1000...; xs=...; datr=...; sb=...;"
          class="field mt-1.5 font-mono text-xs"
        />
        <p class="mt-1.5 text-xs text-[#93a3b4]">
          Chắc ăn nhất là bấm Mở rồi tự đăng nhập trong cửa sổ đó.
        </p>
      </div>

      <p v-if="cookieErr" class="text-xs text-[#ffb4a8]">{{ cookieErr }}</p>

      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" :disabled="cookieBusy" @click="emit('close')">
          Huỷ
        </button>
        <button
          type="submit"
          class="pbtn is-main"
          :disabled="
            cookieBusy || (cookieMode === 'pick' ? !cookiePickedNickId : !cookieText.trim())
          "
        >
          <Loader2 v-if="cookieBusy" class="h-4 w-4 animate-spin" />
          <Cookie v-else class="h-4 w-4" />
          {{ cookieBusy ? 'Đang kiểm tra' : 'Đăng nhập' }}
        </button>
      </div>
    </form>
  </PageDialog>
</template>
