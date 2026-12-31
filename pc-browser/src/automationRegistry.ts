/**
 * Sổ ghi chung các kịch bản đang chạy hoặc đang chờ lượt.
 * Bộ tự lướt và bộ kịch bản đều hỏi ở đây để không mở trùng một hồ sơ / máy ảo
 * và để tính chung số cửa sổ đang mở.
 */
export type AutomationKind = 'browser' | 'android';

interface Entry {
  started: boolean;
  stop: () => void;
}

const entries = new Map<string, Entry>();
const slotListeners = new Set<(kind: AutomationKind) => void>();

const keyOf = (kind: AutomationKind, id: string | number): string => `${kind}:${id}`;

export function registerWorkflowTarget(
  kind: AutomationKind,
  id: string | number,
  stop: () => void
): void {
  entries.set(keyOf(kind, id), { started: false, stop });
}

export function markWorkflowTargetStarted(kind: AutomationKind, id: string | number): void {
  const e = entries.get(keyOf(kind, id));
  if (e) e.started = true;
}

export function releaseWorkflowTarget(kind: AutomationKind, id: string | number): void {
  entries.delete(keyOf(kind, id));
}

export function isWorkflowTargetBusy(kind: AutomationKind, id: string | number): boolean {
  return entries.has(keyOf(kind, id));
}

/** Dừng kịch bản đang chạy trên đúng hồ sơ / máy ảo này. Trả true nếu có. */
export function stopWorkflowTarget(kind: AutomationKind, id: string | number): boolean {
  const e = entries.get(keyOf(kind, id));
  if (!e) return false;
  e.stop();
  return true;
}

export function stopAllWorkflowTargets(kind: AutomationKind): void {
  for (const [key, e] of [...entries]) {
    if (key.startsWith(`${kind}:`)) e.stop();
  }
}

/** Số kịch bản đang thật sự chiếm cửa sổ (không tính cái đang chờ lượt) */
export function startedWorkflowCount(kind: AutomationKind): number {
  let n = 0;
  for (const [key, e] of entries) {
    if (e.started && key.startsWith(`${kind}:`)) n += 1;
  }
  return n;
}

export function onSlotFreed(fn: (kind: AutomationKind) => void): void {
  slotListeners.add(fn);
}

/** Gọi khi một cửa sổ vừa đóng để bên đang chờ lượt được chạy tiếp */
export function notifySlotFreed(kind: AutomationKind): void {
  for (const fn of slotListeners) fn(kind);
}
