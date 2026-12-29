import { useConfirmStore } from '@/stores/confirm';
import { useMessengerStore } from '@/stores/messenger';

/** Khoá localStorage dùng chung cho xác nhận rủi ro khoá nick của cả hai luồng Bình luận dạo */
const RISK_KEY = 'telehub_roam_comment_ok';

/** Hỏi xác nhận rủi ro khoá nick cho những nick chưa từng xác nhận */
export async function confirmRoamRisk(nickIds: string[]): Promise<boolean> {
  const ok = (localStorage.getItem(RISK_KEY) || '').split(',').filter(Boolean);
  const fresh = [...new Set(nickIds.filter(Boolean))].filter((id) => !ok.includes(id));
  if (!fresh.length) return true;

  const confirm = useConfirmStore();
  const messenger = useMessengerStore();
  const who = fresh.length > 1 ? `${fresh.length} nick` : `nick ${messenger.nickName(fresh[0]!)}`;
  const agreed = await confirm.ask({
    title: `Tự tương tác bằng ${who}?`,
    message:
      'Facebook không cho phép công cụ tự bình luận hoặc thả cảm xúc bằng nick cá nhân. Chạy nhiều hoặc lặp lại dễ bị chặn tương tác hoặc khoá nick, mất luôn tin nhắn và quyền trên các Trang của nick đó.',
    detail: 'Lần đầu nên thử với nhóm của chính bạn và giữ giới hạn ngày thấp.',
    confirmText: 'Tôi hiểu, cứ chạy',
    variant: 'danger',
  });
  if (!agreed) return false;
  localStorage.setItem(RISK_KEY, [...ok, ...fresh].join(','));
  return true;
}
