<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { AlertTriangle, CheckCircle2, Globe, Loader2, Upload } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import SwitchToggle from '@/components/page/SwitchToggle.vue';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import type { PcBrowserProfile } from '@/utils/pcBrowserApi';

/** Đẩy cookie mới nhất từ hồ sơ Trình duyệt ảo PC ngược về mục Nick Facebook trên điện thoại. */
const props = defineProps<{
  profile: PcBrowserProfile;
}>();
const emit = defineEmits<{ close: [] }>();

const fbPersonal = useFacebookPersonalStore();
const store = usePcBrowserStore();
const toast = useToastStore();

const busy = ref(false);
const error = ref('');

onMounted(() => {
  void fbPersonal.load(fbPersonal.loadState === 'ready');
});

const matchedNick = computed(() => {
  if (!props.profile.fbUid) return null;
  return fbPersonal.accounts.find((a) => a.uid === props.profile.fbUid) || null;
});

/** Mặc định bật chép proxy nếu hồ sơ PC có proxy và nick FB đích chưa có proxy */
const copyProxy = ref(false);
watch(
  [() => props.profile.proxyEnabled, matchedNick],
  ([pcHasProxy, nick]) => {
    copyProxy.value = Boolean(pcHasProxy && (!nick || !nick.proxyEnabled));
  },
  { immediate: true }
);

async function pushToPhone(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    let exported;
    try {
      exported = await store.exportCookies(props.profile.id);
    } catch (err) {
      const msg = (err as Error).message || '';
      if (/Không tìm thấy đường dẫn API|404/i.test(msg)) {
        throw new Error(
          'Trạm PC trên máy tính đang chạy phiên bản cũ. Hãy khởi động lại Trạm trình duyệt ảo (bat-trinh-duyet-ao.bat) rồi thử lại.'
        );
      }
      throw err;
    }

    const targetNick =
      fbPersonal.accounts.find((a) => a.uid === exported.uid) || matchedNick.value;

    const res = await fbPersonal.login({
      mode: 'cookie',
      cookie: exported.cookie,
      ...(targetNick ? { accountId: targetNick.id } : {}),
      ...(copyProxy.value && exported.proxy ? { proxy: exported.proxy } : {}),
      ...(!targetNick
        ? { note: exported.note || `Đồng bộ từ Trình duyệt ảo (${props.profile.name})` }
        : {}),
    });

    const label = res.account.name || res.account.uid;
    toast.success(
      res.updated
        ? `Đã cập nhật cookie mới cho nick "${label}" trên điện thoại`
        : `Đã thêm nick Facebook "${label}" lên điện thoại`
    );
    emit('close');
  } catch (err) {
    error.value = (err as Error).message || 'Không đồng bộ được cookie lên điện thoại.';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <PageDialog
    title="Đẩy cookie về Nick Facebook (điện thoại)"
    :sub="`Từ hồ sơ ${profile.name}${profile.fbUid ? ` · UID ${profile.fbUid}` : ''}`"
    @close="!busy && emit('close')"
  >
    <div class="space-y-3.5 text-sm">
      <div class="rounded-xl bg-[#0e1621] p-3 text-xs text-slate-300 space-y-1.5">
        <p v-if="matchedNick" class="flex items-center gap-1.5 text-emerald-300 font-semibold">
          <CheckCircle2 class="h-4 w-4 shrink-0" />
          Đã khớp nick "{{ matchedNick.name }}" (UID {{ matchedNick.uid }}) — sẽ cập nhật cookie mới
        </p>
        <p v-else-if="profile.fbUid" class="font-semibold text-sky-200">
          Chưa có UID {{ profile.fbUid }} trên điện thoại — sẽ tự thêm thành Nick Facebook mới
        </p>
        <p v-else class="text-[#93a3b4]">
          Hệ thống sẽ đọc trực tiếp UID & cookie Facebook trong hồ sơ này; nếu UID đã có trên điện
          thoại sẽ tự cập nhật lại phiên.
        </p>

        <p v-if="profile.status === 'manual'" class="text-sky-200/90">
          Cửa sổ trình duyệt đang mở — có thể đẩy ngay sau khi anh đăng nhập hoặc giải checkpoint
          xong mà không cần đóng cửa sổ.
        </p>
      </div>

      <div
        v-if="profile.proxyEnabled"
        class="flex items-center justify-between gap-3 rounded-xl bg-[#0e1621] p-3"
      >
        <div class="min-w-0 flex-1">
          <p class="flex items-center gap-1.5 text-[13px] font-semibold text-white">
            <Globe class="h-4 w-4 text-sky-300" />
            Chép kèm Proxy của hồ sơ PC sang nick FB
          </p>
          <p class="mt-0.5 text-xs text-[#93a3b4]">
            {{ profile.proxyName ? `${profile.proxyName} (${profile.proxySummary})` : profile.proxySummary }}
            <span v-if="matchedNick?.proxyEnabled" class="text-amber-300">
              · Nick trên điện thoại đang dùng proxy {{ matchedNick.proxySummary }}
            </span>
          </p>
        </div>
        <SwitchToggle v-model="copyProxy" label="Chép kèm Proxy sang nick FB" :disabled="busy" />
      </div>

      <p
        v-if="profile.status === 'checkpoint'"
        class="flex items-start gap-2 rounded-xl bg-amber-500/10 p-3 text-xs text-amber-200"
      >
        <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
        <span>Hồ sơ đang ở trạng thái Checkpoint. Hãy bấm <strong>Mở trình duyệt</strong> xử lý xác minh xong rồi hãy đẩy cookie về điện thoại.</span>
      </p>

      <p v-if="error" role="alert" class="rounded-xl bg-rose-500/12 p-3 text-xs text-rose-200">
        {{ error }}
      </p>
    </div>

    <template #foot>
      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" :disabled="busy" @click="emit('close')">Hủy</button>
        <button type="button" class="pbtn is-main" :disabled="busy" @click="pushToPhone">
          <Loader2 v-if="busy" class="h-4 w-4 animate-spin" />
          <Upload v-else class="h-4 w-4" />
          {{ busy ? 'Đang trích & xác thực...' : 'Đẩy cookie về điện thoại' }}
        </button>
      </div>
    </template>
  </PageDialog>
</template>
