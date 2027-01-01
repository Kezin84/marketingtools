import crypto from 'node:crypto';
import type { BrowserContext, Page } from 'playwright-core';
import {
  isWorkflowTargetBusy,
  notifySlotFreed,
  registerScript,
  releaseScript,
} from './automationRegistry.js';
import { launchProfileBrowser } from './browserLauncher.js';
import { findOnce, lookAt, type Box, type PointResult } from './flowPage.js';
import { isHandBusy } from './runner.js';
import { getProfile, updateProfile } from './store.js';
import type { ProfileStatus } from './types.js';
import { pausedPageOf } from './workflowRunner.js';
import type { PageTarget } from './workflowTypes.js';

/**
 * Chỉ vào chỗ cần làm: mở trang bằng hồ sơ đã chọn, gửi ảnh trang về cho app, người dùng chạm
 * vào ảnh thì nhận ra chỗ đó. Chạm để chọn không bấm thật vào trang.
 */
interface PickSession {
  id: string;
  profileId: string;
  /** Trang mượn của lượt chạy từng bước thì không đóng khi xong */
  runId: string;
  context: BrowserContext | null;
  page: Page | null;
  statusBefore: ProfileStatus;
  usedAt: number;
  closed: boolean;
}
export interface PickView {
  id: string;
  image: string;
  url: string;
  title: string;
  w: number;
  h: number;
  tabs: number;
}

const sessions = new Map<string, PickSession>();
const IDLE_MS = 6 * 60_000;
let sweeper: ReturnType<typeof setInterval> | null = null;

function use(id: string): PickSession & { page: Page } {
  const s = sessions.get(id);
  const page = s?.runId ? pausedPageOf(s.runId) : s?.page;
  if (!s || !page || page.isClosed()) throw new Error('Trang này đã đóng, hãy mở lại');
  s.usedAt = Date.now();
  s.page = page;
  return s as PickSession & { page: Page };
}

async function view(s: PickSession & { page: Page }): Promise<PickView> {
  const { page } = s;
  const buf = await page.screenshot({ type: 'jpeg', quality: 62, scale: 'css', timeout: 12_000 });
  const size = (await page.evaluate('[innerWidth, innerHeight]')) as [number, number];
  return {
    id: s.id,
    image: `data:image/jpeg;base64,${buf.toString('base64')}`,
    url: page.url(),
    title: await page.title().catch(() => ''),
    w: size[0],
    h: size[1],
    tabs: page.context().pages().length,
  };
}

const cleanUrl = (raw: string): string => {
  const url = raw.trim();
  if (!url) return '';
  const full = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  try {
    return new URL(full).href;
  } catch {
    throw new Error('Địa chỉ trang chưa đúng');
  }
};
const go = (page: Page, url: string): Promise<unknown> =>
  page.goto(url, { waitUntil: 'domcontentloaded', timeout: 40_000 }).catch(() => {
    throw new Error('Không mở được trang này, kiểm tra lại địa chỉ hoặc mạng, proxy');
  });
