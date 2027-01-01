import type { Component } from 'vue';
import {
  ArrowDownToLine,
  BellRing,
  Calculator,
  Camera,
  ChevronsUpDown,
  CircleStop,
  ClipboardPaste,
  Command,
  Copy,
  CopyPlus,
  CornerDownLeft,
  Download,
  FileDown,
  GitCompare,
  Globe,
  Hourglass,
  Image,
  Keyboard,
  ListTree,
  MousePointerClick,
  Newspaper,
  PanelTopClose,
  Paperclip,
  Pointer,
  Repeat,
  Rows3,
  ScanSearch,
  ScanText,
  Search,
  Shuffle,
  Split,
  SquareCheck,
  Table2,
  TextCursorInput,
  Timer,
  Undo2,
  Upload,
  Workflow,
} from 'lucide-vue-next';
import { foldText } from '@/utils/listChips';
import type { PcWorkflowStepType } from '@/utils/pcWorkflowApi';

/** Mọi việc ghép được vào kịch bản, kèm các ô cần điền của từng việc. */

export type StepParams = Record<string, unknown>;
type When = (p: StepParams) => boolean;
/** Một ô trong bảng sửa bước */
export type StepField = { when?: When } & (
  | { k: 'spot'; key: string; words: string; label: string; optional?: boolean }
  | { k: 'text'; key: string; label: string; ph?: string; rows?: number; hint?: string }
  | { k: 'name'; key: string; label: string; ph: string; hint?: string }
  | { k: 'choice'; key: string; label: string; of: Array<[string, string]> }
  | { k: 'num'; key: string; label: string; unit: string; def: number; min?: number; max?: number }
  | { k: 'span'; a: string; b: string; label: string; unit: string; def: [number, number] }
  | { k: 'switch'; key: string; label: string; def: boolean }
  | { k: 'table'; key: string; label: string }
  | { k: 'column'; key: string; label: string }
  | { k: 'note'; text: string }
  | { k: 'keys' | 'mods' | 'cells' | 'cols' | 'files' | 'secret' | 'image' | 'list' }
);
export interface StepKind {
  type: PcWorkflowStepType;
  /** Tên trong bảng chọn bước */
  name: string;
  hint: string;
  icon: Component;
  params: () => StepParams;
  /** Từ khác người dùng hay gõ khi tìm */
  find?: string;
  /** Bước của bản mới, sửa bằng các ô này. Bước cũ có bảng sửa riêng. */
  fields?: StepField[];
  /** Kịch bản cũ còn dùng, không cho thêm mới nữa */
  old?: boolean;
}
export interface StepGroup {
  id: string;
  name: string;
  icon: Component;
  kinds: StepKind[];
}

const is =
  (key: string, ...values: string[]): When =>
  (p) =>
    values.includes(String(p[key] ?? ''));
const SPOT: StepField = { k: 'spot', key: 'target', words: 'texts', label: 'Chỗ trên trang' };
const PATIENCE: StepField = {
  k: 'num',
  key: 'maxSec',
  label: 'Chờ chỗ đó lâu nhất',
  unit: 'giây',
  def: 15,
  max: 600,
};
const ON_FAIL: StepField = {
  k: 'choice',
  key: 'onFail',
  label: 'Không làm được thì',
  of: [
    ['stop', 'Dừng lượt chạy'],
    ['skip', 'Bỏ qua, làm tiếp'],
  ],
};
const remember = (ph: string): StepField => ({ k: 'name', key: 'name', label: 'Nhớ với tên', ph });

