import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { WorkerOutdatedError, type FacebookPersonalProxyInput } from '@/utils/facebookApi';
import type { MessengerState } from '@/utils/messengerApi';
import { createPersonalChat } from '@/utils/personalChat';
import {
  createSocialApi,
  SOCIALS,
  type SocialAccount,
  type SocialId,
  type SocialLogin,
  type SocialPerson,
} from '@/utils/socialApi';

/** Nick và tin nhắn của Instagram, Threads hoặc WhatsApp. */
const define = (platform: SocialId) =>
  defineStore(platform, () => {
    const api = createSocialApi(platform);
    const info = SOCIALS[platform];
    const accounts = ref<SocialAccount[]>([]);
    const accountsState = ref<'idle' | 'loading' | 'ready' | 'outdated' | 'error'>('idle');
    const accountsError = ref('');
    const reconnecting = ref('');
    /** Tăng khi đăng xuất, để việc đang chờ không ghi dữ liệu trở lại */
    let session = 0;
    let phases = '';

    const chat = createPersonalChat<MessengerState>({
      api: api.chat,
      stickers: platform,
      service: info.name,
      nickName: (id) => {
        const a = accounts.value.find((x) => x.id === id);
        return a?.note || a?.name || `Nick ${info.name}`;
      },
      path: `/${platform}/chat`,
      alertTag: info.alertTag,
      tooBig: `${info.name} chỉ nhận tệp tối đa 25 MB`,
      // Threads không giữ tin trên điện thoại, mỗi cuộc là một lần hỏi máy chủ
      autoWarm: () => platform !== 'threads',
      // Chưa rõ Threads nhận tag trong nhóm chat thế nào nên không mở
      canTag: platform !== 'threads',
      // Thêm, xóa nick hoặc nick vừa nối được: tải lại tên và ảnh
      onEvents: ({ states }) => {
        const next = JSON.stringify(Object.entries(states).map(([id, s]) => [id, s.phase]));
        if (next === phases) return;
        phases = next;
        void loadAccounts();
      },
    });

    async function loadAccounts(): Promise<void> {
      const at = session;
      if (accountsState.value !== 'ready') accountsState.value = 'loading';
      try {
        const list = await api.list();
        if (at !== session) return;
        accounts.value = list;
        accountsState.value = 'ready';
        accountsError.value = '';
      } catch (err) {
        if (at !== session) return;
        accountsState.value = err instanceof WorkerOutdatedError ? 'outdated' : 'error';
        accountsError.value = (err as Error).message;
      }
    }

    function put(acc: SocialAccount): void {
      const at = accounts.value.findIndex((a) => a.id === acc.id);
      if (at >= 0) accounts.value[at] = acc;
      else accounts.value.push(acc);
    }

    async function login(input: SocialLogin): Promise<SocialAccount> {
      const at = session;
      const acc = await api.login(input);
      if (at === session) {
        put(acc);
        chat.nudge();
      }
      return acc;
    }

    /** Nick vừa liên kết xong bằng mã QR hoặc mã 8 ký tự */
    function linked(acc: SocialAccount): void {
      put(acc);
      chat.nudge();
    }

    async function update(
      id: string,
      patch: { note?: string; proxy?: FacebookPersonalProxyInput | null }
    ): Promise<void> {
      const at = session;
      const acc = await api.update(id, patch);
      if (at === session) put(acc);
    }

    async function removeAccount(id: string): Promise<void> {
      await api.remove(id);
      accounts.value = accounts.value.filter((a) => a.id !== id);
      chat.nudge();
    }

    /** Nick không nhận được tin và phải tự tay xử lý */
    const troubles = computed(() =>
      chat.enabledIds.value
        .filter((id) => ['logged_out', 'error'].includes(chat.states.value[id].phase))
        .map((id) => ({
          id,
          name: chat.nickName(id),
          error: chat.states.value[id].error,
          expired: chat.states.value[id].phase === 'logged_out',
        }))
    );

    async function reconnect(id: string): Promise<void> {
      reconnecting.value = id;
      try {
        await api.reconnect(id);
      } finally {
        reconnecting.value = '';
        chat.nudge();
      }
    }

    /** Mở cuộc trò chuyện với một người vừa tìm thấy, kể cả khi chưa nhắn lần nào */
    async function openPerson(account: string, person: SocialPerson): Promise<void> {
      const res = await api.open(account, person.id);
      await chat.openNew(account, {
        chat: res.chat,
        name: res.name || person.name || person.username,
        avatar: person.avatar,
      });
    }

    function stop(): void {
      session++;
      chat.stop();
      phases = '';
      accounts.value = [];
      accountsState.value = 'idle';
      accountsError.value = '';
    }

    return {
      ...chat,
      accounts,
      accountsState,
      accountsError,
      loadAccounts,
      login,
      linked,
      update,
      removeAccount,
      troubles,
      reconnecting,
      reconnect,
      find: api.find,
      openPerson,
      stop,
    };
  });

const stores = {
  instagram: define('instagram'),
  threads: define('threads'),
  whatsapp: define('whatsapp'),
};
export const useSocialStore = (id: SocialId) => stores[id]();
