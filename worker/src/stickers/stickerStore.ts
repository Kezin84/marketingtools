import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { pruneCopies } from './files';
import type { Known, Pack, Platform } from './types';

/**
 * Bộ đã thêm, nhãn dán yêu thích, vừa dùng và GIF đã lưu của các nền tảng ngoài Telegram.
 * Các nền tảng đó không cho đọc hay sửa kho trong app nên giữ trên điện thoại chạy worker.
 */
export interface Shelf {
  /** Chưa có = chưa mở bảng lần nào */
  packs?: Pack[];
  faved: Known[];
  recent: Known[];
}
interface Saved {
  shelves: Record<string, Shelf>;
  gifs: Known[];
}

const filePath = path.join(env.dataDir, 'stickers.json');
export const MAX_RECENT = 30;
export const MAX_FAVED = 200;
export const MAX_GIFS = 60;

let cache: Saved | null = null;

function load(): Saved {
  if (cache) return cache;
  let raw: Partial<Saved> = {};
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<Saved>;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[Nhãn dán] Không đọc được stickers.json:', (err as Error).message);
    }
  }
  cache = { shelves: raw.shelves || {}, gifs: raw.gifs || [] };
  return cache;
}

function save(): void {
  const all = load();
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(all), 'utf8');
  fs.renameSync(tmp, filePath);
  const items = [
    ...all.gifs,
    ...Object.values(all.shelves).flatMap((s) => [...s.faved, ...s.recent]),
  ];
  pruneCopies(new Set(items.flatMap((i) => (i.from.saved ? [i.from.saved] : []))));
}

/** Trang dùng chung kho nhãn dán với Messenger vì cùng là của Facebook */
const keyOf = (platform: Platform): string => (platform === 'page' ? 'messenger' : platform);

export const shelfOf = (platform: Platform): Shelf =>
  load().shelves[keyOf(platform)] || { faved: [], recent: [] };

export function patchShelf(platform: Platform, change: Partial<Shelf>): void {
  load().shelves[keyOf(platform)] = { ...shelfOf(platform), ...change };
  save();
}

export const savedGifs = (): Known[] => load().gifs;
export function setSavedGifs(gifs: Known[]): void {
  load().gifs = gifs.slice(0, MAX_GIFS);
  save();
}

export const toFront = (list: Known[], item: Known, max: number): Known[] =>
  [item, ...list.filter((x) => x.id !== item.id)].slice(0, max);
