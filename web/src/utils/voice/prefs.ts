import { reactive } from 'vue';
import { korva } from '@/utils/voice/korva';

/** Giọng và tốc độ của từng nick, nhớ trên máy này. Nick chưa chọn thì theo giọng chung. */
export interface VoicePref {
  voice: string;
  speed: number;
}
export const SPEEDS = [
  { value: 0.88, name: 'Chậm' },
  { value: 1, name: 'Vừa' },
  { value: 1.15, name: 'Nhanh' },
];

const KEY = 'telehub_voice_prefs';
const COMMON = 'chung';

function readSaved(): Record<string, VoicePref> {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    return {};
  }
}
const saved = reactive(readSaved());

export function voicePref(nick = COMMON): VoicePref {
  const pref = saved[nick] || saved[COMMON];
  const voice = [pref?.voice, 'khanh_vy'].find((v) => v && korva.voices.includes(v));
  return { voice: voice || korva.voices[0] || '', speed: pref?.speed || 1 };
}
export function setVoicePref(patch: Partial<VoicePref>, nick = COMMON): void {
  saved[nick] = { ...voicePref(nick), ...patch };
  localStorage.setItem(KEY, JSON.stringify(saved));
}
