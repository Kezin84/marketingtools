import { dispatchWorkerCommand } from '@/utils/commands';
import { crmPlatformOf, customerUid, type CrmTarget } from '@/utils/crmTarget';

/** Thông tin khách để trên tài khoản của họ. Rỗng = nền tảng không cho xem. */
export interface CustomerAccount {
  name: string;
  phone: string;
  birthday: string;
  bio: string;
  /** Không kèm @ */
  username: string;
  uid: string;
}

export async function readCustomerAccount(who: CrmTarget): Promise<CustomerAccount> {
  const platform = crmPlatformOf(who.convId);
  const known = {
    name: who.chatTitle,
    phone: '',
    birthday: '',
    bio: '',
    username: '',
    uid: customerUid(who),
  };
  // Trang Facebook chỉ cho biết tên và mã người nhắn, mà cả hai đã có sẵn
  if (platform === 'page') return known;
  try {
    const { account } = await dispatchWorkerCommand<{ account: Partial<CustomerAccount> }>(
      'read_customer_account',
      { platform, accountId: who.accountId, chatId: who.chatId },
      undefined,
      20_000
    );
    return {
      ...known,
      ...account,
      name: account.name || known.name,
      uid: account.uid || known.uid,
    };
  } catch (err) {
    const { message } = err as Error;
    throw new Error(
      message.includes('không được hỗ trợ')
        ? 'Cần cài gói mới trên điện thoại để lấy thông tin từ tài khoản khách.'
        : message
    );
  }
}
