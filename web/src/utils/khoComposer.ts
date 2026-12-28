import { computed, reactive, ref, watch, type ComputedRef, type Ref } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { buildUploadedMediaUrl } from '@/config/firebase';
import { useInboxStore } from '@/stores/inbox';
import { useKhoStore } from '@/stores/kho';
import { useToastStore } from '@/stores/toast';
import type { MediaAttachment } from '@/types';
import { foldText } from '@/utils/listChips';
import { canTake, isVoice, khoText, SHARED, type KhoItem } from '@/utils/kho';
import { keepChatFile, storeVoice, voiceFromKho, type ChatFile } from '@/utils/khoSave';
import type { VoiceClip, VoiceFormat } from '@/utils/voice/clip';
import { needVoicePackage } from '@/utils/voice/ready';

/** Những gì ô nhắn tin của mỗi khung chat phải cho kho biết và làm giúp */
export interface KhoHost {
  /** Mã cuộc trò chuyện đang mở */
  chat: () => string;
  /** Mã kho của nick đang chat, xem khoKey */
  nick: () => string;
  /** Tên nền tảng */
  platform: string;
  /** Loại tệp gửi được: '' = mọi loại, null = chỉ gửi chữ */
  accept: string | null;
  voice: VoiceFormat;
  /** Chữ đang gõ */
  text: () => string;
  /** replace = thay cả ô nhắn, không thì nối vào sau */
  write: (item: KhoItem, replace: boolean) => void;
  staged: () => MediaAttachment[];
  stage: (files: MediaAttachment[]) => void;
  unstage: (id: string) => void;
  sendVoice: (clip: VoiceClip) => void;
  focus: () => void;
}

export interface KhoComposer {
  host: KhoHost;
  nick: ComputedRef<string>;
  /** Mẫu khớp với chữ /stk đang gõ */
  suggestions: ComputedRef<KhoItem[]>;
  /** Nội dung đang soạn lấy từ kho của những nick khác nào */
  borrowed: ComputedRef<string[]>;
  use: (item: KhoItem) => void;
  /** Thứ tự của ảnh trong các tệp chờ gửi, 0 = chưa chọn */
  order: (item: KhoItem) => number;
  /** Bấm lần nữa thì bỏ chọn */
  toggle: (item: KhoItem) => void;
  sending: Ref<string>;
  sendRecording: (item: KhoItem) => Promise<void>;
  saveMessage: (html: string, files: ChatFile[]) => void;
  saveVoice: (clip: VoiceClip) => void;
}

interface Loan {
  nick: string;
  files: string[];
  text: boolean;
}
/** Giữ theo cuộc trò chuyện vì chữ đang soạn cũng được giữ khi đổi qua lại */
const loans = reactive(new Map<string, Loan[]>());

const isSlash = (text: string): boolean => /^\s*\/\S*$/.test(text);

export function useKhoComposer(host: KhoHost): KhoComposer {
  const kho = useKhoStore();
  const inbox = useInboxStore();
  const auth = useAuthStore();
  const toast = useToastStore();
  const nick = computed(() => host.nick());
  const sending = ref('');
  const uploadUrl = (name: string): string => buildUploadedMediaUrl(name, auth.idToken || '');

  const suggestions = computed(() => {
    const text = host.text().trim();
    if (!isSlash(text)) return [];
    const needle = foldText(text.slice(1));
    return inbox.quickReplies
      .filter((q) => q.accountId === SHARED || q.accountId === nick.value)
      .filter((q) => host.accept !== null || khoText(q))
      .filter((q) => [q.shortcut, q.title].some((s) => foldText(s).includes(needle)))
      .sort(
        (a, b) =>
          Number(!foldText(a.shortcut).startsWith(needle)) -
          Number(!foldText(b.shortcut).startsWith(needle))
      );
  });

  const live = computed(() => {
    const staged = new Set(host.staged().map((f) => f.id));
    const typed = Boolean(host.text().trim());
    return (loans.get(host.chat()) || []).filter(
      (l) => (l.text && typed) || l.files.some((id) => staged.has(id))
    );
  });
  const borrowed = computed(() => [...new Set(live.value.map((l) => l.nick))]);
  // Gửi hoặc xoá hết rồi thì quên, để lần sau gõ chữ mới không báo nhầm
  watch(
    () => [host.chat(), live.value.length] as const,
    ([chat, count]) => count < (loans.get(chat)?.length || 0) && keep(chat, live.value),
    { flush: 'post' }
  );
  function keep(chat: string, list: Loan[]): void {
    if (list.length) loans.set(chat, list);
    else loans.delete(chat);
  }
  function note(item: KhoItem, files: MediaAttachment[], text: boolean): void {
    if (item.accountId === SHARED || item.accountId === nick.value) return;
    if (!files.length && !text) return;
    const loan = { nick: item.accountId, files: files.map((f) => f.id), text };
    loans.set(host.chat(), [...live.value, loan]);
  }

  function takeable(item: KhoItem): MediaAttachment[] {
    const all = item.attachments || [];
    const ok = all.filter((f) => canTake(f, host.accept));
    if (ok.length < all.length) {
      toast.info(
        host.accept === null
          ? `${host.platform} chỉ gửi được chữ nên không kèm ảnh, tệp`
          : `${host.platform} không gửi được loại tệp này`
      );
    }
    const there = new Set(host.staged().map((f) => f.id));
    return ok.filter((f) => !there.has(f.id)).map((f) => ({ ...f }));
  }

  function use(item: KhoItem): void {
    const files = takeable(item);
    const slash = isSlash(host.text());
    const text = Boolean(khoText(item));
    note(item, files, text);
    if (text || slash) host.write(item, slash || !host.text().trim());
    if (files.length) host.stage(files);
    host.focus();
  }

  const order = (item: KhoItem): number =>
    host.staged().findIndex((f) => f.id === item.attachments?.[0]?.id) + 1;
  function toggle(item: KhoItem): void {
    if (order(item)) return host.unstage(item.attachments![0].id);
    const files = takeable(item);
    note(item, files, false);
    if (files.length) host.stage(files);
  }

  async function sendRecording(item: KhoItem): Promise<void> {
    const file = item.attachments?.[0];
    if (!file || !isVoice(item) || sending.value) return;
    const chat = host.chat();
    sending.value = item.id;
    try {
      await needVoicePackage();
      const clip = await voiceFromKho(file, uploadUrl(file.filename), host.voice);
      // Trong lúc chờ mà sang khách khác thì thôi, khỏi gửi nhầm người
      if (host.chat() === chat) host.sendVoice(clip);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      sending.value = '';
    }
  }

  const saveMessage = (html: string, files: ChatFile[]): void =>
    kho.add({
      accountId: nick.value,
      content: html,
      load: files.map((f) => () => keepChatFile(f, uploadUrl)),
    });
  const saveVoice = (clip: VoiceClip): void =>
    kho.add({ accountId: nick.value, load: [() => storeVoice(clip)] });

  return {
    host,
    nick,
    suggestions,
    borrowed,
    use,
    order,
    toggle,
    sending,
    sendRecording,
    saveMessage,
    saveVoice,
  };
}
