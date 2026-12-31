import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import OpusScript from 'opusscript';

/**
 * Giải mã tệp tin thoại sang PCM 16 kHz một kênh (Float32) để đưa vào TinyASR trên worker:
 * - OGG/Opus (Telegram, WhatsApp): giải mã trực tiếp bằng JS + opusscript, không cần phần mềm ngoài.
 * - WAV: giải mã trực tiếp bằng JS.
 * - M4A/AAC/MP3/WebM (Facebook Page, Messenger, Zalo, Instagram): dùng ffmpeg nếu máy chạy worker có cài sẵn.
 */
const TARGET_RATE = 16_000;
/** Giới hạn tối đa 5 phút để không ngốn RAM khi worker chạy trên điện thoại */
const MAX_SAMPLES = TARGET_RATE * 300;

let ffmpegKnown = false;

export function hasFfmpeg(): boolean {
  // Chưa thấy thì lần sau dò lại, cài ffmpeg xong khỏi phải khởi động lại
  if (ffmpegKnown) return true;
  try {
    const res = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 3_000 });
    ffmpegKnown = res.status === 0;
  } catch {
    ffmpegKnown = false;
  }
  return ffmpegKnown;
}

function resampleLinear(input: Float32Array, fromRate: number): Float32Array {
  if (fromRate === TARGET_RATE || input.length === 0) {
    return input.length > MAX_SAMPLES ? input.subarray(0, MAX_SAMPLES) : input;
  }
  const ratio = fromRate / TARGET_RATE;
  const outLen = Math.min(MAX_SAMPLES, Math.max(1, Math.floor(input.length / ratio)));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[idx] || 0;
    const b = input[Math.min(idx + 1, input.length - 1)] || 0;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

function decodeWav(buf: Buffer): Float32Array | null {
  if (
    buf.length < 44 ||
    buf.toString('ascii', 0, 4) !== 'RIFF' ||
    buf.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    return null;
  }
  let fmt = 0;
  let channels = 1;
  let rate = 16_000;
  let bits = 16;
  let dataStart = -1;
  let dataSize = 0;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    off += 8;
    if (off + size > buf.length) break;
    if (id === 'fmt ' && size >= 16) {
      fmt = buf.readUInt16LE(off);
      channels = buf.readUInt16LE(off + 2);
      rate = buf.readUInt32LE(off + 4);
      bits = buf.readUInt16LE(off + 14);
    } else if (id === 'data') {
      dataStart = off;
      dataSize = size;
      break;
    }
    off += size + (size & 1);
  }
  if (dataStart < 0 || channels < 1 || rate < 4_000) return null;
  const bytesPerSample = bits / 8;
  const frameBytes = bytesPerSample * channels;
  if (!frameBytes) return null;
  const totalFrames = Math.min(
    Math.floor(dataSize / frameBytes),
    Math.ceil((MAX_SAMPLES * rate) / TARGET_RATE)
  );
  const mono = new Float32Array(totalFrames);
  for (let i = 0; i < totalFrames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const p = dataStart + i * frameBytes + c * bytesPerSample;
      if (fmt === 3 && bits === 32) sum += buf.readFloatLE(p);
      else if (fmt === 1 && bits === 16) sum += buf.readInt16LE(p) / 32768;
      else if (fmt === 1 && bits === 8) sum += (buf[p] - 128) / 128;
      else if (fmt === 1 && bits === 24) {
        const v = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16);
        sum += (v & 0x800000 ? v | ~0xffffff : v) / 8_388_608;
      } else return null;
    }
    mono[i] = sum / channels;
  }
  return resampleLinear(mono, rate);
}

