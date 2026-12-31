import os from 'node:os';
import { isWorkflowTargetBusy, notifySlotFreed, onSlotFreed, startedWorkflowCount } from './automationRegistry.js';
import {
  applyProxyToInstance,
  filterExternalAdbDevices,
  getEmulatorScreenSize,
  launchAppOnInstance,
  launchEmulatorInstance,
  listAdbDevices,
  listRawLdInstances,
  quitEmulatorInstance,
  resolveAdbSerialForIndex,
  sendEmulatorInput,
  waitUntilAndroidBooted,
} from './emulatorController.js';
import { getEmulatorProxyBridgePort, stopAllEmulatorProxyBridges } from './emulatorProxyBridge.js';
import {
  currentDeviceSpec,
  detectEmulatorBinaries,
  EMULATOR_APP_PRESETS,
  EMULATOR_CPU_OPTIONS,
  EMULATOR_DEFAULT_GROUPS,
  EMULATOR_MEMORY_OPTIONS,
  EMULATOR_PHONE_PRESETS,
  EMULATOR_RESOLUTIONS,
  getEmulatorMeta,
  getEmulatorSettings,
  resolveEmulatorProxy,
  upsertEmulatorMeta,
} from './emulatorStore.js';
import type {
  EmulatorInstanceView,
  EmulatorLiveSession,
  EmulatorStateResponse,
  EmulatorStatus,
} from './emulatorTypes.js';
import { pushLog, vnHour } from './store.js';

interface ActiveEmulatorRun {
  index: number;
  stopRequested: boolean;
  live: EmulatorLiveSession;
}

const activeRuns = new Map<number, ActiveEmulatorRun>();
const runQueue: number[] = [];
const scheduleJitter = new Map<number, number>();
/** Lịch tự động bỏ qua máy này tới mốc thời gian ghi ở đây (vừa bấm Dừng, hoặc vừa bị lỗi) */
const scheduleHold = new Map<number, number>();
const RETRY_AFTER_ERROR_MS = 30 * 60_000;

let paused = false;
let scheduleTimer: ReturnType<typeof setInterval> | null = null;

function randInt(min: number, max: number): number {
  const lo = Math.ceil(Math.min(min, max));
  const hi = Math.floor(Math.max(min, max));
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

function isWithinHours(hour: number, start: number, end: number): boolean {
  if (start === end) return true;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

function getJitterFactor(index: number): number {
  let factor = scheduleJitter.get(index);
  if (factor === undefined) {
    factor = 0.85 + Math.random() * 0.3;
    scheduleJitter.set(index, factor);
  }
  return factor;
}

async function smartSleep(ms: number, run: ActiveEmulatorRun): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (run.stopRequested) return false;
    while (paused) {
      if (run.stopRequested) return false;
      run.live.currentAction = 'Đang tạm dừng...';
      await new Promise((r) => setTimeout(r, 300));
    }
    const step = Math.min(250, Math.max(20, end - Date.now()));
    await new Promise((r) => setTimeout(r, step));
  }
  return !run.stopRequested;
}

export function isEmulatorBusy(index: number): boolean {
  return activeRuns.has(index) || runQueue.includes(index) || isWorkflowTargetBusy('android', index);
}

export function activeEmulatorRunCount(): number {
  return activeRuns.size;
}

/** Bấm Dừng thì lịch tự động chờ hết một chu kỳ rồi mới chạy lại máy đó */
function holdSchedule(index: number): void {
  const cycleMs = getEmulatorSettings().repeatEveryHours * 3600_000 * getJitterFactor(index);
  scheduleHold.set(index, Date.now() + cycleMs);
}

export function pumpEmulatorQueue(): void {
  if (paused) return;
  const settings = getEmulatorSettings();
  const limit = Math.max(1, settings.concurrency);
  while (activeRuns.size + startedWorkflowCount('android') < limit && runQueue.length > 0) {
    const nextIdx = runQueue.shift()!;
    if (activeRuns.has(nextIdx)) continue;
    void startEmulatorSurfSession(nextIdx);
  }
}

onSlotFreed((kind) => {
  if (kind === 'android') pumpEmulatorQueue();
});

