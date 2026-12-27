import { ref } from 'vue';
import { detectIsAppleWebKit } from '@/utils/pwa';
import { decodeAudio, scheduleClip } from '@/utils/ringtoneClip';

/**
 * In-app ringtones. Every built-in tone is synthesized with Web Audio (no audio files to download or
 * license); the melodies used are original or public domain.
 *
 * These only play while SUPER SONAI is open: browsers do not let a website choose the sound of a
 * background push notification, so the OS notification sound is used there.
 */

type Voice =
  | 'marimba'
  | 'bell'
  | 'epiano'
  | 'pluck'
  | 'chip'
  | 'bass'
  | 'whistle'
  | 'bubble'
  | 'knock'
  | 'kick'
  | 'hat';

interface Note {
  voice: Voice;
  /** Start, in beats */
  at: number;
  /** MIDI note number (ignored by kick & hat) */
  midi: number;
  /** Length, in beats */
  len: number;
  vel: number;
  /** Glide target (whistle only) */
  glideTo?: number;
}

/** Schedules the whole tone at `t0` and returns its length in seconds. */
type ToneRenderer = (ctx: BaseAudioContext, out: AudioNode, t0: number) => number;

export type RingtoneGroup = 'platform' | 'trending' | 'message' | 'melody';

export interface Ringtone {
  id: string;
  name: string;
  desc: string;
  group: RingtoneGroup;
  render: ToneRenderer;
}

export const DEFAULT_RINGTONE_ID = 'classic';

const midiToHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

function envelope(
  ctx: BaseAudioContext,
  out: AudioNode,
  t: number,
  peak: number,
  decay: number,
  attack = 0.004
): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  g.connect(out);
  return g;
}

function osc(
  ctx: BaseAudioContext,
  dest: AudioNode,
  type: OscillatorType,
  hz: number,
  t: number,
  stopAt: number
): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(hz, t);
  o.connect(dest);
  o.start(t);
  o.stop(stopAt);
  return o;
}

function noise(ctx: BaseAudioContext, dest: AudioNode, t: number, dur: number): void {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(dest);
  src.start(t);
}

function playNote(ctx: BaseAudioContext, out: AudioNode, n: Note, t: number, dur: number): void {
  const hz = midiToHz(n.midi);
  const partial = (type: OscillatorType, ratio: number, peak: number, decay: number) =>
    osc(ctx, envelope(ctx, out, t, peak * n.vel, decay), type, hz * ratio, t, t + decay + 0.05);

  switch (n.voice) {
    case 'marimba':
      partial('sine', 1, 0.5, 0.42);
      partial('sine', 3.93, 0.14, 0.09);
      break;
    case 'bell':
      partial('sine', 1, 0.36, 1.1);
      partial('sine', 2.76, 0.12, 0.5);
      partial('sine', 5.4, 0.05, 0.22);
      break;
    case 'epiano':
      partial('sine', 1, 0.36, Math.max(dur, 0.5));
      partial('triangle', 2, 0.07, 0.3);
      break;
    case 'pluck': {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 2;
      filter.frequency.setValueAtTime(Math.min(hz * 7, 9000), t);
      filter.frequency.exponentialRampToValueAtTime(hz * 1.2, t + 0.22);
      filter.connect(envelope(ctx, out, t, 0.34 * n.vel, 0.28));
      osc(ctx, filter, 'sawtooth', hz, t, t + 0.35).detune.value = 6;
      osc(ctx, filter, 'sawtooth', hz, t, t + 0.35).detune.value = -6;
      break;
    }
    case 'chip': {
      const g = ctx.createGain();
      const peak = 0.16 * n.vel;
      g.gain.setValueAtTime(peak, t);
      g.gain.setValueAtTime(peak, t + dur * 0.75);
      g.gain.linearRampToValueAtTime(0.0001, t + dur * 0.95);
      g.connect(out);
      osc(ctx, g, 'square', hz, t, t + dur);
      break;
    }
    case 'bass':
      partial('triangle', 1, 0.42, Math.max(dur, 0.2));
      break;
    case 'whistle': {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.42 * n.vel, t + 0.04);
      g.gain.setValueAtTime(0.42 * n.vel, t + dur * 0.7);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      g.connect(out);
      const o = osc(ctx, g, 'sine', hz, t, t + dur + 0.02);
      if (n.glideTo) o.frequency.exponentialRampToValueAtTime(midiToHz(n.glideTo), t + dur * 0.8);
      break;
    }
    case 'bubble': {
      const o = osc(ctx, envelope(ctx, out, t, 0.6 * n.vel, 0.13), 'sine', hz, t, t + 0.2);
      o.frequency.exponentialRampToValueAtTime(hz * 2.2, t + 0.1);
      break;
    }
    case 'knock': {
      const o = osc(ctx, envelope(ctx, out, t, 0.85 * n.vel, 0.11, 0.002), 'triangle', hz, t, t + 0.18);
      o.frequency.exponentialRampToValueAtTime(hz * 0.6, t + 0.08);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1400;
      filter.connect(envelope(ctx, out, t, 0.5 * n.vel, 0.03, 0.001));
      noise(ctx, filter, t, 0.05);
      break;
    }
    case 'kick': {
      const o = osc(ctx, envelope(ctx, out, t, 0.6 * n.vel, 0.2, 0.002), 'sine', 160, t, t + 0.26);
      o.frequency.exponentialRampToValueAtTime(48, t + 0.1);
      break;
    }
    case 'hat': {
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 7000;
      filter.connect(envelope(ctx, out, t, 0.16 * n.vel, 0.045, 0.001));
      noise(ctx, filter, t, 0.06);
      break;
    }
  }
}

