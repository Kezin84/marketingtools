import { ref } from 'vue';
import { useAiReplyStore } from '@/stores/aiReply';
import { useConfirmStore } from '@/stores/confirm';
import { useToastStore } from '@/stores/toast';
import type { AiAccount, AiMode } from '@/utils/aiApi';

export const AI_MODE_LABEL: Record<AiMode, string> = {
  off: 'Đang tắt',
  draft: 'Chờ duyệt',
  auto: 'Tự gửi',
};

/** Đổi cách AI trả lời của một hoặc nhiều nick, chuyển sang tự gửi thì hỏi lại trước. */
export function useAiMode() {
  const ai = useAiReplyStore();
  const confirm = useConfirmStore();
  const toast = useToastStore();
  const saving = ref(false);

  async function setMode(accounts: AiAccount[], mode: AiMode): Promise<boolean> {
    const change = accounts.filter((a) => a.mode !== mode);
    if (saving.value || change.length === 0) return false;
    if (mode === 'auto') {
      const ok = await confirm.ask({
        title:
          change.length === 1
            ? `Cho AI tự gửi bằng nick ${change[0]!.name}?`
            : `Cho AI tự gửi bằng ${change.length} nick?`,
        message: change.some((a) => a.noReview)
          ? 'AI trả lời khách ngay, bạn không xem trước. Có nick đang bật "Không cần duyệt" nên câu AI không chắc cũng được gửi luôn.'
          : 'AI trả lời khách ngay, bạn không xem trước. Câu nào nó không chắc sẽ báo bạn.',
        detail: 'Nên dùng Chờ duyệt vài ngày, thấy trả lời đúng rồi hãy cho tự gửi.',
        confirmText: 'Cho tự gửi',
        variant: 'warning',
      });
      if (!ok) return false;
    }
    saving.value = true;
    try {
      await ai.setMode(
        change.map((a) => a.key),
        mode
      );
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      saving.value = false;
    }
  }
  return { saving, setMode };
}
