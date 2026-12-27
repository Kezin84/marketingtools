import { reactive } from 'vue';

/** Dòng nhỏ dưới tin mình gửi: đang tải bao nhiêu phần trăm, hoặc vì sao gửi chậm. */
export interface SendNote {
  /** Tệp đang tải của tin này */
  uploads: string[];
  text: string;
}

/** Khóa là mã tạm lúc bấm gửi, tin thật về vẫn tra được */
export const sendNotes = reactive(new Map<string, SendNote>());

const SLOW_MS = 2_000;
const MIN_PART_MS = 100;
const workerMs = new WeakMap<object, number>();

/** Worker mất bao lâu cho lệnh này, gần như toàn bộ là chờ nền tảng trả lời */
export function rememberTook(result: unknown, res: Response): void {
  const ms = Number(res.headers.get('X-Worker-Ms'));
  if (ms > 0 && result && typeof result === 'object') workerMs.set(result, ms);
}

const seconds = (ms: number): string =>
  (ms / 1000).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Đo một lần gửi. Bấm gửi lúc nào thì gọi lúc đó. */
export function timeSend(id: string, uploads: string[] = []) {
  const pressed = performance.now();
  let turn = pressed;
  let ready = pressed;
  sendNotes.set(id, { uploads, text: '' });
  return {
    /** Tới lượt, các tin trước của khách này đã đi */
    onTurn: () => void (turn = ready = performance.now()),
    onUploaded: () => void (ready = performance.now()),
    drop: () => void sendNotes.delete(id),
    done(result: unknown, service: string): void {
      const end = performance.now();
      if (end - pressed < SLOW_MS) return void sendNotes.delete(id);
      const at = result && typeof result === 'object' ? workerMs.get(result) : undefined;
      const parts: [string, number][] = [
        ['chờ tin trước', turn - pressed],
        ['tải tệp', ready - turn],
        ...((at === undefined
          ? [[`đường truyền và ${service}`, end - ready]]
          : [
              ['đường truyền', end - ready - at],
              [service, at],
            ]) as [string, number][]),
      ];
      const detail = parts
        .filter(([, ms]) => ms >= MIN_PART_MS)
        .map(([label, ms]) => `${label} ${seconds(ms)}`);
      sendNotes.set(id, {
        uploads: [],
        text: `Gửi mất ${seconds(end - pressed)} giây: ${detail.join(', ')}`,
      });
    },
  };
}
export type SendTimer = ReturnType<typeof timeSend>;
