import {
  AudioBufferSource,
  BufferTarget,
  Mp4OutputFormat,
  OggOutputFormat,
  Output,
} from 'mediabunny';
import type { VoiceInfo } from '@/types';

/** Telegram và WhatsApp nhận tin thoại dạng ogg, các nền tảng khác nhận m4a */
export type VoiceFormat = 'ogg' | 'm4a';
export interface Sound {
  pcm: Float32Array<ArrayBuffer>;
  rate: number;
}
export interface VoiceClip extends VoiceInfo {
  file: File;
}

const BARS = 64;
const FORMATS = {
  ogg: { codec: 'opus', rate: 48_000, bitrate: 48_000, mime: 'audio/ogg' },
  // Windows chỉ nhận vài mức, thấp nhất dùng chung được là 128 kbps
  m4a: { codec: 'aac', rate: 44_100, bitrate: 128_000, mime: 'audio/mp4' },
} as const;

export const soundMs = (s: Sound): number => Math.round((s.pcm.length / s.rate) * 1000);

/** Đưa âm lượng về cùng một mức, giọng nào cũng nghe rõ như nhau */
export function level({ pcm, rate }: Sound): Sound {
  let peak = 0;
  for (const v of pcm) peak = Math.max(peak, Math.abs(v));
  if (peak < 0.01) return { pcm, rate };
  const gain = Math.min(6, 0.89 / peak);
  return { pcm: pcm.map((v) => v * gain), rate };
}

/** Sóng âm: mỗi ký tự là một cột, cao 0 tới 31 viết theo hệ 32 */
export function waveOf(pcm: Float32Array): string {
  const step = pcm.length / BARS;
  const bars = Array.from({ length: BARS }, (_, i) => {
    let sum = 0;
    const to = Math.floor((i + 1) * step);
    const from = Math.floor(i * step);
    for (let k = from; k < to; k++) sum += pcm[k] * pcm[k];
    return Math.sqrt(sum / Math.max(1, to - from));
  });
  const top = Math.max(...bars) || 1;
  return bars.map((b) => Math.round((b / top) * 31).toString(32)).join('');
}

async function toBuffer({ pcm, rate }: Sound, target: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(
    1,
    Math.max(1, Math.ceil((pcm.length * target) / rate)),
    target
  );
  const buffer = ctx.createBuffer(1, pcm.length, rate);
  buffer.copyToChannel(pcm, 0);
  const node = ctx.createBufferSource();
  node.buffer = buffer;
  node.connect(ctx.destination);
  node.start();
  return ctx.startRendering();
}

export async function makeClip(sound: Sound, format: VoiceFormat): Promise<VoiceClip> {
  const f = FORMATS[format];
  const buffer = await toBuffer(sound, f.rate);
  const target = new BufferTarget();
  const output = new Output({
    format:
      format === 'ogg' ? new OggOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target,
  });
  const source = new AudioBufferSource({ codec: f.codec, bitrate: f.bitrate });
  output.addAudioTrack(source);
  try {
    await output.start();
    await source.add(buffer);
    await output.finalize();
  } catch {
    throw new Error('Trình duyệt này chưa làm được tin thoại. Hãy dùng Chrome hoặc Edge bản mới');
  }
  return {
    file: new File([target.buffer!], `ghi-am-${Date.now()}.${format}`, { type: f.mime }),
    ms: soundMs(sound),
    wave: waveOf(sound.pcm),
  };
}

/** Đọc một tệp âm thanh có sẵn */
export async function readSound(file: Blob): Promise<Sound> {
  const ctx = new OfflineAudioContext(1, 1, 48_000);
  const got = await ctx.decodeAudioData(await file.arrayBuffer()).catch(() => null);
  if (!got) throw new Error('Trình duyệt này không đọc được ghi âm này');
  return { pcm: got.getChannelData(0).slice(), rate: got.sampleRate };
}

/** Đang ghi âm bằng micro */
export interface Recording {
  /** Độ to lúc này, 0 tới 1 */
  loudness: () => number;
  finish: () => Promise<Sound>;
  drop: () => void;
}

export async function record(): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia)
    throw new Error('Trình duyệt này không cho ghi âm. Hãy mở SUPER SONAI bằng địa chỉ https');
  const stream = await navigator.mediaDevices
    .getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
    .catch((err: DOMException) => {
      throw new Error(
        err.name === 'NotFoundError'
          ? 'Máy này không có micro'
          : 'Chưa được dùng micro. Bấm biểu tượng ổ khóa cạnh địa chỉ web rồi cho phép Micro'
      );
    });
  const ctx = new AudioContext();
  const meter = ctx.createAnalyser();
  meter.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(meter);
  const frame = new Float32Array(meter.fftSize);
  const recorder = new MediaRecorder(stream);
  const parts: Blob[] = [];
  recorder.ondataavailable = (e) => void parts.push(e.data);
  const stopped = new Promise<void>((r) => (recorder.onstop = () => r()));
  const close = (): void => {
    if (recorder.state !== 'inactive') recorder.stop();
    stream.getTracks().forEach((t) => t.stop());
  };
  recorder.start();
  return {
    loudness: () => {
      meter.getFloatTimeDomainData(frame);
      return Math.min(1, Math.sqrt(frame.reduce((s, v) => s + v * v, 0) / frame.length) * 5);
    },
    finish: async () => {
      close();
      await stopped;
      try {
        const got = await ctx.decodeAudioData(await new Blob(parts).arrayBuffer());
        return level({ pcm: got.getChannelData(0).slice(), rate: got.sampleRate });
      } finally {
        void ctx.close();
      }
    },
    drop: () => {
      close();
      void ctx.close();
    },
  };
}
