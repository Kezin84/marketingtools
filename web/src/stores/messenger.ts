import { defineStore } from 'pinia';
import { ref } from 'vue';
import { useFacebookPersonalStore } from '@/stores/facebookPersonal';
import { messengerApi, type MessengerPinResult, type MessengerState } from '@/utils/messengerApi';
import { createPersonalChat, type PersonalChatRow } from '@/utils/personalChat';

export type MessengerRow = PersonalChatRow;

/** Tin nhắn Messenger của các nick cá nhân. */
export const useMessengerStore = defineStore('messenger', () => {
  const personal = useFacebookPersonalStore();
  /** Nick đang mở ô nhập mã PIN */
  const pinFor = ref('');
  /** Nick đang bật, tắt hoặc gửi mã PIN */
  const busy = ref<Record<string, boolean>>({});

  const chat = createPersonalChat<MessengerState>({
    api: {
      ...messengerApi,
      react: (account, _chat, message, emoji) => messengerApi.react(account, message, emoji),
      remove: (account, _chat, message, scope) =>
        messengerApi.remove(account, message, scope === 'all'),
    },
    nickName: (id) => {
      const a = personal.accounts.find((x) => x.id === id);
      return a?.note || a?.name || 'Nick Facebook';
    },
    path: '/facebook',
    alertTag: 'fbm',
    tooBig: 'Facebook chỉ nhận tệp tối đa 25 MB',
  });

  async function withBusy<T>(id: string, fn: () => Promise<T>): Promise<T> {
    busy.value = { ...busy.value, [id]: true };
    try {
      return await fn();
    } finally {
      busy.value = { ...busy.value, [id]: false };
      void personal.load(true);
      chat.nudge();
    }
  }
  const enable = (id: string): Promise<{ needPin: boolean }> =>
    withBusy(id, () => messengerApi.enable(id));
  const submitPin = (id: string, pin: string): Promise<MessengerPinResult> =>
    withBusy(id, () => messengerApi.pin(id, pin));
  const disable = (id: string): Promise<null> => withBusy(id, () => messengerApi.disable(id));

  function stop(): void {
    chat.stop();
    pinFor.value = '';
  }

  return { ...chat, pinFor, busy, enable, submitPin, disable, stop };
});
