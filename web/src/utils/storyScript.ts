import type { StoryScheduleDoc, StoryScriptDoc, StoryScriptScheduleConfig } from '@/types';
import { sayMoment } from '@/utils/postCalendar';
import { formatYmdVN, generateDailyIntervalTimes } from '@/utils/composerDraft';

export function createDefaultStoryScheduleConfig(
  overrides?: Partial<StoryScriptScheduleConfig>
): StoryScriptScheduleConfig {
  return {
    mode: 'daily',
    slotMode: 'single',
    timeOfDay: '09:00',
    multiTimes: ['08:30', '12:00', '18:00', '20:00'],
    slotStartTime: '08:00',
    slotEndTime: '22:00',
    slotRepeatValue: 4,
    slotRepeatUnit: 'hours',
    daysOfWeek: [1, 2, 3, 4, 5, 6],
    intervalValue: 6,
    intervalUnit: 'hours',
    intervalStartTime: '',
    endDaysSpan: null,
    ...overrides,
  };
}

export function getStorySlotRepeatStepMinutes(config: StoryScriptScheduleConfig): number {
  const raw = Math.max(1, Math.floor(Number(config.slotRepeatValue) || 1));
  return config.slotRepeatUnit === 'hours' ? raw * 60 : Math.max(15, raw);
}

export function getStorySlotGeneratedTimes(config: StoryScriptScheduleConfig): string[] {
  return generateDailyIntervalTimes(
    config.slotStartTime,
    config.slotEndTime,
    getStorySlotRepeatStepMinutes(config)
  );
}

export function getStoryEffectiveTimeSlots(config: StoryScriptScheduleConfig): string[] {
  if (config.slotMode === 'single') {
    return /^\d{2}:\d{2}$/.test(config.timeOfDay) ? [config.timeOfDay] : [];
  }
  if (config.slotMode === 'interval_slots') {
    return getStorySlotGeneratedTimes(config);
  }
  return [...new Set(config.multiTimes)].sort();
}

export function getStoryIntervalMinutes(config: StoryScriptScheduleConfig): number {
  const raw = Math.max(1, Math.floor(Number(config.intervalValue) || 1));
  return config.intervalUnit === 'hours' ? raw * 60 : Math.max(15, raw);
}

const DAY_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
interface StoryTimes {
  mode: StoryScriptScheduleConfig['mode'];
  slots: string[];
  days: number[];
  minutes: number;
  /** Mốc của lịch chạy một lần */
  at?: number | null;
  end?: string | null;
}
/** "Hằng ngày lúc 09:00", "T2, T4 lúc 20:00", "Cách 6 giờ", "20:00 hôm nay" */
function sayTimes(t: StoryTimes): string {
  if (t.mode === 'once') return t.at ? sayMoment(t.at) : 'Một lần';
  const end = t.end ? `, tới ${formatYmdVN(t.end)}` : '';
  if (t.mode === 'interval') {
    return `Cách ${t.minutes % 60 ? `${t.minutes} phút` : `${t.minutes / 60} giờ`}${end}`;
  }
  const days =
    t.mode === 'daily' || t.days.length === 7
      ? 'Hằng ngày'
      : [...t.days]
          .sort((a, b) => (a || 7) - (b || 7))
          .map((d) => DAY_SHORT[d])
          .join(', ');
  if (!t.slots.length) return `${days}${end}`;
  return t.slots.length > 3
    ? `${days}, ${t.slots.length} lần mỗi ngày${end}`
    : `${days} lúc ${t.slots.join(', ')}${end}`;
}
export const sayStoryConfig = (
  c: StoryScriptScheduleConfig,
  at?: number | null,
  end?: string | null
): string =>
  sayTimes({
    mode: c.mode,
    slots: getStoryEffectiveTimeSlots(c),
    days: c.daysOfWeek,
    minutes: getStoryIntervalMinutes(c),
    at,
    end,
  });
export const sayStorySchedule = (s: StoryScheduleDoc): string =>
  sayTimes({
    mode: s.mode,
    slots: s.timeSlots?.length ? s.timeSlots : s.timeOfDay ? [s.timeOfDay] : [],
    days: s.daysOfWeek || [],
    minutes: Math.max(15, Number(s.intervalMinutes || 360)),
    at: s.nextRunAt,
    end: s.endDate,
  });
