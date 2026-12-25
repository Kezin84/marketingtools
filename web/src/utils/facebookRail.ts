/** Một nick cá nhân trong cột Trang và nick */
export interface RailNick {
  id: string;
  name: string;
  count: number;
  /** Dòng nhỏ dưới tên */
  label: string;
  bad: boolean;
  busy?: boolean;
}

/** Loại mục trong ô chọn acc, theo thứ tự hiển thị */
export const ACCOUNT_KINDS = { all: '', page: 'Trang', nick: 'Nick cá nhân', other: 'Tên khác' } as const;

/** Một mục trong ô chọn acc */
export interface AccountOption {
  value: string;
  kind: keyof typeof ACCOUNT_KINDS;
  /** Mã Trang hoặc nick, rỗng khi không phải acc trong SUPER SONAI */
  id: string;
  name: string;
  /** Nhãn nhỏ cạnh tên */
  tag?: { text: string; tone: 'good' | 'bad' | 'muted' };
}
