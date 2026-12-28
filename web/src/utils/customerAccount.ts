import { dispatchWorkerCommand } from '@/utils/commands';
import { crmPlatformOf, type CrmTarget } from '@/utils/crmTarget';

/** Thông tin khách để trên tài khoản của họ. Rỗng = nền tảng không cho xem. */
export interface CustomerAccount {
  name: string;
  phone: string;
  birthday: string;
  bio: string;
}

export async function readCustomerAccount(who: CrmTarget): Promise<CustomerAccount> {
  const platform = crmPlatformOf(who.convId);
  const nameOnly = { name: who.chatTitle, phone: '', birthday: '', bio: '' };
  // Trang Facebook chỉ cho biết tên người nhắn, mà tên đó đã có sẵn
  if (platform === 'page') return nameOnly;
  try {
    const { account } = await dispatchWorkerCommand<{ account: CustomerAccount }>(
      'read_customer_account',
      { platform, accountId: who.accountId, chatId: who.chatId },
      undefined,
      20_000
    );
    return { ...account, name: account.name || who.chatTitle };
  } catch (err) {
    const { message } = err as Error;
    throw new Error(
      message.includes('không được hỗ trợ')
        ? 'Cần cài gói mới trên điện thoại để lấy thông tin từ tài khoản khách.'
        : message
    );
  }
}
