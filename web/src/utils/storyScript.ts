import type { StoryScheduleDoc, StoryScriptDoc, StoryScriptScheduleConfig } from '@/types';
import {
  formatYmdVN,
  generateDailyIntervalTimes,
} from '@/utils/composerDraft';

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

export function describeStoryScriptSchedule(script: StoryScriptDoc): string {
  const cfg = script.scheduleConfig;
  if (!cfg) return `Nghỉ ${script.delayMinSec}–${script.delayMaxSec}s`;
  const endTxt = cfg.endDaysSpan ? ` (${cfg.endDaysSpan} ngày)` : '';
  if (cfg.mode === 'interval') {
    const unitLabel = cfg.intervalUnit === 'minutes' ? 'p' : 'h';
    return `Lặp mỗi ${cfg.intervalValue || 6}${unitLabel}${endTxt}`;
  }
  if (cfg.mode === 'once') {
    return 'Hẹn 1 lần';
  }
  const prefix = cfg.mode === 'weekly' ? 'Tuần' : 'Hàng ngày';
  if (cfg.slotMode === 'interval_slots') {
    const unitLabel = cfg.slotRepeatUnit === 'minutes' ? 'p' : 'h';
    return `${prefix} · ${cfg.slotStartTime || '08:00'} mỗi ${cfg.slotRepeatValue || 4}${unitLabel}${endTxt}`;
  }
  if (cfg.slotMode === 'multi') {
    return `${prefix} · ${cfg.multiTimes?.length || 0} giờ/ngày${endTxt}`;
  }
  return `${prefix} lúc ${cfg.timeOfDay || '09:00'}${endTxt}`;
}

export function describeStoryScheduleSummary(sc: StoryScheduleDoc): string {
  const endTxt = sc.endDate ? ` · tới ${formatYmdVN(sc.endDate)}` : '';
  if (sc.mode === 'once') return 'Hẹn 1 lần';
  if (sc.mode === 'interval') {
    const mins = Math.max(15, Number(sc.intervalMinutes || 360));
    const step = mins >= 60 && mins % 60 === 0 ? `${mins / 60} giờ` : `${mins} phút`;
    const fromTxt = sc.timeOfDay ? ` (từ ${sc.timeOfDay})` : '';
    return `Mỗi ${step}${fromTxt}${endTxt}`;
  }
  const prefix = sc.mode === 'weekly' ? 'Theo tuần' : 'Hàng ngày';
  const slots =
    Array.isArray(sc.timeSlots) && sc.timeSlots.length > 0
      ? sc.timeSlots
      : sc.timeOfDay
        ? [sc.timeOfDay]
        : [];
  if (slots.length === 0) return `${prefix}${endTxt}`;
  if (slots.length === 1) return `${prefix} lúc ${slots[0]}${endTxt}`;
  return `${prefix} · ${slots.length} giờ (${slots[0]}–${slots[slots.length - 1]})${endTxt}`;
}