async function startEmulatorSurfSession(index: number): Promise<void> {
  const settings = getEmulatorSettings();
  const meta = getEmulatorMeta(index);
  const startedAt = Date.now();
  const targetSec = randInt(settings.minMinutes * 60, settings.maxMinutes * 60);
  const appPreset = EMULATOR_APP_PRESETS.find((a) => a.id === meta.targetApp);

  const run: ActiveEmulatorRun = {
    index,
    stopRequested: false,
    live: {
      index,
      mode: 'booting',
      app: meta.targetApp,
      startedAt,
      targetSec,
      elapsedSec: 0,
      swipeCount: 0,
      interactionsDone: 0,
      currentAction: 'Đang kiểm tra trạng thái máy ảo...',
    },
  };
  activeRuns.set(index, run);

  const updateElapsed = (action: string): void => {
    run.live.elapsedSec = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
    run.live.currentAction = action;
  };

  let label = `Máy ảo #${index}`;

  try {
    const list = await listRawLdInstances();
    const inst = list.find((i) => i.index === index);
    if (!inst) throw new Error(`Không tìm thấy máy ảo #${index}`);
    label = `${inst.name} (#${index})`;

    // 1. Đảm bảo máy ảo đang chạy vào Android
    if (!inst.inAndroid) {
      if (!settings.autoBootOnRun && !inst.running) {
        throw new Error('Máy ảo đang tắt (hãy bật máy trước hoặc bật tùy chọn Tự mở máy khi lướt).');
      }
      updateElapsed('Đang khởi động máy ảo Android...');
      await launchEmulatorInstance(index);
      const booted = await waitUntilAndroidBooted(index, 120_000, () => run.stopRequested);
      if (run.stopRequested) {
        pushLog('info', `Đã dừng trước khi ${label} khởi động xong`);
        return;
      }
      if (!booted) {
        throw new Error('Máy ảo khởi động quá lâu (hơn 2 phút), đã hủy lượt lướt.');
      }
      if (!(await smartSleep(3_000, run))) return;
    }

    // 2. Gắn Proxy nếu có cấu hình
    updateElapsed('Đang áp dụng cấu hình mạng/Proxy...');
    await applyProxyToInstance(index).catch((err) => {
      throw new Error(
        `Chưa gắn được proxy nên không lướt, tránh lộ mạng nhà: ${(err as Error).message}`
      );
    });
    if (!(await smartSleep(1_200, run))) return;

    // 3. Mở ứng dụng mục tiêu
    run.live.mode = 'surf';
    if (meta.targetApp !== 'current') {
      updateElapsed(`Đang mở ${appPreset?.label || meta.targetApp}...`);
      await launchAppOnInstance(index, meta.targetApp);
      if (!(await smartSleep(randInt(4_500, 7_500), run))) return;
    }

    const size = await getEmulatorScreenSize(index);
    const surfStartedAt = Date.now();
    const deadline = surfStartedAt + targetSec * 1000;
    let lastInteractAt = 0;

    pushLog(
      'info',
      `Bắt đầu lướt ${appPreset?.label || meta.targetApp} trên ${label} (~${Math.round(targetSec / 60)} phút)`
    );

    // 4. Vòng lặp vuốt lướt tự nhiên như tay người cầm điện thoại
    while (Date.now() < deadline && !run.stopRequested) {
      const goBack = run.live.swipeCount >= 6 && Math.random() < 0.08;
      const startX = Math.round(size.width * (0.36 + Math.random() * 0.28));
      const endX = Math.round(
        Math.max(size.width * 0.2, Math.min(size.width * 0.8, startX + randInt(-45, 45)))
      );

      if (goBack) {
        updateElapsed('Vuốt ngược nhẹ xem lại bài vừa qua...');
        const y1 = Math.round(size.height * (0.28 + Math.random() * 0.12));
        const y2 = Math.round(size.height * (0.62 + Math.random() * 0.12));
        await sendEmulatorInput(index, {
          kind: 'swipe',
          x1: startX,
          y1,
          x2: endX,
          y2,
          durationMs: randInt(280, 480),
        });
      } else {
        updateElapsed(`Đang lướt ${appPreset?.label || 'màn hình'}...`);
        const y1 = Math.round(size.height * (0.72 + Math.random() * 0.1));
        const y2 = Math.round(size.height * (0.2 + Math.random() * 0.14));
        await sendEmulatorInput(index, {
          kind: 'swipe',
          x1: startX,
          y1,
          x2: endX,
          y2,
          durationMs: randInt(220, 460),
        });
        run.live.swipeCount += 1;
      }

      // Nhịp dừng đọc bài / xem video tự nhiên
      const isShortVideo = meta.targetApp === 'tiktok';
      const minMs = Math.max(2_000, settings.swipePauseMinSec * 1000);
      const maxMs = Math.max(minMs, settings.swipePauseMaxSec * 1000);
      const quickSkim = Math.random() < (isShortVideo ? 0.3 : 0.42);
      const rawPause = quickSkim
        ? randInt(Math.min(2_500, minMs), Math.min(isShortVideo ? 6_000 : 5_000, maxMs))
        : randInt(minMs, maxMs);
      const dwellMs = Math.min(rawPause, Math.max(1_500, deadline - Date.now()));
      updateElapsed(
        `${isShortVideo ? 'Đang xem video' : 'Đang đọc bài'} (${Math.round(dwellMs / 1000)}s)...`
      );
      if (!(await smartSleep(dwellMs, run))) break;

      if (Date.now() >= deadline || run.stopRequested) break;

      // Tương tác nhẹ (chỉ khi người dùng chủ động bật và còn hạn mức)
      if (
        settings.tapInteractionEnabled &&
        run.live.interactionsDone < settings.maxInteractionsPerSession &&
        run.live.swipeCount >= 3 &&
        Date.now() - lastInteractAt > 40_000 &&
        Math.random() < 0.14
      ) {
        const cx = Math.round(size.width * (0.42 + Math.random() * 0.16));
        const cy = Math.round(size.height * (0.42 + Math.random() * 0.16));
        if (isShortVideo) {
          // Chạm đúp giữa màn hình thả tim TikTok
          await sendEmulatorInput(index, { kind: 'tap', x: cx, y: cy });
          await new Promise((r) => setTimeout(r, randInt(90, 150)));
          await sendEmulatorInput(index, { kind: 'tap', x: cx + randInt(-6, 6), y: cy + randInt(-6, 6) });
        } else {
          // Chạm nhẹ mở rộng / xem bài rồi quay lại
          await sendEmulatorInput(index, { kind: 'tap', x: cx, y: cy });
          if (!(await smartSleep(randInt(2_200, 4_200), run))) break;
          await sendEmulatorInput(index, { kind: 'key', key: 'back' });
        }
        run.live.interactionsDone += 1;
        lastInteractAt = Date.now();
        updateElapsed(`Đã tương tác nhẹ (${run.live.interactionsDone}/${settings.maxInteractionsPerSession})`);
        if (!(await smartSleep(randInt(1_500, 3_000), run))) break;
      }
    }

    const elapsedMin = Math.max(1, Math.round((Date.now() - startedAt) / 60_000));
    upsertEmulatorMeta(index, {
      lastSurfedAt: Date.now(),
      lastError: '',
      incrementSession: !run.stopRequested || run.live.swipeCount >= 2,
    });
    scheduleJitter.delete(index);

    pushLog(
      'ok',
      run.stopRequested
        ? `Đã dừng sớm lướt ${label} (${elapsedMin} phút, vuốt ${run.live.swipeCount} nhịp)`
        : `Lướt xong ${label} (${elapsedMin} phút, vuốt ${run.live.swipeCount} nhịp${run.live.interactionsDone ? `, ${run.live.interactionsDone} tương tác` : ''})`
    );

    if (settings.autoQuitAfterRun && !run.stopRequested) {
      updateElapsed('Đang tắt máy ảo để giải phóng RAM...');
      await quitEmulatorInstance(index).catch(() => undefined);
    }
  } catch (err) {
    const msg = (err as Error)?.message || String(err);
    if (run.stopRequested) {
      pushLog('info', `Đã dừng lướt ${label}`);
    } else {
      scheduleHold.set(index, Date.now() + RETRY_AFTER_ERROR_MS);
      upsertEmulatorMeta(index, { lastError: msg });
      pushLog('error', `Lỗi lướt ${label}: ${msg}`);
    }
  } finally {
    activeRuns.delete(index);
    pumpEmulatorQueue();
    notifySlotFreed('android');
  }
}

