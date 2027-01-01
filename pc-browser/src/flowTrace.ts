import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, writeJsonAtomic } from './store.js';
import type { TraceEntry } from './workflowTypes.js';

/** Nhật ký từng bước và ảnh của mỗi lượt chạy, để xem lại. */

const RUNS_DIR = path.join(DATA_DIR, 'runs');
const KEEP = 80;
const MAX_ENTRIES = 800;

export const runDirOf = (runId: string): string => path.join(RUNS_DIR, path.basename(runId));

/** Lượt dài thì bỏ bớt các việc đã xong ở giữa, việc hỏng và phần đầu luôn giữ */
export function addTrace(list: TraceEntry[], entry: TraceEntry): void {
  list.push(entry);
  if (list.length <= MAX_ENTRIES) return;
  const at = list.findIndex((e, i) => i >= 40 && e.ok && !e.img);
  list.splice(at < 0 ? 40 : at, 1);
}

export function saveTrace(runId: string, list: TraceEntry[]): void {
  writeJsonAtomic(path.join(ensureDir(runDirOf(runId)), 'trace.json'), list);
}
const ensureDir = (dir: string): string => {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
export function readTrace(runId: string): TraceEntry[] {
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.join(runDirOf(runId), 'trace.json'), 'utf8')
    ) as unknown;
    return Array.isArray(raw) ? (raw as TraceEntry[]) : [];
  } catch {
    return [];
  }
}
export function runImagePath(runId: string, name: string): string {
  const file = path.join(runDirOf(runId), path.basename(name));
  return /\.(jpe?g|png|webp|gif)$/i.test(file) && fs.existsSync(file) ? file : '';
}

/** Chỉ giữ ảnh và nhật ký của các lượt gần đây cho nhẹ máy */
export function pruneRuns(active: Set<string>): void {
  if (!fs.existsSync(RUNS_DIR)) return;
  const dirs = fs
    .readdirSync(RUNS_DIR)
    .filter((n) => /^run_[a-f0-9]+$/.test(n) && !active.has(n))
    .map((n) => ({ n, at: fs.statSync(path.join(RUNS_DIR, n)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  for (const d of dirs.slice(KEEP))
    fs.rmSync(path.join(RUNS_DIR, d.n), { recursive: true, force: true });
}
