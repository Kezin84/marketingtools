/**
 * Sổ ghi chung các kịch bản đang chạy hoặc đang chờ lượt.
 * Bộ tự lướt và bộ kịch bản đều hỏi ở đây để không mở trùng một hồ sơ
 * và để tính chung số cửa sổ đang mở.
 */
interface Entry {
  started: boolean;
  stop: () => void;
}

const entries = new Map<string, Entry>();
const slotListeners = new Set<() => void>();

export function registerWorkflowTarget(id: string, stop: () => void): void {
  entries.set(id, { started: false, stop });
}

export function markWorkflowTargetStarted(id: string): void {
  const e = entries.get(id);
  if (e) e.started = true;
}

export function releaseWorkflowTarget(id: string): void {
  entries.delete(id);
}

export function isWorkflowTargetBusy(id: string): boolean {
  return entries.has(id);
}

/** Dừng kịch bản đang chạy trên đúng hồ sơ này. Trả true nếu có. */
export function stopWorkflowTarget(id: string): boolean {
  const e = entries.get(id);
  if (!e) return false;
  e.stop();
  return true;
}

export function stopAllWorkflowTargets(): void {
  for (const e of [...entries.values()]) e.stop();
}

/** Số kịch bản đang thật sự chiếm cửa sổ (không tính cái đang chờ lượt) */
export function startedWorkflowCount(): number {
  return [...entries.values()].filter((e) => e.started).length;
}

export function onSlotFreed(fn: () => void): void {
  slotListeners.add(fn);
}

/** Gọi khi một cửa sổ vừa đóng để bên đang chờ lượt được chạy tiếp */
export function notifySlotFreed(): void {
  for (const fn of slotListeners) fn();
}