export async function enqueueEmulatorSurf(
  indices?: number[]
): Promise<{ queued: number; skipped: string[] }> {
  const rawList = await listRawLdInstances();
  const candidates =
    indices && indices.length > 0
      ? indices
          .map((idx) => rawList.find((i) => i.index === idx))
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
      : rawList.filter((i) => getEmulatorMeta(i.index).enabled);

  let queued = 0;
  const skipped: string[] = [];

  for (const inst of candidates) {
    if (isEmulatorBusy(inst.index)) {
      skipped.push(`${inst.name} (đang chạy)`);
      continue;
    }
    runQueue.push(inst.index);
    scheduleHold.delete(inst.index);
    upsertEmulatorMeta(inst.index, { lastError: '' });
    queued += 1;
  }

  if (queued > 0) {
    paused = false;
    pushLog('info', `Đã xếp ${queued} máy ảo Android vào hàng đợi lướt tự động`);
    pumpEmulatorQueue();
  }
  return { queued, skipped };
}

export function pauseEmulatorRunner(): void {
  paused = true;
  pushLog('info', 'Đã tạm dừng tự lướt giả lập Android');
}

export function resumeEmulatorRunner(): void {
  paused = false;
  pushLog('info', 'Đã tiếp tục tự lướt giả lập Android');
  pumpEmulatorQueue();
}

