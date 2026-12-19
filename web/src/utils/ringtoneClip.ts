/** Turns a user's audio file into a short mono WAV small enough for one Firestore document. */

export const MAX_CLIP_SECONDS = 15;
export const MIN_CLIP_SECONDS = 1;
export const MAX_SOURCE_FILE_MB = 25;

/** 15s x 32kHz x 16-bit mono = 960KB, under Firestore's 1MiB document limit. */
const SAMPLE_RATE = 32000;
const FADE_IN = 0.01;
const FADE_OUT = 0.25;

export function decodeAudio(data: ArrayBuffer): Promise<AudioBuffer> {
  return new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(data);
}

export async function decodeAudioFile(file: File): Promise<AudioBuffer> {
  if (file.size > MAX_SOURCE_FILE_MB * 1024 * 1024) {
    throw new Error(`File quá lớn, tối đa ${MAX_SOURCE_FILE_MB}MB.`);
  }
  const data = await file.arrayBuffer();
  let buffer: AudioBuffer;
  try {
    buffer = await decodeAudio(data);
  } catch {
    throw new Error('Không đọc được âm thanh trong file này. Hãy thử file MP3, M4A hoặc WAV.');
  }
  if (buffer.duration < 0.3) throw new Error('File âm thanh quá ngắn.');
  return buffer;
}

/** Gain that brings a clip to about the same loudness as the built-in tones, without clipping. */
function clipLevel(buffer: AudioBuffer, start: number, seconds: number): number {
  const from = Math.floor(start * buffer.sampleRate);
  const to = Math.min(buffer.length, Math.ceil((start + seconds) * buffer.sampleRate));
  let peak = 0;
  let energy = 0;
  let count = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = from; i < to; i++) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
      energy += v * v;
      count++;
    }
  }
  if (peak < 0.001) return 1;
  return Math.min(0.14 / Math.sqrt(energy / count), 0.95 / peak);
}

/** Schedules part of `buffer` with short fades so the cut does not click. */
export function scheduleClip(
  ctx: BaseAudioContext,
  out: AudioNode,
  buffer: AudioBuffer,
  start: number,
  seconds: number,
  t0: number
): void {
  const level = clipLevel(buffer, start, seconds);
  const fadeOut = Math.min(FADE_OUT, seconds / 3);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(level, t0 + FADE_IN);
  g.gain.setValueAtTime(level, t0 + seconds - fadeOut);
  g.gain.linearRampToValueAtTime(0, t0 + seconds);
  src.connect(g);
  g.connect(out);
  src.start(t0, start, seconds);
}

export async function exportClip(
  buffer: AudioBuffer,
  start: number,
  seconds: number
): Promise<Uint8Array> {
  const ctx = new OfflineAudioContext(1, Math.ceil(seconds * SAMPLE_RATE), SAMPLE_RATE);
  scheduleClip(ctx, ctx.destination, buffer, start, seconds, 0);
  const samples = (await ctx.startRendering()).getChannelData(0);

  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i);
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  }
  return bytes;
}