function sequence(bpm: number, ...tracks: Note[][]): ToneRenderer {
  return (ctx, out, t0) => {
    const beat = 60 / bpm;
    let end = 0;
    for (const n of tracks.flat()) {
      playNote(ctx, out, n, t0 + n.at * beat, n.len * beat);
      end = Math.max(end, (n.at + n.len) * beat);
    }
    return end + 0.6;
  };
}

/** Melody as [midi, beats] pairs played back to back; midi 0 is a rest. */
function line(voice: Voice, pairs: Array<[number, number]>, vel = 1, start = 0): Note[] {
  const notes: Note[] = [];
  let at = start;
  for (const [midi, len] of pairs) {
    if (midi > 0) notes.push({ voice, at, midi, len, vel });
    at += len;
  }
  return notes;
}

/** Evenly spaced notes; midi 0 is a rest. */
function steps(voice: Voice, step: number, midis: number[], vel = 1): Note[] {
  return line(voice, midis.map((m): [number, number] => [m, step]), vel);
}

function chord(voice: Voice, at: number, midis: number[], len: number, vel = 1): Note[] {
  return midis.map((midi) => ({ voice, at, midi, len, vel }));
}

function beats(voice: 'kick' | 'hat', ats: number[], vel = 1): Note[] {
  return ats.map((at) => ({ voice, at, midi: 60, len: 0.25, vel }));
}

/** The original SUPER SONAI "ting". */
const renderClassic: ToneRenderer = (ctx, out, t) => {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, t);
  gain.gain.exponentialRampToValueAtTime(0.28, t + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
  gain.connect(out);
  osc(ctx, gain, 'sine', 880, t, t + 0.4).frequency.exponentialRampToValueAtTime(1174.66, t + 0.12);
  osc(ctx, gain, 'triangle', 1318.5, t + 0.08, t + 0.4);
  return 0.4;
};

const MARIMBA_RIFF = [67, 72, 76, 79, 0, 76, 79, 84, 0, 81, 79, 76, 72, 0, 74, 72];