export function stopSingleEmulatorSurf(index: number): void {
  const qIdx = runQueue.indexOf(index);
  if (qIdx >= 0) runQueue.splice(qIdx, 1);
  const run = activeRuns.get(index);
  if (qIdx >= 0 || run) holdSchedule(index);
  if (run) {
    run.stopRequested = true;
    run.live.currentAction = 'Đang dừng lướt...';
  }
}

export function stopEmulatorRunner(): void {
  paused = false;
  for (const index of runQueue) holdSchedule(index);
  runQueue.length = 0;
  for (const run of activeRuns.values()) {
    holdSchedule(run.index);
    run.stopRequested = true;
    run.live.currentAction = 'Đang dừng lướt...';
  }
  pushLog('warn', 'Đã gửi lệnh dừng tất cả lượt lướt giả lập Android');
}

async function tickEmulatorAutoSchedule(): Promise<void> {
  const settings = getEmulatorSettings();
  if (!settings.autoScheduleEnabled || paused) return;
  const bins = detectEmulatorBinaries();
  if (!bins.ldconsolePath) return;

  const hour = vnHour();
  if (!isWithinHours(hour, settings.scheduleStartHour, settings.scheduleEndHour)) return;

  const now = Date.now();
  const baseMs = settings.repeatEveryHours * 3600_000;
  const list = await listRawLdInstances();

  for (const inst of list) {
    const meta = getEmulatorMeta(inst.index);
    if (!meta.enabled || isEmulatorBusy(inst.index)) continue;
    if (now < (scheduleHold.get(inst.index) || 0)) continue;
    const needed = Math.round(baseMs * getJitterFactor(inst.index));
    if (meta.lastSurfedAt === 0 || now - meta.lastSurfedAt >= needed) {
      runQueue.push(inst.index);
      pushLog('info', `Tự động xếp lịch lướt máy ảo "${inst.name}" (#${inst.index})`);
    }
  }
  pumpEmulatorQueue();
}

/** Trạm PC khởi động lại thì cổng cầu nối đổi, máy ảo đang bật phải được gắn lại proxy */
async function restoreRunningProxies(): Promise<void> {
  for (const inst of await listRawLdInstances()) {
    if (!inst.inAndroid || !resolveEmulatorProxy(getEmulatorMeta(inst.index)).config) continue;
    await applyProxyToInstance(inst.index).catch((err) => {
      pushLog('warn', `Chưa gắn lại được proxy cho "${inst.name}": ${(err as Error).message}`);
    });
  }
}

export function startEmulatorScheduler(): void {
  if (scheduleTimer) return;
  void restoreRunningProxies().catch(() => undefined);
  scheduleTimer = setInterval(() => {
    void tickEmulatorAutoSchedule().catch((err) => {
      console.warn('[PC-Emulator] Lỗi lập lịch:', (err as Error).message);
    });
  }, 35_000);
}

