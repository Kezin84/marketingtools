import { pcFlowApi } from '@/utils/pcFlowApi';
import type { PcBrowserConnectionConfig } from '@/utils/pcBrowserApi';
import { fillVars, splitWords } from '@/utils/pcSteps';
import type { PcWorkflowStep } from '@/utils/pcWorkflowApi';

/** Một chỗ trong kịch bản: nằm trong danh sách nào, thứ mấy */
export interface StepPlace {
  list: PcWorkflowStep[];
  index: number;
}

/** Bước mở trang gần nhất phía trước chỗ này, kèm các bảng đang lấy từng dòng bao quanh nó */
export function pageBefore(
  steps: PcWorkflowStep[],
  place: StepPlace
): { url: string; rows: PcWorkflowStep[] } {
  let found = { url: '', rows: [] as PcWorkflowStep[] };
  const walk = (list: PcWorkflowStep[], rows: PcWorkflowStep[]): boolean => {
    for (let i = 0; i <= list.length; i++) {
      if (list === place.list && i === place.index) return true;
      const s = list[i];
      if (!s) break;
      const raw =
        s.type === 'open_url'
          ? s.params.urls
          : s.type === 'tab' && s.params.action === 'new'
            ? s.params.url
            : '';
      const url = splitWords(String(raw || ''))[0];
      if (url && s.enabled) found = { url, rows };
      const inner = s.type === 'each_row' ? [...rows, s] : rows;
      if (walk(s.steps || [], inner) || walk(s.other || [], inner)) return true;
    }
    return false;
  };
  walk(steps, []);
  return found;
}

/** Địa chỉ thật để mở: tên cột thì lấy giá trị ở dòng đầu tiên của bảng */
export async function resolvePage(
  conn: PcBrowserConnectionConfig,
  page: { url: string; rows: PcWorkflowStep[] },
  vars: Record<string, string>
): Promise<string> {
  let url = splitWords(fillVars(page.url, vars))[0] || '';
  for (const s of page.rows) {
    if (!url.includes('{{')) break;
    const p = s.params;
    if (p.from === 'lines') {
      const first =
        String(p.lines || '')
          .split(/\r?\n/)
          .find((x) => x.trim()) || '';
      url = fillVars(url, { [String(p.as || '').trim() || 'Dòng']: first.trim() });
    } else if (p.tableId) {
      const res = await pcFlowApi.table(conn, String(p.tableId)).catch(() => null);
      const cols = [...url.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map((m) => m[1]!);
      const row = res?.table.rows.find((r) => cols.every((c) => r.c[c]));
      if (row) url = fillVars(url, row.c);
    }
  }
  return url.includes('{{') ? '' : url;
}
