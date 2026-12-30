/** Dấu = + - @ ở đầu ô thì Excel coi là công thức */
const cell = (v: string): string => `"${v.replace(/^(?=[=+\-@])/, "'").replace(/"/g, '""')}"`;

/** Tạo nội dung CSV kèm UTF-8 BOM để mở thẳng bằng Excel không lỗi font tiếng Việt */
export function buildCsvContent(header: string[], rows: string[][]): string {
  return `\uFEFF${[header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}`;
}

function triggerDownload(filename: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  Object.assign(document.createElement('a'), { href: url, download: filename }).click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Tải một bảng về máy, mở thẳng bằng Excel được */
export function downloadCsv(filename: string, header: string[], rows: string[][]): void {
  triggerDownload(filename, buildCsvContent(header, rows), 'text/csv;charset=utf-8');
}

/** Tải tệp văn bản UTF-8 về máy (dùng cho danh sách dán lại vào Chào khách) */
export function downloadText(filename: string, content: string): void {
  triggerDownload(filename, `\uFEFF${content}`, 'text/plain;charset=utf-8');
}
