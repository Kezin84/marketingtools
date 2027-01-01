/** Số hiệu phím của Windows, để gửi phím bấm tới máy tính đang điều khiển. */
const NAMED: Record<string, number> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  NumpadEnter: 13,
  Pause: 19,
  Escape: 27,
  Space: 32,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  PrintScreen: 44,
  Insert: 45,
  Delete: 46,
  MetaLeft: 91,
  MetaRight: 92,
  ContextMenu: 93,
  ShiftLeft: 160,
  ShiftRight: 161,
  ControlLeft: 162,
  ControlRight: 163,
  AltLeft: 164,
  AltRight: 165,
  Semicolon: 186,
  Equal: 187,
  Comma: 188,
  Minus: 189,
  Period: 190,
  Slash: 191,
  Backquote: 192,
  BracketLeft: 219,
  Backslash: 220,
  BracketRight: 221,
  Quote: 222,
};
export const VK = { ctrl: 162, alt: 164, shift: 160, win: 91, a: 65, c: 67, d: 68, v: 86, x: 88 };

/** Theo vị trí phím trên bàn phím (event.code), 0 là phím lạ */
export function keyOfCode(code: string): number {
  if (NAMED[code]) return NAMED[code];
  const letter = /^Key([A-Z])$/.exec(code) || /^Digit(\d)$/.exec(code);
  if (letter) return letter[1]!.charCodeAt(0);
  const f = /^F(\d{1,2})$/.exec(code);
  return f && Number(f[1]) <= 24 ? 111 + Number(f[1]) : 0;
}
/** Theo một chữ gõ ra, dùng cho tổ hợp như Ctrl và C. 0 là chữ không có phím riêng */
export function keyOfChar(char: string): number {
  if (/^[a-z0-9 ]$/i.test(char)) return char.toUpperCase().charCodeAt(0);
  const at = ";=,-./`[\\]'".indexOf(char);
  return at < 0 ? 0 : [186, 187, 188, 189, 190, 191, 192, 219, 220, 221, 222][at]!;
}
