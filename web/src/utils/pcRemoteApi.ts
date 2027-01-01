import { normalizePcBrowserUrl, type PcBrowserConnectionConfig } from '@/utils/pcBrowserApi';
import { req } from '@/utils/pcWorkflowApi';

/** Điều khiển hồ sơ từ xa, xem pc-browser/src/remote.ts. */

export interface RemoteField {
  x: number;
  y: number;
  w: number;
  h: number;
  /** text, multi, password, number, email, tel, url, search, select, date, time... */
  kind: string;
}
export interface RemoteInfo {
  /** busy: đang chờ tới lượt chạy kịch bản */
  state: 'off' | 'busy' | 'opening' | 'on' | 'error';
  error?: string;
  mode?: 'hidden' | 'window' | 'script';
  hold?: '' | 'wait' | 'held' | 'code';
  canAct?: boolean;
  url?: string;
  tabs?: Array<{ id: string; title: string; on: boolean }>;
  /** Trang vừa bấm nút chọn ảnh, tệp */
  chooser?: { many: boolean } | null;
  /** Trang đang hỏi, phải trả lời thì trang mới chạy tiếp */
  dialog?: { type: string; text: string; value: string } | null;
  note?: string;
  title?: string;
  w?: number;
  h?: number;
  fields?: RemoteField[];
  /** Chia ngang trang thành nhiều dải, mỗi dải có nhiều hay ít nội dung */
  mass?: number[];
  /** Kiểu của ô đang có con trỏ, trống là không ở ô nào */
  focus?: string;
  hash?: string;
}
export interface RemoteOption {
  text: string;
  on: boolean;
  off: boolean;
}

type Conn = PcBrowserConnectionConfig;
const at = (id: string, sub: string): string => `/api/remote/${encodeURIComponent(id)}/${sub}`;

export const pcRemoteApi = {
  open: (c: Conn, id: string) => req<object>(c, at(id, 'open'), { method: 'POST', body: {} }),
  hold: (c: Conn, id: string, on: boolean) =>
    req<object>(c, at(id, 'hold'), { method: 'POST', body: { on } }),
  act: (c: Conn, id: string, body: Record<string, unknown>) =>
    req<{ options?: RemoteOption[] }>(c, at(id, 'act'), { method: 'POST', body }),

  /** Gói nhận về: 4 byte độ dài phần thông tin, phần thông tin, rồi tới hình */
  async frame(
    c: Conn,
    id: string,
    have: string
  ): Promise<{ info: RemoteInfo; image: Blob | null }> {
    const res = await fetch(
      `${normalizePcBrowserUrl(c.url)}${at(id, 'frame')}?have=${encodeURIComponent(have)}`,
      { headers: { 'X-PC-Token': c.token.trim() }, signal: AbortSignal.timeout(12_000) }
    );
    if (!res.ok) throw new Error('Máy tính chưa gửi hình được');
    const data = await res.arrayBuffer();
    const size = new DataView(data).getUint32(0);
    const info = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size))) as RemoteInfo;
    const rest = data.slice(4 + size);
    return { info, image: rest.byteLength ? new Blob([rest], { type: 'image/jpeg' }) : null };
  },
};