export const RINGTONES: Ringtone[] = [
  // ---------- Inspired by chat platforms (own compositions, not their sound files) ----------
  {
    id: 'zalo',
    name: 'Zalo',
    desc: 'Tin nhắn mới, hai nốt sáng',
    group: 'platform',
    render: sequence(
      120,
      line('bubble', [[74, 0.2]], 0.7),
      line('bell', [[79, 0.28], [86, 0.8]], 0.9, 0.16)
    ),
  },
  {
    id: 'zalo_call',
    name: 'Zalo gọi đến',
    desc: 'Cuộc gọi, rộn ràng lặp lại',
    group: 'platform',
    render: sequence(
      140,
      steps('marimba', 0.5, [74, 78, 81, 86, 81, 78, 0, 0, 74, 78, 81, 86, 81, 78]),
      chord('epiano', 0, [50, 57], 3, 0.5),
      chord('epiano', 4, [55, 59], 3, 0.5)
    ),
  },
  {
    id: 'telegram',
    name: 'Telegram',
    desc: 'Tin nhắn mới, gọn và êm',
    group: 'platform',
    render: sequence(
      120,
      line('marimba', [[76, 0.16], [83, 0.6]], 1.1),
      line('epiano', [[64, 0.6]], 0.5)
    ),
  },
  {
    id: 'telegram_call',
    name: 'Telegram gọi đến',
    desc: 'Cuộc gọi, nhịp êm đều',
    group: 'platform',
    render: sequence(
      110,
      line('epiano', [[71, 0.5], [76, 0.5], [80, 1], [0, 1], [71, 0.5], [76, 0.5], [81, 1]]),
      chord('epiano', 0, [52, 59], 2, 0.4),
      chord('epiano', 3, [49, 57], 2, 0.4)
    ),
  },
  {
    id: 'messenger',
    name: 'Messenger',
    desc: 'Tin nhắn mới, tiếng bong bóng nảy',
    group: 'platform',
    render: sequence(
      120,
      line('bubble', [[72, 0.2], [79, 0.2]], 0.9),
      line('bell', [[91, 0.6]], 0.6, 0.4)
    ),
  },
  {
    id: 'messenger_call',
    name: 'Messenger gọi đến',
    desc: 'Cuộc gọi, giai điệu tươi vui',
    group: 'platform',
    render: sequence(
      124,
      steps('pluck', 0.5, [72, 76, 79, 76, 81, 79, 0, 0, 72, 76, 79, 76, 83, 84], 0.9),
      line('bass', [[48, 2], [53, 2], [48, 2], [55, 1]], 0.6)
    ),
  },
  {
    id: 'facebook',
    name: 'Facebook',
    desc: 'Thông báo mới, ba nốt nhẹ',
    group: 'platform',
    render: sequence(120, line('epiano', [[81, 0.22], [77, 0.22], [84, 0.8]])),
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    desc: 'Tin nhắn mới, ba tiếng gõ nhanh',
    group: 'platform',
    render: sequence(120, line('marimba', [[84, 0.18], [79, 0.18], [88, 0.5]])),
  },

  // ---------- Trending styles ----------
  {
    id: 'marimba',
    name: 'Marimba',
    desc: 'Gõ gỗ rộn ràng, kiểu chuông iPhone',
    group: 'trending',
    render: sequence(132, steps('marimba', 0.5, MARIMBA_RIFF)),
  },
  {
    id: 'marimba_remix',
    name: 'Marimba Remix',
    desc: 'Marimba thêm trống và bass cực cuốn',
    group: 'trending',
    render: sequence(
      126,
      steps('marimba', 0.5, MARIMBA_RIFF, 0.85),
      beats('kick', [0, 1, 2, 3, 4, 5, 6, 7]),
      beats('hat', [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5]),
      line('bass', [[0, 0.5], [48, 0.5], [0, 0.5], [48, 0.5], [0, 0.5], [45, 0.5], [0, 0.5], [45, 0.5], [0, 0.5], [41, 0.5], [0, 0.5], [41, 0.5], [0, 0.5], [43, 0.5], [0, 0.5], [43, 0.5]], 0.7)
    ),
  },
  {
    id: 'edm_bounce',
    name: 'EDM Bounce',
    desc: 'Nhịp nhảy sôi động kiểu TikTok',
    group: 'trending',
    render: sequence(
      128,
      steps('pluck', 0.5, [69, 0, 69, 72, 0, 69, 76, 0, 74, 0, 74, 72, 0, 67, 69, 0]),
      beats('kick', [0, 1, 2, 3, 4, 5, 6, 7]),
      beats('hat', [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5]),
      line('bass', [[45, 2], [41, 2], [48, 2], [43, 2]], 0.6)
    ),
  },
  {
    id: 'tropical',
    name: 'Tropical House',
    desc: 'Tươi sáng, cảm giác đi biển',
    group: 'trending',
    render: sequence(
      112,
      line('pluck', [[76, 0.75], [79, 0.75], [81, 0.5], [79, 0.75], [76, 0.75], [74, 0.5], [72, 0.75], [74, 0.75], [76, 0.5], [72, 1.5]], 0.85),
      chord('epiano', 0, [57, 60, 64], 2, 0.4),
      chord('epiano', 2, [53, 57, 60], 2, 0.4),
      chord('epiano', 4, [48, 52, 55], 2, 0.4),
      beats('kick', [0, 1, 2, 3, 4, 5], 0.7)
    ),
  },
  {
    id: 'lofi',
    name: 'Lofi Chill',
    desc: 'Êm dịu, không giật mình khi làm việc',
    group: 'trending',
    render: sequence(
      84,
      chord('epiano', 0, [53, 57, 60, 64], 2, 0.5),
      chord('epiano', 2, [52, 55, 59, 62], 2, 0.5),
      line('epiano', [[76, 0.5], [72, 0.5], [79, 1], [74, 0.5], [71, 0.5], [67, 1]], 0.7),
      beats('kick', [0, 2], 0.6),
      beats('hat', [1, 3], 0.7)
    ),
  },
  {
    id: 'game_8bit',
    name: 'Game 8-bit',
    desc: 'Tiếng máy điện tử băng ngày xưa',
    group: 'trending',
    render: sequence(
      150,
      steps('chip', 0.25, [60, 64, 67, 72, 0, 67, 72, 76, 62, 65, 69, 74, 0, 74, 76, 79]),
      [{ voice: 'chip', at: 4, midi: 84, len: 1, vel: 1 }]
    ),
  },

  // ---------- Short message tones ----------
  {
    id: DEFAULT_RINGTONE_ID,
    name: 'Ting',
    desc: 'Chuông mặc định của SUPER SONAI',
    group: 'message',
    render: renderClassic,
  },
  {
    id: 'tri_tone',
    name: 'Ba nốt',
    desc: 'Ba nốt nhanh gọn, dễ nhận ra',
    group: 'message',
    render: sequence(240, steps('bell', 0.5, [79, 76, 84])),
  },
  {
    id: 'cash',
    name: 'Ting ting tiền về',
    desc: 'Như báo nhận chuyển khoản',
    group: 'message',
    render: sequence(120, line('bell', [[88, 0.3], [93, 0.8]])),
  },
  {
    id: 'bubble',
    name: 'Bong bóng',
    desc: 'Tiếng “póc” nhẹ kiểu app chat',
    group: 'message',
    render: sequence(120, line('bubble', [[69, 0.22], [76, 0.3]])),
  },
  {
    id: 'crystal',
    name: 'Pha lê',
    desc: 'Trong trẻo, ngân dài',
    group: 'message',
    render: sequence(120, line('bell', [[84, 0.18], [88, 0.18], [91, 0.18], [96, 1]], 0.8)),
  },
  {
    id: 'knock',
    name: 'Cốc cốc',
    desc: 'Gõ cửa, nghe rõ chỗ ồn',
    group: 'message',
    render: sequence(120, line('knock', [[62, 0.32], [62, 0.32], [65, 0.4]])),
  },
  {
    id: 'whistle',
    name: 'Huýt sáo',
    desc: 'Huýt gọi vui tai',
    group: 'message',
    render: sequence(120, [
      { voice: 'whistle', at: 0, midi: 81, glideTo: 88, len: 0.4, vel: 0.55 },
      { voice: 'whistle', at: 0.5, midi: 91, glideTo: 81, len: 0.7, vel: 0.55 },
    ]),
  },

  // ---------- Well-known public domain melodies ----------
  {
    id: 'gran_vals',
    name: 'Cục gạch huyền thoại',
    desc: 'Điệu Gran Vals (Tárrega) thời phím bấm',
    group: 'melody',
    render: sequence(
      200,
      line('chip', [[88, 0.5], [86, 0.5], [78, 1], [80, 1], [85, 0.5], [83, 0.5], [74, 1], [76, 1], [83, 0.5], [81, 0.5], [73, 1], [76, 1], [81, 2]])
    ),
  },
  {
    id: 'fur_elise',
    name: 'Für Elise',
    desc: 'Beethoven, bản hộp nhạc',
    group: 'melody',
    render: sequence(
      150,
      line('bell', [[88, 0.5], [87, 0.5], [88, 0.5], [87, 0.5], [88, 0.5], [83, 0.5], [86, 0.5], [84, 0.5], [81, 1.5]], 0.8)
    ),
  },
  {
    id: 'jingle_bells',
    name: 'Jingle Bells',
    desc: 'Không khí Giáng sinh',
    group: 'melody',
    render: sequence(
      200,
      line('bell', [[76, 1], [76, 1], [76, 2], [76, 1], [76, 1], [76, 2], [76, 1], [79, 1], [72, 1.5], [74, 0.5], [76, 2]], 0.8)
    ),
  },
];