export async function shutdownAllEmulators(): Promise<void> {
  if (scheduleTimer) {
    clearInterval(scheduleTimer);
    scheduleTimer = null;
  }
  runQueue.length = 0;
  for (const run of activeRuns.values()) {
    run.stopRequested = true;
  }
  await stopAllEmulatorProxyBridges();
}

export async function getEmulatorFullState(forceDetect = false): Promise<EmulatorStateResponse> {
  const bins = detectEmulatorBinaries(forceDetect);
  const [rawList, adbDevices] = await Promise.all([listRawLdInstances(), listAdbDevices()]);
  const totalRamGb = Math.round((os.totalmem() / 1024 ** 3) * 10) / 10;
  const recommendedConcurrency = totalRamGb >= 30 ? 5 : totalRamGb >= 15 ? 2 : 1;

  const instances: EmulatorInstanceView[] = rawList.map((inst) => {
    const meta = getEmulatorMeta(inst.index);
    const resolved = resolveEmulatorProxy(meta);
    const proxyCfg = resolved.config;
    const active = activeRuns.get(inst.index);
    const isQueued = runQueue.includes(inst.index);
    const adbSerial = inst.running ? resolveAdbSerialForIndex(inst.index, adbDevices) : '';

    let status: EmulatorStatus = 'stopped';
    if (active) status = active.live.mode === 'booting' ? 'booting' : 'surfing';
    else if (isQueued) status = 'queued';
    else if (inst.inAndroid) status = 'running';
    else if (inst.running) status = 'booting';
    else if (meta.lastError) status = 'error';

    const device = currentDeviceSpec(inst.index, inst);

    const live: EmulatorLiveSession | null = active
      ? {
          ...active.live,
          elapsedSec: Math.max(0, Math.round((Date.now() - active.live.startedAt) / 1000)),
        }
      : null;

    return {
      index: inst.index,
      name: inst.name,
      group: meta.group || 'Facebook',
      note: meta.note || '',
      enabled: meta.enabled,
      targetApp: meta.targetApp,
      status,
      running: inst.running,
      inAndroid: inst.inAndroid,
      pid: inst.pid,
      width: inst.width || device.resolutionWidth,
      height: inst.height || device.resolutionHeight,
      dpi: inst.dpi || device.dpi,
      adbSerial,
      proxyId: resolved.poolName ? meta.proxyId || '' : '',
      proxyName: resolved.poolName,
      proxyEnabled: Boolean(proxyCfg?.enabled),
      proxySummary: proxyCfg ? `${proxyCfg.type.toUpperCase()} ${proxyCfg.host}:${proxyCfg.port}` : '',
      proxyType: proxyCfg?.type || '',
      proxyHost: proxyCfg?.host || '',
      proxyPort: proxyCfg?.port || 0,
      proxyUsername: proxyCfg?.username || '',
      proxyHasAuth: Boolean(proxyCfg?.username || proxyCfg?.password),
      proxyBridgeActive: getEmulatorProxyBridgePort(inst.index) > 0,
      device,
      lastSurfedAt: meta.lastSurfedAt,
      lastError: meta.lastError,
      totalSessions: meta.totalSessions,
      todaySessions: meta.todaySessions,
      live,
    };
  });

  const externalDevices = filterExternalAdbDevices(
    adbDevices,
    rawList.map((i) => i.index)
  );

  return {
    installed: Boolean(bins.ldconsolePath),
    ldplayerDir: bins.ldplayerDir,
    ldconsolePath: bins.ldconsolePath,
    adbPath: bins.adbPath,
    adbAvailable: Boolean(bins.adbPath),
    recommendedConcurrency,
    settings: getEmulatorSettings(),
    presets: {
      phones: EMULATOR_PHONE_PRESETS,
      apps: EMULATOR_APP_PRESETS,
      resolutions: EMULATOR_RESOLUTIONS,
      cpuOptions: EMULATOR_CPU_OPTIONS,
      memoryOptions: EMULATOR_MEMORY_OPTIONS,
      groups: EMULATOR_DEFAULT_GROUPS,
    },
    runner: {
      activeCount: activeRuns.size,
      queuedIndices: [...runQueue],
      paused,
    },
    instances,
    externalDevices,
  };
}