const settle = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function startPick(input: {
  profileId: string;
  url: string;
  runId: string;
}): Promise<PickView> {
  const id = `pick_${crypto.randomBytes(4).toString('hex')}`;
  const blank = { id, context: null, page: null, usedAt: Date.now(), closed: false };
  if (input.runId) {
    if (!pausedPageOf(input.runId))
      throw new Error('Lượt chạy thử đang làm dở, chờ nó dừng lại đã');
    sessions.set(id, { ...blank, profileId: '', runId: input.runId, statusBefore: 'ready' });
    return view(use(id));
  }
  const url = cleanUrl(input.url);
  const profile = getProfile(input.profileId);
  if (!profile) throw new Error('Hãy chọn một hồ sơ để mở trang');
  // Mở dở từ lần trước trên cùng hồ sơ thì dùng lại luôn
  const open = [...sessions.values()].find(
    (s) => s.profileId === profile.id && !s.closed && s.page
  );
  if (open) {
    const s = use(open.id);
    if (url && s.page.url() !== url) await go(s.page, url);
    await settle(800);
    return view(s);
  }
  if (isHandBusy(profile.id) || isWorkflowTargetBusy(profile.id)) {
    throw new Error(`${profile.name} đang bận, hãy đóng lại hoặc chọn hồ sơ khác`);
  }
  const s: PickSession = {
    ...blank,
    profileId: profile.id,
    runId: '',
    statusBefore: profile.status,
  };
  sessions.set(id, s);
  registerScript({
    runId: id,
    targetId: profile.id,
    started: true,
    stop: () => void endPick(id),
    context: () => s.context,
    statusBefore: () => s.statusBefore,
    live: () => ({
      profileId: profile.id,
      mode: 'script',
      workflowName: 'Chỉ chỗ trên trang',
      startedAt: blank.usedAt,
      targetSec: 0,
      elapsedSec: 0,
      scrollCount: 0,
      expandedCount: 0,
      photosViewed: 0,
      likesDone: 0,
      currentAction: 'Đang mở để chỉ chỗ trên trang',
    }),
  });
  sweeper ??= setInterval(() => {
    for (const x of sessions.values()) if (Date.now() - x.usedAt > IDLE_MS) void endPick(x.id);
  }, 30_000);
  updateProfile(profile.id, { status: 'manual' });
  try {
    s.context = await launchProfileBrowser(profile, { headless: true });
    if (s.closed) throw new Error('Đã đóng');
    s.context.on('close', () => void endPick(id));
    s.context.on('page', (p) => (s.page = p));
    s.page = s.context.pages()[0] || (await s.context.newPage());
    if (url) await go(s.page, url);
    await settle(1200);
    return await view(use(id));
  } catch (err) {
    await endPick(id);
    throw err;
  }
}

export async function endPick(id: string): Promise<void> {
  const s = sessions.get(id);
  if (!s || s.closed) return;
  s.closed = true;
  sessions.delete(id);
  if (s.runId) return;
  await s.context?.close().catch(() => undefined);
  releaseScript(id);
  if (getProfile(s.profileId)) updateProfile(s.profileId, { status: s.statusBefore });
  notifySlotFreed();
}
export const endAllPicks = (): Promise<unknown> =>
  Promise.allSettled([...sessions.keys()].map(endPick));

export const pickAt = (id: string, x: number, y: number): Promise<PointResult | null> =>
  lookAt(use(id).page, x, y);

/** Thử xem máy có tìm lại được chỗ đã nhớ không */
export async function pickFind(
  id: string,
  target: PageTarget | null,
  texts: string[]
): Promise<{ box: Box | null; view: PickView }> {
  const s = use(id);
  const loc = await findOnce(s.page, { target, texts, clickable: false });
  await loc?.scrollIntoViewIfNeeded({ timeout: 4_000 }).catch(() => undefined);
  const b = await loc?.boundingBox();
  return { box: b ? { x: b.x, y: b.y, w: b.width, h: b.height } : null, view: await view(s) };
}

/** Thao tác thật trên trang trong lúc chọn: cuộn, bấm, gõ, sang trang khác */
export async function pickDo(id: string, act: Record<string, unknown>): Promise<PickView> {
  const { page } = use(id);
  const n = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
  switch (String(act.do)) {
    case 'scroll':
      await page.mouse.move(n(act.x), n(act.y));
      await page.mouse.wheel(0, Math.max(-3000, Math.min(3000, n(act.dy))));
      await settle(450);
      break;
    case 'click':
      await page.mouse.click(n(act.x), n(act.y), { delay: 60 });
      await settle(1300);
      break;
    case 'type':
      await page.keyboard.insertText(String(act.text ?? '').slice(0, 2000));
      await settle(250);
      break;
    case 'enter':
      await page.keyboard.press('Enter');
      await settle(1300);
      break;
    case 'goto':
      await go(page, cleanUrl(String(act.url || '')));
      await settle(900);
      break;
    case 'back':
      await page.goBack({ waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => null);
      await settle(700);
      break;
    case 'reload':
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => null);
      await settle(700);
      break;
    default:
      await settle(150);
  }
  return view(use(id));
}