export const STEP_GROUPS: StepGroup[] = [
  {
    id: 'page',
    name: 'Thao tác trên trang',
    icon: MousePointerClick,
    kinds: [
      {
        type: 'open_url',
        name: 'Mở trang web',
        hint: 'Một trang hoặc cả danh sách',
        icon: Globe,
        find: 'vào link truy cập địa chỉ',
        params: () => ({ urls: '', pickMode: 'first' }),
      },
      {
        type: 'click',
        name: 'Bấm',
        hint: 'Chỉ vào nút, hoặc ghi chữ trên nút',
        icon: MousePointerClick,
        find: 'click chuột phải bấm đúp rê kéo thả hover drag nút',
        params: () => ({ mouse: 'click', texts: '', onFail: 'stop' }),
        fields: [
          {
            k: 'choice',
            key: 'mouse',
            label: 'Kiểu chuột',
            of: [
              ['click', 'Bấm'],
              ['double', 'Bấm đúp'],
              ['right', 'Chuột phải'],
              ['hover', 'Rê vào'],
              ['drag', 'Giữ và kéo'],
            ],
          },
          SPOT,
          {
            k: 'spot',
            key: 'drop',
            words: 'dropTexts',
            label: 'Thả ở đâu',
            optional: true,
            when: is('mouse', 'drag'),
          },
          {
            k: 'num',
            key: 'dx',
            label: 'Hoặc kéo sang phải',
            unit: 'điểm ảnh',
            def: 0,
            min: -3000,
            max: 3000,
            when: (p) => p.mouse === 'drag' && !p.drop && !p.dropTexts,
          },
          PATIENCE,
          ON_FAIL,
        ],
      },
      {
        type: 'type_text',
        name: 'Gõ chữ',
        hint: 'Gõ từ từ như người thật',
        icon: TextCursorInput,
        find: 'nhập điền mật khẩu viết',
        params: () => ({ texts: '', text: '', pressEnter: false, clear: true, onFail: 'stop' }),
        fields: [
          SPOT,
          { k: 'secret' },
          { k: 'text', key: 'text', label: 'Nội dung gõ', rows: 3, when: (p) => !p.secret },
          { k: 'switch', key: 'clear', label: 'Xoá chữ cũ trong ô trước', def: true },
          { k: 'switch', key: 'pressEnter', label: 'Gõ xong nhấn Enter', def: false },
          PATIENCE,
          ON_FAIL,
        ],
      },
      {
        type: 'scroll',
        name: 'Cuộn xuống',
        hint: 'Theo nhịp, hoặc tới hết trang',
        icon: ArrowDownToLine,
        find: 'lăn kéo xuống lướt',
        params: () => ({ until: 'some', minFlicks: 2, maxFlicks: 4, allowScrollBack: true }),
        fields: [
          {
            k: 'choice',
            key: 'until',
            label: 'Cuộn tới đâu',
            of: [
              ['some', 'Vài nhịp'],
              ['end', 'Tới hết trang'],
            ],
          },
          {
            k: 'span',
            a: 'minFlicks',
            b: 'maxFlicks',
            label: 'Cuộn mấy nhịp',
            unit: 'nhịp',
            def: [2, 4],
            when: (p) => p.until !== 'end',
          },
          {
            k: 'switch',
            key: 'allowScrollBack',
            label: 'Thỉnh thoảng cuộn ngược lên',
            def: true,
            when: (p) => p.until !== 'end',
          },
          {
            k: 'num',
            key: 'maxSec',
            label: 'Cuộn lâu nhất',
            unit: 'giây',
            def: 60,
            max: 600,
            when: is('until', 'end'),
          },
        ],
      },
      {
        type: 'wait_for',
        name: 'Chờ tới khi hiện ra',
        hint: 'Thấy chữ hay nút rồi mới làm tiếp',
        icon: Hourglass,
        find: 'đợi tải xong mất đi',
        params: () => ({ state: 'show', texts: '', maxSec: 20, onFail: 'stop' }),
        fields: [
          {
            k: 'choice',
            key: 'state',
            label: 'Chờ tới khi',
            of: [
              ['show', 'Hiện ra'],
              ['hide', 'Mất đi'],
            ],
          },
          SPOT,
          { k: 'num', key: 'maxSec', label: 'Chờ lâu nhất', unit: 'giây', def: 20, max: 3600 },
          ON_FAIL,
        ],
      },
      {
        type: 'select_option',
        name: 'Chọn trong danh sách',
        hint: 'Tỉnh, cỡ áo, ngày tháng',
        icon: ChevronsUpDown,
        find: 'dropdown sổ xuống',
        params: () => ({ texts: '', value: '', onFail: 'stop' }),
        fields: [
          { ...SPOT, label: 'Ô danh sách' } as StepField,
          { k: 'text', key: 'value', label: 'Chọn mục có chữ', ph: 'Ví dụ: Hà Nội' },
          PATIENCE,
          ON_FAIL,
        ],
      },
      {
        type: 'check_box',
        name: 'Tích ô',
        hint: 'Tích hoặc bỏ tích',
        icon: SquareCheck,
        find: 'checkbox đánh dấu chọn',
        params: () => ({ texts: '', on: true, onFail: 'stop' }),
        fields: [
          { ...SPOT, label: 'Ô cần tích' } as StepField,
          { k: 'switch', key: 'on', label: 'Để ô ở trạng thái đã tích', def: true },
          PATIENCE,
          ON_FAIL,
        ],
      },
      {
        type: 'tab',
        name: 'Thẻ trang',
        hint: 'Mở thêm, chuyển qua lại, đóng thẻ',
        icon: CopyPlus,
        find: 'tab cửa sổ mới',
        params: () => ({ action: 'new', url: '' }),
        fields: [
          {
            k: 'choice',
            key: 'action',
            label: 'Làm gì',
            of: [
              ['new', 'Mở thẻ mới'],
              ['next', 'Sang thẻ kế'],
              ['first', 'Về thẻ đầu'],
              ['close', 'Đóng thẻ này'],
            ],
          },
          {
            k: 'text',
            key: 'url',
            label: 'Địa chỉ trang',
            ph: 'Để trống là thẻ trắng',
            when: is('action', 'new'),
          },
        ],
      },
      {
        type: 'go_back',
        name: 'Quay lại',
        hint: 'Về trang trước, tải lại trang',
        icon: Undo2,
        find: 'back f5 refresh tải lại',
        params: () => ({ action: 'back' }),
        fields: [
          {
            k: 'choice',
            key: 'action',
            label: 'Làm gì',
            of: [
              ['back', 'Về trang trước'],
              ['reload', 'Tải lại trang'],
            ],
          },
        ],
      },
      {
        type: 'close_overlay',
        name: 'Đóng bảng che',
        hint: 'Quảng cáo, hỏi cookie, bảng hỏi',
        icon: PanelTopClose,
        find: 'popup cookie tắt quảng cáo thông báo',
        params: () => ({ texts: '', dialog: 'no' }),
        fields: [
          {
            k: 'text',
            key: 'texts',
            label: 'Chữ trên nút đóng',
            ph: 'Để trống thì máy tự tìm',
            hint: 'Máy tự tìm các nút Đóng, Để sau, Từ chối. Nút khác thì ghi thêm vào đây.',
          },
          {
            k: 'choice',
            key: 'dialog',
            label: 'Từ giờ trang hiện câu hỏi thì bấm',
            of: [
              ['no', 'Huỷ'],
              ['ok', 'Đồng ý'],
            ],
          },
        ],
      },
      {
        type: 'click_text',
        name: 'Bấm nút',
        hint: 'Tìm nút có chữ bạn ghi rồi bấm',
        icon: MousePointerClick,
        params: () => ({ texts: '', scope: 'page' }),
        old: true,
      },
      {
        type: 'click_selector',
        name: 'Bấm vào một chỗ',
        hint: 'Cho nút không có chữ, cần biết mã của nút',
        icon: ScanSearch,
        params: () => ({ selector: '' }),
        old: true,
      },
    ],
  },
  {
    id: 'keys',
    name: 'Bàn phím, sao chép',
    icon: Keyboard,
    kinds: [
      {
        type: 'press_key',
        name: 'Nhấn phím',
        hint: 'Enter, Tab, Esc, mũi tên',
        icon: CornerDownLeft,
        find: 'bàn phím key',
        params: () => ({ keys: 'Enter', times: 1, onFail: 'stop' }),
        fields: [
          { k: 'keys' },
          { k: 'num', key: 'times', label: 'Nhấn mấy lần', unit: 'lần', def: 1, max: 200 },
        ],
      },
      {
        type: 'hotkey',
        name: 'Tổ hợp phím',
        hint: 'Bấm thử là app tự ghi lại',
        icon: Command,
        find: 'ctrl shift phím tắt hotkey',
        params: () => ({ keys: 'Control+A', times: 1, onFail: 'stop' }),
        fields: [
          { k: 'keys' },
          { k: 'num', key: 'times', label: 'Nhấn mấy lần', unit: 'lần', def: 1, max: 200 },
          {
            k: 'text',
            key: 'value',
            label: 'Dán thứ gì',
            ph: 'Để trống là thứ vừa chép',
            when: (p) => /^(Control|Ctrl)\+v$/i.test(String(p.keys)),
          },
          {
            k: 'name',
            key: 'name',
            label: 'Nhớ với tên',
            ph: 'Vừa chép',
            when: (p) => /^(Control|Ctrl)\+[cx]$/i.test(String(p.keys)),
          },
        ],
      },
      {
        type: 'hold_click',
        name: 'Giữ phím rồi bấm',
        hint: 'Giữ Ctrl hoặc Shift để chọn nhiều mục',
        icon: Pointer,
        find: 'chọn nhiều ctrl shift',
        params: () => ({ mods: ['Control'], texts: '', onFail: 'stop' }),
        fields: [
          { k: 'mods' },
          SPOT,
          { k: 'note', text: 'Ghi nhiều chữ cách nhau dấu phẩy thì máy giữ phím và bấm lần lượt.' },
          PATIENCE,
          ON_FAIL,
        ],
      },
      {
        type: 'copy',
        name: 'Sao chép',
        hint: 'Chữ, link hoặc ảnh',
        icon: Copy,
        find: 'copy chép lấy link',
        params: () => ({ what: 'text', texts: '', name: '', onFail: 'stop' }),
        fields: [
          {
            k: 'choice',
            key: 'what',
            label: 'Chép thứ gì',
            of: [
              ['text', 'Chữ'],
              ['link', 'Link'],
              ['image', 'Ảnh'],
              ['url', 'Địa chỉ trang'],
              ['selection', 'Chỗ đang bôi đen'],
              ['value', 'Câu tôi ghi'],
            ],
          },
          { ...SPOT, when: is('what', 'text', 'link', 'image') } as StepField,
          { k: 'text', key: 'value', label: 'Câu cần chép', rows: 2, when: is('what', 'value') },
          remember('Vừa chép'),
          ON_FAIL,
        ],
      },
      {
        type: 'paste',
        name: 'Dán',
        hint: 'Dán chữ hoặc ảnh vào một ô',
        icon: ClipboardPaste,
        find: 'paste ctrl v',
        params: () => ({ value: '', texts: '', onFail: 'stop' }),
        fields: [
          {
            k: 'text',
            key: 'value',
            label: 'Dán thứ gì',
            rows: 2,
            ph: 'Để trống là thứ vừa chép',
          },
          {
            k: 'spot',
            key: 'target',
            words: 'texts',
            label: 'Dán vào ô nào',
            optional: true,
          },
          { k: 'note', text: 'Bỏ trống ô thì dán vào chỗ con trỏ đang đứng.' },
          ON_FAIL,
        ],
      },
      {
        type: 'screenshot',
        name: 'Chụp màn hình',
        hint: 'Đang thấy, cả trang, hoặc một khung',
        icon: Camera,
        find: 'screenshot ảnh chụp',
        params: () => ({ area: 'view', name: '', onFail: 'stop' }),
        fields: [
          {
            k: 'choice',
            key: 'area',
            label: 'Chụp phần nào',
            of: [
              ['view', 'Đang thấy'],
              ['full', 'Cả trang'],
              ['spot', 'Một khung'],
            ],
          },
          { ...SPOT, label: 'Khung cần chụp', when: is('area', 'spot') } as StepField,
          remember('Ảnh chụp'),
          ON_FAIL,
        ],
      },
    ],
  },
  {
    id: 'data',
    name: 'Lấy và ghi dữ liệu',
    icon: Table2,
    kinds: [
      {
        type: 'read_value',
        name: 'Đọc chữ hoặc số',
        hint: 'Giá, tên, số lượng còn',
        icon: ScanText,
        find: 'lấy giá trích xuất scrape',
        params: () => ({ texts: '', take: 'text', name: '', missing: 'stop' }),
        fields: [
          { ...SPOT, label: 'Chỗ cần đọc' } as StepField,
          {
            k: 'choice',
            key: 'take',
            label: 'Lấy gì',
            of: [
              ['text', 'Chữ'],
              ['number', 'Chỉ lấy số'],
              ['link', 'Link'],
              ['image', 'Ảnh'],
            ],
          },
          remember('Đọc được'),
          {
            k: 'choice',
            key: 'missing',
            label: 'Không thấy thì',
            of: [
              ['stop', 'Dừng lượt chạy'],
              ['empty', 'Để trống, làm tiếp'],
            ],
          },
          PATIENCE,
        ],
      },
      {
        type: 'read_list',
        name: 'Đọc cả danh sách',
        hint: 'Mọi món giống nhau trên trang',
        icon: ListTree,
        find: 'gom quét nhiều sản phẩm cào',
        params: () => ({ cols: [], tableId: '', name: '', scrolls: 0, max: 100, onFail: 'stop' }),
        fields: [
          { k: 'cols' },
          { k: 'table', key: 'tableId', label: 'Ghi luôn vào bảng' },
          {
            k: 'column',
            key: 'unique',
            label: 'Trùng cột nào thì bỏ qua',
            when: (p) => Boolean(p.tableId),
          },
          {
            k: 'num',
            key: 'scrolls',
            label: 'Cuộn thêm để lấy',
            unit: 'lần',
            def: 0,
            min: 0,
            max: 100,
          },
          { k: 'num', key: 'max', label: 'Lấy nhiều nhất', unit: 'món', def: 100, max: 2000 },
          remember('Danh sách'),
          ON_FAIL,
        ],
      },
      {
        type: 'each_row',
        name: 'Lấy từng dòng',
        hint: 'Mỗi dòng trong bảng làm một lượt',
        icon: Rows3,
        find: 'lặp bảng excel dòng',
        params: () => ({
          from: 'table',
          tableId: '',
          which: 'all',
          limit: 0,
          minSec: 1,
          maxSec: 3,
          onBad: 'stop',
        }),
        fields: [
          {
            k: 'choice',
            key: 'from',
            label: 'Lấy từ đâu',
            of: [
              ['table', 'Bảng dữ liệu'],
              ['list', 'Danh sách vừa đọc'],
              ['lines', 'Tôi tự ghi'],
            ],
          },
          { k: 'table', key: 'tableId', label: 'Bảng nào', when: is('from', 'table') },
          { k: 'list', when: is('from', 'list') },
          {
            k: 'text',
            key: 'lines',
            label: 'Mỗi dòng một thứ',
            rows: 4,
            when: is('from', 'lines'),
          },
          {
            k: 'name',
            key: 'as',
            label: 'Gọi mỗi dòng là',
            ph: 'Dòng',
            when: is('from', 'lines'),
          },
          {
            k: 'choice',
            key: 'which',
            label: 'Làm những dòng nào',
            of: [
              ['all', 'Tất cả'],
              ['new', 'Chưa làm xong'],
            ],
            when: is('from', 'table'),
          },
          {
            k: 'num',
            key: 'limit',
            label: 'Mỗi lượt làm nhiều nhất (0 là hết)',
            unit: 'dòng',
            def: 0,
            min: 0,
            max: 10000,
          },
          {
            k: 'span',
            a: 'minSec',
            b: 'maxSec',
            label: 'Nghỉ giữa hai dòng',
            unit: 'giây',
            def: [1, 3],
          },
          {
            k: 'choice',
            key: 'onBad',
            label: 'Một dòng bị hỏng thì',
            of: [
              ['stop', 'Dừng lại'],
              ['next', 'Làm dòng sau'],
            ],
          },
        ],
      },
      {
        type: 'write_row',
        name: 'Ghi vào bảng',
        hint: 'Thêm dòng hoặc sửa dòng đang làm',
        icon: Table2,
        find: 'lưu excel bảng',
        params: () => ({ tableId: '', mode: 'add', cells: [] }),
        fields: [
          { k: 'table', key: 'tableId', label: 'Bảng nào' },
          {
            k: 'choice',
            key: 'mode',
            label: 'Ghi vào đâu',
            of: [
              ['add', 'Dòng mới'],
              ['current', 'Dòng đang làm'],
              ['find', 'Tìm dòng để sửa'],
            ],
          },
          { k: 'column', key: 'findCol', label: 'Tìm ở cột', when: is('mode', 'find') },
          {
            k: 'text',
            key: 'findValue',
            label: 'Cột đó ghi',
            hint: 'Không thấy dòng nào thì thêm dòng mới.',
            when: is('mode', 'find'),
          },
          { k: 'cells' },
        ],
      },
      {
        type: 'calc',
        name: 'Tính và tách chữ',
        hint: 'Lấy số, cộng trừ, ghép câu',
        icon: Calculator,
        find: 'phép tính toán cắt chữ thay thế ngày giờ',
        params: () => ({ op: 'math', input: '', name: '', round: true }),
        fields: [
          {
            k: 'choice',
            key: 'op',
            label: 'Làm gì',
            of: [
              ['math', 'Cộng trừ nhân chia'],
              ['join', 'Ghép câu'],
              ['number', 'Lấy số trong câu'],
              ['between', 'Lấy chữ ở giữa'],
              ['replace', 'Thay chữ'],
              ['line', 'Lấy một dòng'],
              ['money', 'Thêm dấu chấm ngàn'],
              ['upper', 'Viết hoa hết'],
              ['now', 'Ngày giờ lúc này'],
            ],
          },
          {
            k: 'text',
            key: 'input',
            label: 'Từ câu hoặc phép tính',
            rows: 2,
            ph: 'Ví dụ: ({{Giá mới}} - {{Giá cũ}}) / 1000',
            when: (p) => p.op !== 'now',
          },
          { k: 'text', key: 'a', label: 'Lấy từ sau chữ', when: is('op', 'between') },
          { k: 'text', key: 'b', label: 'Tới trước chữ', when: is('op', 'between') },
          { k: 'text', key: 'a', label: 'Chữ cần thay', when: is('op', 'replace') },
          { k: 'text', key: 'b', label: 'Thay bằng', when: is('op', 'replace') },
          {
            k: 'num',
            key: 'a',
            label: 'Dòng thứ mấy',
            unit: '',
            def: 1,
            max: 500,
            when: is('op', 'line'),
          },
          {
            k: 'switch',
            key: 'round',
            label: 'Làm tròn kết quả',
            def: true,
            when: is('op', 'math'),
          },
          remember('Kết quả'),
        ],
      },
      {
        type: 'random_pick',
        name: 'Chọn ngẫu nhiên',
        hint: 'Mỗi lần một câu khác',
        icon: Shuffle,
        find: 'random spin xoay câu',
        params: () => ({ lines: '', name: '' }),
        fields: [
          { k: 'text', key: 'lines', label: 'Mỗi dòng một câu', rows: 6 },
          remember('Câu đã chọn'),
        ],
      },
      {
        type: 'export_table',
        name: 'Xuất Excel',
        hint: 'Lưu bảng ra tệp trên máy tính',
        icon: FileDown,
        find: 'xlsx tải bảng',
        params: () => ({ tableId: '', name: '' }),
        fields: [
          { k: 'table', key: 'tableId', label: 'Bảng nào' },
          remember('Tệp Excel'),
          { k: 'note', text: 'Tệp nằm trong thư mục Downloads, mục SUPER SONAI trên máy tính.' },
        ],
      },
    ],
  },
  {
    id: 'decide',
    name: 'Quyết định',
    icon: Split,
    kinds: [
      {
        type: 'if',
        name: 'Nếu, thì',
        hint: 'Đúng thì làm A, không thì làm B',
        icon: Split,
        find: 'điều kiện rẽ nhánh kiểm tra',
        params: () => ({ test: 'value', left: '', op: 'eq', right: '', texts: '' }),
        fields: [
          {
            k: 'choice',
            key: 'test',
            label: 'Xem điều gì',
            of: [
              ['value', 'So hai thứ'],
              ['see', 'Trang có hiện'],
              ['notsee', 'Trang không hiện'],
            ],
          },
          {
            k: 'text',
            key: 'left',
            label: 'Lấy thứ này',
            ph: 'Ví dụ: {{Giá mới}}',
            when: is('test', 'value'),
          },
          {
            k: 'choice',
            key: 'op',
            label: 'So kiểu gì',
            of: [
              ['eq', 'Bằng'],
              ['ne', 'Khác'],
              ['gt', 'Lớn hơn'],
              ['lt', 'Nhỏ hơn'],
              ['has', 'Có chứa'],
              ['nothas', 'Không chứa'],
              ['empty', 'Đang trống'],
              ['filled', 'Đã có'],
            ],
            when: is('test', 'value'),
          },
          {
            k: 'text',
            key: 'right',
            label: 'Với thứ này',
            when: (p) => p.test === 'value' && p.op !== 'empty' && p.op !== 'filled',
          },
          {
            ...SPOT,
            label: 'Chữ hoặc chỗ cần xem',
            when: is('test', 'see', 'notsee'),
          } as StepField,
          {
            k: 'num',
            key: 'maxSec',
            label: 'Nhìn trong bao lâu',
            unit: 'giây',
            def: 3,
            min: 0,
            max: 120,
            when: is('test', 'see', 'notsee'),
          },
        ],
      },
      {
        type: 'changed',
        name: 'So với lần trước',
        hint: 'Có gì khác thì làm tiếp',
        icon: GitCompare,
        find: 'thay đổi theo dõi giá tăng giảm',
        params: () => ({ value: '', dir: 'any', first: 'skip', oldName: '' }),
        fields: [
          { k: 'text', key: 'value', label: 'So thứ nào', ph: 'Ví dụ: {{Giá mới}}' },
          {
            k: 'choice',
            key: 'dir',
            label: 'Làm tiếp khi',
            of: [
              ['any', 'Khác lần trước'],
              ['up', 'Tăng lên'],
              ['down', 'Giảm xuống'],
            ],
          },
          {
            k: 'choice',
            key: 'first',
            label: 'Lần chạy đầu tiên',
            of: [
              ['skip', 'Chỉ ghi nhớ'],
              ['run', 'Làm luôn'],
            ],
          },
          { k: 'name', key: 'oldName', label: 'Gọi giá trị cũ là', ph: 'Lần trước' },
        ],
      },
      {
        type: 'loop',
        name: 'Lặp lại',
        hint: 'Theo số lần hoặc theo phút',
        icon: Repeat,
        find: 'vòng lặp nhiều lần',
        params: () => ({ mode: 'count', minMinutes: 3, maxMinutes: 5, minTimes: 5, maxTimes: 8 }),
      },
      {
        type: 'wait',
        name: 'Nghỉ',
        hint: 'Vài giây rồi làm tiếp',
        icon: Timer,
        find: 'chờ dừng giây',
        params: () => ({ minSec: 4, maxSec: 10 }),
      },
      {
        type: 'stop',
        name: 'Dừng kịch bản',
        hint: 'Kết thúc lượt này, hoặc thoát vòng lặp',
        icon: CircleStop,
        find: 'thoát kết thúc bỏ qua dòng',
        params: () => ({ what: 'run' }),
        fields: [
          {
            k: 'choice',
            key: 'what',
            label: 'Dừng cái gì',
            of: [
              ['run', 'Cả lượt chạy'],
              ['loop', 'Thoát vòng lặp'],
              ['row', 'Qua dòng sau'],
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'file',
    name: 'Tệp',
    icon: Paperclip,
    kinds: [
      {
        type: 'upload_file',
        name: 'Tải tệp lên',
        hint: 'Ảnh, video, tài liệu',
        icon: Upload,
        find: 'đính kèm gửi ảnh video',
        params: () => ({ files: '', texts: '', onFail: 'stop' }),
        fields: [
          { k: 'files' },
          {
            k: 'spot',
            key: 'target',
            words: 'texts',
            label: 'Nút chọn tệp trên trang',
            optional: true,
          },
          { k: 'note', text: 'Bỏ trống thì máy tự tìm ô chọn tệp của trang.' },
          ON_FAIL,
        ],
      },
      {
        type: 'download_file',
        name: 'Tải tệp về',
        hint: 'Lưu vào thư mục trên máy tính',
        icon: Download,
        find: 'lưu ảnh tải xuống',
        params: () => ({ what: 'file', texts: '', folder: '', name: '', onFail: 'stop' }),
        fields: [
          {
            k: 'choice',
            key: 'what',
            label: 'Tải thứ gì',
            of: [
              ['file', 'Tệp, khi bấm nút'],
              ['image', 'Tấm ảnh trên trang'],
            ],
          },
          SPOT,
          { k: 'text', key: 'folder', label: 'Cất vào thư mục con', ph: 'Để trống cũng được' },
          { k: 'note', text: 'Tệp nằm trong thư mục Downloads, mục SUPER SONAI trên máy tính.' },
          remember('Tệp tải về'),
          ON_FAIL,
        ],
      },
    ],
  },
  {
    id: 'tell',
    name: 'Báo cho bạn',
    icon: BellRing,
    kinds: [
      {
        type: 'notify',
        name: 'Báo qua Telegram',
        hint: 'Kèm ảnh chụp được',
        icon: BellRing,
        find: 'nhắn thông báo gửi tin',
        params: () => ({ message: 'Đã chạy xong trên {{profile}}.', image: '' }),
        fields: [{ k: 'text', key: 'message', label: 'Nội dung báo', rows: 3 }, { k: 'image' }],
      },
    ],
  },
  {
    id: 'facebook',
    name: 'Riêng Facebook',
    icon: Newspaper,
    kinds: [
      {
        type: 'scan_keywords',
        name: 'Tìm bài có từ khóa',
        hint: 'Bài khớp thì lưu lại và báo',
        icon: Search,
        find: 'bắt bài lọc',
        params: () => ({
          includeKeywords: '',
          excludeKeywords: '',
          ignoreSponsored: true,
          autoExpandSeeMore: true,
          notifyTelegram: true,
          minTextLength: 15,
        }),
      },
      {
        type: 'surf_feed',
        name: 'Lướt bảng tin',
        hint: 'Đọc bài, xem ảnh vài phút',
        icon: Newspaper,
        find: 'nuôi nick thích',
        params: () => ({
          minMinutes: 3,
          maxMinutes: 6,
          minPauseSec: 4,
          maxPauseSec: 16,
          expandSeeMore: true,
          viewPhotos: true,
          likeEnabled: false,
          maxLikes: 2,
        }),
      },
      {
        type: 'view_photo',
        name: 'Mở ảnh xem',
        hint: 'Xem vài giây rồi đóng',
        icon: Image,
        params: () => ({ minSec: 3, maxSec: 6 }),
      },
    ],
  },
];

const ALL = STEP_GROUPS.flatMap((g) => g.kinds);
/** Những việc chọn được trong bảng Thêm bước */
export const PICKABLE = ALL.filter((k) => !k.old);
/** Hay dùng lúc chưa có gì để đếm */
export const FIRST_PICKS: PcWorkflowStepType[] = [
  'open_url',
  'click',
  'type_text',
  'read_value',
  'screenshot',
  'if',
];

const UNKNOWN: StepKind = {
  type: 'wait',
  name: 'Bước lạ',
  hint: '',
  icon: Workflow,
  params: () => ({}),
};
export const kindOf = (type: PcWorkflowStepType): StepKind =>
  ALL.find((k) => k.type === type) || UNKNOWN;

/** Các bước chứa bước con */
export const isBox = (type: PcWorkflowStepType): boolean =>
  ['loop', 'each_row', 'if', 'changed'].includes(type);
/** Các bước có hai ngả đúng và không */
export const isFork = (type: PcWorkflowStepType): boolean => type === 'if' || type === 'changed';

/** Tìm bước theo chữ người dùng gõ, không phân biệt dấu */
export function searchKinds(text: string, list: StepKind[] = PICKABLE): StepKind[] {
  const words = foldText(text.trim()).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  const rank = (k: StepKind): number => {
    const name = foldText(k.name);
    const all = foldText(`${k.name} ${k.hint} ${k.find || ''}`);
    if (!words.every((w) => all.includes(w))) return 0;
    return name.startsWith(words[0]!) ? 3 : words.every((w) => name.includes(w)) ? 2 : 1;
  };
  return list
    .map((k) => ({ k, r: rank(k) }))
    .filter((x) => x.r)
    .sort((a, b) => b.r - a.r)
    .map((x) => x.k);
}
