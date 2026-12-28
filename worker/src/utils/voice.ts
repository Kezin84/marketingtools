/** Ghi âm gửi như tin thoại. Tệp đã được web đổi sẵn sang đúng định dạng của từng nền tảng. */
export interface VoiceInfo {
  ms: number;
  /** Sóng âm: mỗi ký tự là một cột, cao 0 tới 31 viết theo hệ 32 */
  wave: string;
}

const MAX_MS = 30 * 60_000;
const MAX_BARS = 100;

/** undefined = đây không phải tin thoại */
export function readVoice(raw: unknown): VoiceInfo | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { ms, wave } = raw as Record<string, unknown>;
  const length = Math.round(Number(ms));
  if (!(length > 0 && length <= MAX_MS)) return undefined;
  return {
    ms: length,
    wave: typeof wave === 'string' && /^[0-9a-v]*$/.test(wave) ? wave.slice(0, MAX_BARS) : '',
  };
}

/** Độ cao từng cột, từ 0 tới 31 */
export const voiceBars = (voice: VoiceInfo): number[] =>
  [...voice.wave].map((c) => parseInt(c, 32));
