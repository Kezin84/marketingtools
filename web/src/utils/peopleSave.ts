import { ref } from 'vue';
import { useCrmStore } from '@/stores/crm';
import { usePeopleStore } from '@/stores/people';
import { useToastStore } from '@/stores/toast';
import { crmConvId } from '@/utils/crmTarget';
import { downloadCsv } from '@/utils/csv';
import type { FoundPerson, PeopleScan } from '@/utils/peopleApi';
import { personBadge, personLine } from '@/utils/peopleLook';
import { formatDateTimeVN } from '@/utils/time';

const MAX_SAVE = 100;

/** Lưu người quét được thành khách hàng, hoặc tải danh sách về máy */
export function usePeopleSave() {
  const crm = useCrmStore();
  const store = usePeopleStore();
  const toast = useToastStore();
  const saving = ref(false);

  async function saveCustomers(people: FoundPerson[], scan: PeopleScan): Promise<void> {
    if (saving.value) return;
    const fresh = people.filter((p) => !crm.customers[crmConvId('messenger', scan.nick, p.uid)]);
    if (!fresh.length) {
      toast.info('Những người này đã có trong Khách hàng');
      return;
    }
    if (fresh.length > MAX_SAVE) {
      toast.info(`Mỗi lần lưu tối đa ${MAX_SAVE} khách, hãy chọn ít lại`);
      return;
    }
    saving.value = true;
    let done = 0;
    try {
      for (const p of fresh) {
        await crm.patchCustomer(
          {
            convId: crmConvId('messenger', scan.nick, p.uid),
            accountId: scan.nick,
            accountNick: store.nickName(scan.nick),
            chatId: p.uid,
            chatTitle: p.name || p.uid,
            chatType: 'private',
          },
          {
            tags: ['new'],
            uid: p.uid,
            note: `Lấy từ ${scan.title}${p.text ? `. Bình luận: ${p.text}` : ''}`,
          }
        );
        done++;
      }
      const old = people.length - fresh.length;
      toast.success(`Đã lưu ${done} khách${old ? `, ${old} người đã có sẵn` : ''}`);
    } catch (err) {
      toast.error(`${done ? `Mới lưu được ${done} khách. ` : ''}${(err as Error).message}`);
    } finally {
      saving.value = false;
    }
  }

  function downloadPeople(title: string, people: FoundPerson[]): void {
    const file =
      title
        .replace(/[\\/:*?"<>|]+/g, ' ')
        .trim()
        .slice(0, 60) || 'Danh sách';
    downloadCsv(
      `${file}.csv`,
      ['Tên', 'UID', 'Link trang cá nhân', 'Đã làm gì', 'Lúc', 'Kết bạn'],
      people.map((p) => [
        p.name,
        p.uid,
        p.url,
        personLine(p),
        p.at ? formatDateTimeVN(p.at) : '',
        personBadge(p, store.states.get(p.uid)?.state).label,
      ])
    );
  }
  return { saveCustomers, saving, downloadPeople };
}
