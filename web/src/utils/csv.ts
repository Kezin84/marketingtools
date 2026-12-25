/** Dấu = + - @ ở đầu ô thì Excel coi là công thức */
const cell = (v: string): string => `"${v.replace(/^(?=[=+\-@])/, "'").replace(/"/g, '""')}"`;

/** Tải một bảng về máy, mở thẳng bằng Excel được */
export function downloadCsv(filename: string, header: string[], rows: string[][]): void {
  const text = `\uFEFF${[header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: filename }).click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
