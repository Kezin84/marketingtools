import type { BrowserContext } from 'playwright-core';
import type { LiveSessionInfo, ProfileStatus } from './types.js';

/**
 * Sổ ghi chung các kịch bản đang chạy hoặc đang chờ lượt.
 * Phần mở tay và phần kịch bản đều hỏi ở đây để không mở trùng một hồ sơ.
 * Một hồ sơ có thể có nhiều kịch bản xếp hàng, nhưng mỗi lúc chỉ một cái được chạy.
 */
export interface ScriptEntry {
  runId: string;
  targetId: string;
  started: boolean;
  stop: () => void;
  live: () => LiveSessionInfo;
  context: () => BrowserContext | null;
  /** Tình trạng nick trước khi chạy, vì lúc chạy trạng thái đã đổi thành đang chạy */
  statusBefore: () => ProfileStatus | undefined;
}

const entries = new Map<string, ScriptEntry>();
const slotListeners = new Set<() => void>();
let paused = false;

export function registerScript(entry: ScriptEntry): void {
  entries.set(entry.runId, entry);
}

export function markScriptStarted(runId: string): void {
  const e = entries.get(runId);
  if (e) e.started = true;
}

export function releaseScript(runId: string): void {
  entries.delete(runId);
}

/** Hồ sơ đang có kịch bản chạy hoặc chờ lượt */
export function isWorkflowTargetBusy(id: string): boolean {
  return [...entries.values()].some((e) => e.targetId === id);
}

/** Kịch bản đang thật sự mở cửa sổ của hồ sơ này */
export function startedScriptOf(id: string): ScriptEntry | undefined {
  return [...entries.values()].find((e) => e.targetId === id && e.started);
}

/** Tình trạng thật của nick khi hồ sơ đang bận với kịch bản */
export function statusUnderScript(id: string): ProfileStatus | undefined {
  for (const e of entries.values()) {
    const status = e.targetId === id ? e.statusBefore() : undefined;
    if (status) return status;
  }
  return undefined;
}

/** Dừng mọi kịch bản đang chạy hoặc đang chờ trên đúng hồ sơ này */
export function stopWorkflowTarget(id: string): void {
  for (const e of [...entries.values()]) if (e.targetId === id) e.stop();
}

/** Số kịch bản đang thật sự chiếm cửa sổ (không tính cái đang chờ lượt) */
export function startedWorkflowCount(): number {
  return [...entries.values()].filter((e) => e.started).length;
}

export function queuedTargetIds(): string[] {
  return [...entries.values()].filter((e) => !e.started).map((e) => e.targetId);
}

export function isPaused(): boolean {
  return paused;
}

export function setPaused(on: boolean): void {
  paused = on;
  if (!on) notifySlotFreed();
}

export function onSlotFreed(fn: () => void): void {
  slotListeners.add(fn);
}

/** Gọi khi một cửa sổ vừa đóng để bên đang chờ lượt được chạy tiếp */
export function notifySlotFreed(): void {
  for (const fn of slotListeners) fn();
}