export function getRingtone(id?: string | null): Ringtone {
  return (
    RINGTONES.find((r) => r.id === id) || RINGTONES.find((r) => r.id === DEFAULT_RINGTONE_ID)!
  );
}

export const CUSTOM_RINGTONE_PREFIX = 'custom_';

export function isCustomRingtone(id?: string | null): id is string {
  return Boolean(id?.startsWith(CUSTOM_RINGTONE_PREFIX));
}

type CustomAudioLoader = (id: string) => Promise<Uint8Array | null>;
let loadCustomAudio: CustomAudioLoader | null = null;
const customBuffers = new Map<string, Promise<AudioBuffer>>();

/** Tells this module where the audio of uploaded ringtones is stored. */
export function setCustomRingtoneLoader(loader: CustomAudioLoader): void {
  loadCustomAudio = loader;
}

export function preloadCustomRingtone(id: string): Promise<AudioBuffer> {
  let pending = customBuffers.get(id);
  if (!pending) {
    pending = (async () => {
      const bytes = await loadCustomAudio?.(id);
      if (!bytes) throw new Error('chuông không còn tồn tại');
      return decodeAudio(new Uint8Array(bytes).buffer);
    })();
    customBuffers.set(id, pending);
    // Let a failed download be tried again next time
    pending.catch(() => customBuffers.delete(id));
  }
  return pending;
}

