import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { callWorker, WorkerOutdatedError } from '@/utils/facebookApi';
import {
  pcBrowserApi,
  PcBrowserAuthError,
  PcBrowserOfflineError,
  type PcBrowserConnectionConfig,
  type PcRemoteAccess,
} from '@/utils/pcBrowserApi';

/**
 * Địa chỉ và mã của máy tính, cất trên điện thoại để máy nào đăng nhập web cũng tự nối.
 * Không cất trong Firebase: ở đó tài khoản nào đăng nhập được cũng đọc được.
 */
export interface SharedPc extends PcBrowserConnectionConfig {
  name: string;
  account: string;
  updatedAt: number;
}

const RETRY_MS = 30_000;

export const useSharedPcStore = defineStore('sharedPc', () => {
  const pc = ref<SharedPc | null>(null);
  /** old = điện thoại chưa có phần này, down = chưa hỏi được điện thoại */
  const phone = ref<'idle' | 'ready' | 'old' | 'down'>('idle');
  /** Máy tính đang nối tự báo địa chỉ của nó, old = chương trình trên máy còn bản cũ */
  const access = ref<PcRemoteAccess | 'old' | null>(null);
  const here = ref<PcBrowserConnectionConfig | null>(null);

  let asked = 0;
  let loading: Promise<SharedPc | null> | null = null;
  let checked = '';
  let checkedAt = 0;

  /** Đọc rồi thì thôi, chưa được thì nửa phút mới hỏi lại */
  function load(force = false): Promise<SharedPc | null> {
    if (loading) return loading;
    if (!force && Date.now() - asked < RETRY_MS) return Promise.resolve(pc.value);
    asked = Date.now();
    loading = callWorker<{ pc: SharedPc | null }>('shared-pc', undefined, 12_000)
      .then((r) => {
        pc.value = r.pc;
        phone.value = 'ready';
        return r.pc;
      })
      .catch((err) => {
        phone.value = err instanceof WorkerOutdatedError ? 'old' : 'down';
        return pc.value;
      })
      .finally(() => (loading = null));
    return loading;
  }

  async function save(): Promise<void> {
    const a = access.value;
    if (!here.value || !a || a === 'old' || a.state !== 'ready') return;
    const res = await callWorker<{ pc: SharedPc }>('shared-pc', {
      url: a.url,
      token: here.value.token,
      name: a.name,
      account: a.account,
    });
    pc.value = res.pc;
    phone.value = 'ready';
  }

  /** Đang nối được với một máy tính: ghi địa chỉ và mã của nó cho thiết bị khác dùng */
  async function learn(conn: PcBrowserConnectionConfig): Promise<void> {
    const mark = `${conn.url} ${conn.token}`;
    if (checked === mark || Date.now() - checkedAt < RETRY_MS) return;
    checkedAt = Date.now();
    here.value = { ...conn };
    try {
      access.value = await pcBrowserApi.access(conn);
    } catch (err) {
      if (err instanceof PcBrowserOfflineError || err instanceof PcBrowserAuthError) return;
      access.value = 'old';
      return;
    }
    const a = access.value;
    if (a.state !== 'ready') return;
    await load(true);
    if (phone.value !== 'ready') return;
    const old = pc.value;
    const same =
      old?.url === a.url &&
      old.token === conn.token &&
      old.name === a.name &&
      old.account === a.account;
    // Đã lưu một máy tính khác thì để người dùng tự bấm đổi
    if (!same && (!old || old.url === a.url)) {
      try {
        await save();
      } catch {
        return;
      }
    }
    checked = mark;
  }

  /** Thứ hiện ra để chép: bản đã lưu, chưa lưu được thì lấy của máy đang nối */
  const shown = computed<SharedPc | null>(() => {
    if (pc.value) return pc.value;
    const a = access.value;
    if (!here.value || !a || a === 'old' || a.state !== 'ready') return null;
    return { url: a.url, token: here.value.token, name: a.name, account: a.account, updatedAt: 0 };
  });
  /** Máy đang nối là một máy khác với máy đã lưu */
  const another = computed(() => {
    const a = access.value;
    return pc.value && a && a !== 'old' && a.state === 'ready' && a.url !== pc.value.url
      ? a.name
      : '';
  });

  return { pc, phone, access, shown, another, load, save, learn };
});
