import { ref } from 'vue';
import { usePcBrowserStore } from '@/stores/pcBrowser';
import { useToastStore } from '@/stores/toast';
import { pcDesktopApi } from '@/utils/pcDesktopApi';

/** Gửi tệp sang thư mục Downloads của máy tính. sending là lời báo đang gửi, rỗng là đang rảnh. */
export function useSendFiles() {
  const store = usePcBrowserStore();
  const toast = useToastStore();
  const sending = ref('');
  async function sendFiles(list: File[]): Promise<void> {
    if (!list.length || sending.value) return;
    let last = '';
    try {
      for (const [i, f] of list.entries()) {
        sending.value = list.length > 1 ? `Đang gửi ${i + 1} trên ${list.length}` : 'Đang gửi tệp';
        last = await pcDesktopApi.upload(store.conn, f);
      }
      toast.success(
        list.length > 1 ? `Đã gửi ${list.length} tệp vào Downloads` : `Đã lưu ${last} vào Downloads`
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      sending.value = '';
    }
  }
  return { sending, sendFiles };
}
