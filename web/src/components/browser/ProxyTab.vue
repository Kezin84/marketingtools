<script setup lang="ts">
import { ref } from 'vue';
import { Check, Globe, ListPlus, Loader2, Network, Pencil, Plus, Trash2 } from 'lucide-vue-next';
import PageDialog from '@/components/page/PageDialog.vue';
import { useConfirmStore } from '@/stores/confirm';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import type { PcProxyPoolItem, PcProxyType } from '@/utils/pcBrowserApi';
import { parseQuickProxy } from '@/utils/proxyForm';
import { formatRelativeTime } from '@/utils/time';

/** Kho proxy dùng chung cho các hồ sơ. */
const store = usePcBrowserStore();
const confirmModal = useConfirmStore();
const toast = useToastStore();

const poolDialogOpen = ref(false);
const poolEditId = ref('');
const poolName = ref('');
const poolQuick = ref('');
const poolType = ref<PcProxyType>('http');
const poolHost = ref('');
const poolPort = ref('');
const poolUser = ref('');
const poolPass = ref('');
const poolHadAuth = ref(false);
const poolNote = ref('');
const poolSaving = ref(false);
const poolErr = ref('');
const testingPoolId = ref('');

function openAddPoolProxy(): void {
  poolEditId.value = '';
  poolName.value = '';
  poolQuick.value = '';
  poolType.value = 'http';
  poolHost.value = '';
  poolPort.value = '';
  poolUser.value = '';
  poolPass.value = '';
  poolHadAuth.value = false;
  poolNote.value = '';
  poolErr.value = '';
  poolDialogOpen.value = true;
}

function openEditPoolProxy(px: PcProxyPoolItem): void {
  poolEditId.value = px.id;
  poolName.value = px.name;
  poolQuick.value = '';
  poolType.value = px.type;
  poolHost.value = px.host;
  poolPort.value = String(px.port);
  poolUser.value = px.username || '';
  poolPass.value = '';
  poolHadAuth.value = px.hasAuth;
  poolNote.value = px.note || '';
  poolErr.value = '';
  poolDialogOpen.value = true;
}

function applyPoolQuick(): void {
  const parsed = parseQuickProxy(poolQuick.value, poolType.value);
  if (!parsed) return;
  poolType.value = parsed.type;
  poolHost.value = parsed.host;
  poolPort.value = parsed.port;
  poolUser.value = parsed.username;
  poolPass.value = parsed.password;
}

async function savePoolProxy(): Promise<void> {
  poolErr.value = '';
  const host = poolHost.value.trim();
  const port = Number(poolPort.value);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    poolErr.value = 'Nhập đúng địa chỉ và cổng proxy.';
    return;
  }
  poolSaving.value = true;
  try {
    if (poolEditId.value) {
      await store.updateProxy(poolEditId.value, {
        name: poolName.value.trim(),
        type: poolType.value,
        host,
        port,
        username: poolUser.value.trim(),
        ...(poolPass.value ? { password: poolPass.value } : {}),
        note: poolNote.value.trim(),
      });
      toast.success('Đã cập nhật proxy');
    } else {
      await store.createProxy({
        name: poolName.value.trim() || `${host}:${port}`,
        type: poolType.value,
        host,
        port,
        username: poolUser.value.trim() || undefined,
        password: poolPass.value || undefined,
        note: poolNote.value.trim() || undefined,
      });
      toast.success('Đã thêm proxy');
    }
    poolDialogOpen.value = false;
  } catch (err) {
    poolErr.value = (err as Error).message;
  } finally {
    poolSaving.value = false;
  }
}

async function testSavedPoolProxy(px: PcProxyPoolItem): Promise<void> {
  testingPoolId.value = px.id;
  try {
    const res = await store.testPoolProxy(px.id);
    toast.success(
      `${px.name}: IP ${res.ip}${res.country ? ` (${res.country})` : ''}, ${res.latencyMs}ms`
    );
  } catch (err) {
    toast.error(`${px.name}: ${(err as Error).message}`);
  } finally {
    testingPoolId.value = '';
  }
}

async function removePoolProxy(px: PcProxyPoolItem): Promise<void> {
  const ok = await confirmModal.ask({
    title: `Xoá proxy "${px.name}"?`,
    message:
      px.assignedCount > 0
        ? `Proxy này đang gắn cho ${px.assignedCount} hồ sơ. Xoá đi thì các hồ sơ đó dùng mạng của PC.`
        : 'Proxy này chưa gắn vào hồ sơ nào.',
    confirmText: 'Xoá proxy',
    variant: 'danger',
  });
  if (!ok) return;
  try {
    await store.deleteProxy(px.id);
    toast.success(`Đã xoá proxy "${px.name}"`);
  } catch (err) {
    toast.error((err as Error).message);
  }
}

// Nhập nhiều proxy cùng lúc
const bulkOpen = ref(false);
const bulkText = ref('');
const bulkType = ref<PcProxyType>('http');
const bulkBusy = ref(false);
const bulkErr = ref('');

