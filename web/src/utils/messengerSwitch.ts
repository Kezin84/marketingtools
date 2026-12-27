import { useConfirmStore } from '@/stores/confirm';
import { useMessengerStore } from '@/stores/messenger';
import { useToastStore } from '@/stores/toast';

/** Bật, tắt nhận tin nhắn của nick Facebook cá nhân, có hỏi lại trước khi làm. */
export function useMessengerSwitch() {
  const messenger = useMessengerStore();
  const confirm = useConfirmStore();
  const toast = useToastStore();

  async function enable(id: string): Promise<void> {
    if (messenger.busy[id]) return;
    if (!messenger.states[id]) {
      const ok = await confirm.ask({
        title: `Bật tin nhắn cho ${messenger.nickName(id)}?`,
        message:
          'Facebook không cho phép dùng công cụ ngoài với nick cá nhân, nên nick có thể bị bắt xác minh hoặc khoá. Nên thử bằng nick phụ trước. Facebook sẽ thấy thêm một thiết bị đăng nhập. Tin nhắn được lưu trên điện thoại chạy worker.',
        confirmText: 'Bật tin nhắn',
      });
      if (!ok) return;
    }
    try {
      const { needPin } = await messenger.enable(id);
      toast.success('Đã bật tin nhắn, đang tải các cuộc trò chuyện');
      if (needPin) messenger.pinFor = id;
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function disable(id: string): Promise<void> {
    const ok = await confirm.ask({
      title: `Tắt tin nhắn của ${messenger.nickName(id)}?`,
      message:
        'Tin đã lưu trên điện thoại chạy worker sẽ bị xoá. Tin nhắn trên Facebook vẫn còn nguyên.',
      confirmText: 'Tắt và xoá',
      variant: 'danger',
    });
    if (!ok) return;
    messenger.pinFor = '';
    try {
      await messenger.disable(id);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return { enable, disable };
}