/** Tách các gói Opus từ luồng OGG rồi giải mã trực tiếp ở 16 kHz một kênh bằng opusscript */
function decodeOggOpus(buf: Buffer): Float32Array | null {
  if (buf.length < 36 || buf.toString('ascii', 0, 4) !== 'OggS') return null;
  const packets: Buffer[] = [];
  const pending: Buffer[] = [];
  let off = 0;
  while (off + 27 <= buf.length) {
    if (buf.toString('ascii', off, off + 4) !== 'OggS') break;
    const segCount = buf[off + 26];
    const tableEnd = off + 27 + segCount;
    if (tableEnd > buf.length) break;
    let bodyOff = tableEnd;
    for (let i = 0; i < segCount; i++) {
      const len = buf[off + 27 + i];
      if (bodyOff + len > buf.length) return null;
      if (len > 0) pending.push(buf.subarray(bodyOff, bodyOff + len));
      bodyOff += len;
      if (len < 255) {
        if (pending.length) {
          packets.push(pending.length === 1 ? pending[0] : Buffer.concat(pending));
          pending.length = 0;
        }
      }
    }
    off = bodyOff;
  }
  if (packets.length < 2 || packets[0].toString('ascii', 0, 8) !== 'OpusHead') return null;
  const preSkip48k = packets[0].length >= 12 ? packets[0].readUInt16LE(10) : 0;
  const skip16k = Math.round(preSkip48k / 3);

  const opus = new OpusScript(TARGET_RATE, 1, OpusScript.Application.AUDIO);
  const chunks: Int16Array[] = [];
  let total = 0;
  try {
    for (let i = 1; i < packets.length && total < MAX_SAMPLES + skip16k; i++) {
      const p = packets[i];
      if (i === 1 && p.length >= 8 && p.toString('ascii', 0, 8) === 'OpusTags') continue;
      if (!p.length) continue;
      const decoded = opus.decode(p);
      if (!decoded || decoded.length < 2) continue;
      const samples = new Int16Array(decoded.buffer, decoded.byteOffset, decoded.byteLength >> 1);
      chunks.push(new Int16Array(samples));
      total += samples.length;
    }
  } catch {
    return null;
  } finally {
    opus.delete();
  }
  if (total <= skip16k) return null;
  const usable = Math.min(MAX_SAMPLES, total - skip16k);
  const out = new Float32Array(usable);
  let skipped = 0;
  let written = 0;
  for (const ch of chunks) {
    for (let i = 0; i < ch.length && written < usable; i++) {
      if (skipped < skip16k) {
        skipped++;
        continue;
      }
      out[written++] = ch[i] / 32768;
    }
  }
  return written > 0 ? out.subarray(0, written) : null;
}

async function decodeWithFfmpeg(buf: Buffer): Promise<Float32Array | null> {
  if (!hasFfmpeg()) throw new Error('Máy chưa cài ffmpeg nên chưa mở được dạng ghi âm này');
  // M4A thường để mục lục ở cuối tệp, đưa qua ống dẫn thì ffmpeg không đọc được nên phải ghi ra tệp tạm
  const file = path.join(os.tmpdir(), `asr-${crypto.randomUUID()}`);
  fs.writeFileSync(file, buf);
  try {
    return await runFfmpeg(file);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

function runFfmpeg(file: string): Promise<Float32Array | null> {
  return new Promise((resolve) => {
    const proc = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        file,
        '-f',
        'f32le',
        '-ac',
        '1',
        '-ar',
        String(TARGET_RATE),
        '-t',
        '300',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const out: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    const finish = (val: Float32Array | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => {
      proc.kill();
      finish(null);
    }, 25_000);
    proc.stdout.on('data', (chunk: Buffer) => {
      if (bytes + chunk.length <= MAX_SAMPLES * 4) {
        out.push(chunk);
        bytes += chunk.length;
      }
    });
    proc.on('error', () => finish(null));
    proc.on('close', (code) => {
      if (code !== 0 || bytes < 4) return finish(null);
      const joined = Buffer.concat(out, bytes);
      const len = joined.byteLength >> 2;
      const pcm = new Float32Array(len);
      for (let i = 0; i < len; i++) pcm[i] = joined.readFloatLE(i * 4);
      finish(pcm);
    });
  });
}

export async function decodeAudioToPcm16k(buf: Buffer): Promise<Float32Array | null> {
  if (!buf || buf.length < 32) return null;
  if (buf.toString('ascii', 0, 4) === 'OggS') {
    const opus = decodeOggOpus(buf);
    if (opus) return opus;
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF') {
    const wav = decodeWav(buf);
    if (wav) return wav;
  }
  return decodeWithFfmpeg(buf);
}