/** The uploaded tone, or null when it cannot be ready in time to ring. */
function customBufferInTime(id: string): Promise<AudioBuffer | null> {
  return Promise.race([
    preloadCustomRingtone(id).catch(() => null),
    new Promise<null>((resolve) => window.setTimeout(() => resolve(null), MAX_START_DELAY_MS)),
  ]);
}

/** Id of the ringtone currently sounding (for play/stop buttons). */
export const playingRingtoneId = ref<string | null>(null);

/** Value of playingRingtoneId while the custom ringtone editor is previewing. */
export const CLIP_PREVIEW_ID = 'clip_preview';

const MASTER_GAIN = 0.5;
/** Drop an alert the browser held back this long instead of ringing late. */
const MAX_START_DELAY_MS = 1500;

let audioCtx: AudioContext | null = null;
let current: { out: GainNode; timer: number } | null = null;
let playSeq = 0;

function getAudioContext(): AudioContext | null {
  if (!audioCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  return audioCtx;
}

export function stopRingtone(): void {
  playSeq++;
  playingRingtoneId.value = null;
  if (!current || !audioCtx) return;
  const { out, timer } = current;
  current = null;
  window.clearTimeout(timer);
  out.gain.setTargetAtTime(0, audioCtx.currentTime, 0.015);
  window.setTimeout(() => out.disconnect(), 120);
}

async function startTone(id: string, render: ToneRenderer, seq: number): Promise<void> {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state !== 'running') {
    const askedAt = Date.now();
    await ctx.resume();
    if (Date.now() - askedAt > MAX_START_DELAY_MS) return;
  }
  // Another tone was started (or stopped) while this one was getting ready
  if (seq !== playSeq) return;

  const out = ctx.createGain();
  out.gain.value = MASTER_GAIN;
  out.connect(ctx.destination);
  const seconds = render(ctx, out, ctx.currentTime + 0.02);

  playingRingtoneId.value = id;
  const timer = window.setTimeout(() => {
    out.disconnect();
    current = null;
    playingRingtoneId.value = null;
  }, seconds * 1000 + 100);
  current = { out, timer };
}