async function submitBulkProxies(): Promise<void> {
  if (!bulkText.value.trim()) {
    bulkErr.value = 'Hãy dán ít nhất 1 dòng proxy.';
    return;
  }
  bulkBusy.value = true;
  bulkErr.value = '';
  try {
    const res = await store.bulkCreateProxies(bulkText.value, bulkType.value);
    if (res.addedCount > 0) {
      toast.success(
        `Đã nhập ${res.addedCount} proxy vào kho${res.invalidLines ? ` (bỏ qua ${res.invalidLines} dòng sai định dạng)` : ''}`
      );
      bulkOpen.value = false;
      bulkText.value = '';
    } else {
      bulkErr.value =
        'Không đọc được dòng proxy hợp lệ nào. Hãy kiểm tra định dạng host:port:user:pass.';
    }
  } catch (err) {
    bulkErr.value = (err as Error).message;
  } finally {
    bulkBusy.value = false;
  }
}
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto px-3 py-4 lg:px-4">
    <div class="space-y-3">
      <div class="pcard flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-[15px] font-bold text-white">Kho proxy</h2>
          <p class="mt-0.5 text-xs text-[#93a3b4]">Proxy lưu ở đây để chọn nhanh cho từng hồ sơ.</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="pbtn"
            @click="
              bulkErr = '';
              bulkOpen = true;
            "
          >
            <ListPlus class="h-4 w-4" />
            Dán nhiều proxy
          </button>
          <button type="button" class="pbtn is-main" @click="openAddPoolProxy">
            <Plus class="h-4 w-4" />
            Thêm proxy
          </button>
        </div>
      </div>

      <div v-if="store.proxies.length === 0" class="pcard py-10 text-center">
        <Network class="mx-auto h-10 w-10 text-slate-500" />
        <h3 class="mt-3 text-[15px] font-bold text-white">Kho proxy đang trống</h3>
        <p class="mx-auto mt-1 max-w-md text-[13.5px] text-[#93a3b4]">
          Chạy một hai nick bằng mạng nhà thì chưa cần proxy. Từ ba nick trở lên nên mỗi nick một
          proxy riêng.
        </p>
      </div>

      <div v-else class="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <article v-for="px in store.proxies" :key="px.id" class="pcard">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-[15px] font-bold text-white">{{ px.name }}</h3>
                <span
                  class="rounded-md bg-white/8 px-2 py-0.5 text-[11.5px] font-semibold text-sky-200 uppercase"
                >
                  {{ px.type }}
                </span>
                <span
                  class="rounded-full px-2.5 py-0.5 text-xs font-semibold"
                  :class="
                    px.assignedCount === 0
                      ? 'bg-white/8 text-slate-300'
                      : px.assignedCount === 1
                        ? 'bg-emerald-500/20 text-[#7ee0a0]'
                        : 'bg-amber-500/20 text-[#ffc857]'
                  "
                >
                  Đang gắn {{ px.assignedCount }} hồ sơ
                </span>
              </div>

              <p class="font-mono text-xs text-[#b7c4d1]">{{ px.summary }}</p>
              <p v-if="px.note" class="text-xs text-[#93a3b4]">{{ px.note }}</p>

              <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span v-if="px.lastIp && !px.lastError" class="text-[#7ee0a0]">
                  Vào được, IP {{ px.lastIp
                  }}<template v-if="px.lastCountry">, {{ px.lastCountry }}</template
                  >, {{ px.lastLatencyMs }}ms
                </span>
                <span v-else-if="px.lastError" class="text-[#ffb4a8]">
                  {{ px.lastError }}
                </span>
                <span v-if="px.lastCheckedAt" class="text-[#7f8fa0]">
                  Kiểm tra {{ formatRelativeTime(px.lastCheckedAt) }}
                </span>
              </div>
            </div>

            <div class="flex items-center gap-1.5">
              <button
                type="button"
                class="pbtn"
                :disabled="testingPoolId === px.id"
                @click="testSavedPoolProxy(px)"
              >
                <Loader2 v-if="testingPoolId === px.id" class="h-4 w-4 animate-spin" />
                <Globe v-else class="h-4 w-4" />
                Thử lại
              </button>
              <button
                type="button"
                class="icon-btn"
                title="Sửa proxy"
                aria-label="Sửa proxy"
                @click="openEditPoolProxy(px)"
              >
                <Pencil class="h-4 w-4" />
              </button>
              <button
                type="button"
                class="icon-btn text-[#ffb4a8]"
                title="Xoá proxy"
                aria-label="Xoá proxy"
                @click="removePoolProxy(px)"
              >
                <Trash2 class="h-4 w-4" />
              </button>
            </div>
          </div>
        </article>
      </div>
    </div>
  </div>

  <PageDialog
    v-if="poolDialogOpen"
    :title="poolEditId ? 'Sửa proxy' : 'Thêm proxy'"
    wide
    @close="poolDialogOpen = false"
  >
    <form class="space-y-3.5" @submit.prevent="savePoolProxy">
      <div>
        <label class="block text-xs text-[#93a3b4]" for="pl-name"
          >Tên gợi nhớ (VD: Viettel HCM #1)</label
        >
        <input
          id="pl-name"
          v-model="poolName"
          type="text"
          placeholder="Để trống tự lấy theo IP:cổng"
          class="field mt-1"
        />
      </div>
      <div>
        <label class="block text-xs text-[#93a3b4]" for="pl-quick">Dán nhanh cả chuỗi</label>
        <input
          id="pl-quick"
          v-model="poolQuick"
          type="text"
          spellcheck="false"
          placeholder="103.12.34.56:8080:user:pass hoặc socks5://user:pass@host:port"
          class="field mt-1"
          @input="applyPoolQuick"
        />
      </div>
      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div class="sm:col-span-3">
          <label class="block text-xs text-[#93a3b4]" for="pl-type">Loại</label>
          <select id="pl-type" v-model="poolType" class="field mt-1">
            <option value="http">HTTP</option>
            <option value="https">HTTPS</option>
            <option value="socks5">SOCKS5</option>
          </select>
        </div>
        <div class="sm:col-span-6">
          <label class="block text-xs text-[#93a3b4]" for="pl-host">Địa chỉ</label>
          <input
            id="pl-host"
            v-model="poolHost"
            type="text"
            spellcheck="false"
            placeholder="103.12.34.56"
            class="field mt-1"
          />
        </div>
        <div class="sm:col-span-3">
          <label class="block text-xs text-[#93a3b4]" for="pl-port">Cổng</label>
          <input
            id="pl-port"
            v-model="poolPort"
            type="text"
            inputmode="numeric"
            placeholder="8080"
            class="field mt-1"
          />
        </div>
      </div>
      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div>
          <label class="block text-xs text-[#93a3b4]" for="pl-user">Tên (nếu có)</label>
          <input
            id="pl-user"
            v-model="poolUser"
            type="text"
            spellcheck="false"
            class="field mt-1"
          />
        </div>
        <div>
          <label class="block text-xs text-[#93a3b4]" for="pl-pass">Mật khẩu (nếu có)</label>
          <input
            id="pl-pass"
            v-model="poolPass"
            type="password"
            autocomplete="new-password"
            :placeholder="poolHadAuth ? 'Giữ nguyên nếu để trống' : '••••••'"
            class="field mt-1"
          />
        </div>
      </div>
      <div>
        <label class="block text-xs text-[#93a3b4]" for="pl-note"
          >Ghi chú (nhà mạng / ngày hết hạn)</label
        >
        <input
          id="pl-note"
          v-model="poolNote"
          type="text"
          placeholder="VD: Hết hạn 30/01"
          class="field mt-1"
        />
      </div>
      <p v-if="poolErr" class="text-xs text-[#ffb4a8]">{{ poolErr }}</p>
      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" @click="poolDialogOpen = false">Huỷ</button>
        <button type="submit" class="pbtn is-main" :disabled="poolSaving">
          <Loader2 v-if="poolSaving" class="h-4 w-4 animate-spin" />
          <Check v-else class="h-4 w-4" />
          {{ poolEditId ? 'Lưu' : 'Thêm' }}
        </button>
      </div>
    </form>
  </PageDialog>

  <PageDialog
    v-if="bulkOpen"
    title="Dán nhiều proxy"
    sub="Mỗi dòng một proxy, muốn đặt tên thì ghi tên rồi dấu | ở đầu dòng"
    wide
    @close="bulkOpen = false"
  >
    <form class="space-y-3.5" @submit.prevent="submitBulkProxies">
      <div>
        <label class="block text-xs text-[#93a3b4]" for="bk-type"
          >Loại proxy, khi dòng không ghi sẵn</label
        >
        <select id="bk-type" v-model="bulkType" class="field mt-1 w-40">
          <option value="http">HTTP</option>
          <option value="https">HTTPS</option>
          <option value="socks5">SOCKS5</option>
        </select>
      </div>
      <div>
        <label class="block text-xs text-[#93a3b4]" for="bk-text">Danh sách proxy</label>
        <textarea
          id="bk-text"
          v-model="bulkText"
          rows="6"
          spellcheck="false"
          placeholder="Viettel HCM 1 | 103.12.34.56:8080:user:pass&#10;socks5://user:pass@103.12.34.57:1080&#10;103.12.34.58:8080"
          class="field mt-1 font-mono text-xs"
        />
      </div>
      <p v-if="bulkErr" class="text-xs text-[#ffb4a8]">{{ bulkErr }}</p>
      <div class="flex justify-end gap-2">
        <button type="button" class="pbtn" @click="bulkOpen = false">Huỷ</button>
        <button type="submit" class="pbtn is-main" :disabled="bulkBusy || !bulkText.trim()">
          <Loader2 v-if="bulkBusy" class="h-4 w-4 animate-spin" />
          <ListPlus v-else class="h-4 w-4" />
          Thêm vào kho
        </button>
      </div>
    </form>
  </PageDialog>
</template>