export async function playRingtone(id?: string | null): Promise<void> {
  try {
    stopRingtone();
    const seq = playSeq;
    const buffer = isCustomRingtone(id) ? await customBufferInTime(id) : null;
    if (id && buffer) {
      const render: ToneRenderer = (ctx, out, t0) => {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(out);
        src.start(t0);
        return buffer.duration;
      };
      await startTone(id, render, seq);
    } else {
      // Also covers an uploaded tone that was deleted or cannot be reached: never stay silent
      const tone = getRingtone(id);
      await startTone(tone.id, tone.render, seq);
    }
  } catch {
    // Ignore autoplay-blocked audio errors
  }
}

const CALL_WAIT_ID = 'call_wait';
/** Một nhịp tút chờ máy khi gọi đi: kêu 1 giây, nghỉ 4 giây */
export async function playCallWait(): Promise<void> {
  try {
    stopRingtone();
    const render: ToneRenderer = (ctx, out, t0) => {
      const tone = ctx.createOscillator();
      const level = ctx.createGain();
      tone.frequency.value = 425;
      level.gain.setValueAtTime(0, t0);
      level.gain.linearRampToValueAtTime(0.18, t0 + 0.02);
      level.gain.setValueAtTime(0.18, t0 + 0.98);
      level.gain.linearRampToValueAtTime(0, t0 + 1);
      tone.connect(level).connect(out);
      tone.start(t0);
      tone.stop(t0 + 1);
      return 5;
    };
    await startTone(CALL_WAIT_ID, render, playSeq);
  } catch {
    // Trình duyệt chưa cho phát tiếng
  }
}

export async function playClipPreview(
  buffer: AudioBuffer,
  start: number,
  seconds: number
): Promise<void> {
  try {
    stopRingtone();
    const render: ToneRenderer = (ctx, out, t0) => {
      scheduleClip(ctx, out, buffer, start, seconds, t0);
      return seconds;
    };
    await startTone(CLIP_PREVIEW_ID, render, playSeq);
  } catch {
    // Ignore autoplay-blocked audio errors
  }
}

/**
 * Phones keep audio locked until the user touches the page, so unlock it on touch; otherwise
 * incoming messages would stay silent. After the app was in the background, iOS can leave the
 * context stuck in "interrupted", or "running" without any output, so replace it with a new one.
 */
export function initAudioUnlock(): void {
  let wasHidden = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) wasHidden = true;
  });
  const unlock = () => {
    if (wasHidden) {
      wasHidden = false;
      if (audioCtx && detectIsAppleWebKit()) {
        stopRingtone();
        void audioCtx.close().catch(() => undefined);
        audioCtx = null;
      }
    }
    const ctx = getAudioContext();
    if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => undefined);
  };
  for (const type of ['touchend', 'click', 'keydown']) {
    window.addEventListener(type, unlock, { capture: true, passive: true });
  }
}
