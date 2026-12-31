import { execFile } from 'node:child_process';
import fs from 'node:fs';
import {
  ensureEmulatorProxyBridge,
  stopAllEmulatorProxyBridges,
  stopEmulatorProxyBridge,
} from './emulatorProxyBridge.js';
import {
  currentDeviceSpec,
  detectEmulatorBinaries,
  EMULATOR_APP_PRESETS,
  EMULATOR_PHONE_PRESETS,
  deleteEmulatorMeta,
  generateRandomDeviceSpec,
  generateValidImei,
  getEmulatorMeta,
  normalizeTargetApp,
  resolveEmulatorProxy,
  upsertEmulatorMeta,
} from './emulatorStore.js';
import type {
  EmulatorDeviceSpec,
  EmulatorTargetApp,
  ExternalAdbDevice,
} from './emulatorTypes.js';
import { normalizeProxyInput, pushLog } from './store.js';
import type { ProxyConfig } from './types.js';

export interface RawLdInstance {
  index: number;
  name: string;
  topHwnd: number;
  bindHwnd: number;
  inAndroid: boolean;
  pid: number;
  vboxPid: number;
  width: number;
  height: number;
  dpi: number;
  running: boolean;
}

export interface RawAdbDevice {
  serial: string;
  state: string;
  model: string;
  product: string;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

function runExecText(
  bin: string,
  args: string[],
  timeoutMs = 25_000
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8',
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = (stderr || stdout || err.message || '').trim();
          reject(new Error(detail || `Lỗi chạy lệnh ${bin}`));
          return;
        }
        resolve({ stdout: stdout || '', stderr: stderr || '' });
      }
    );
  });
}

function runExecBuffer(bin: string, args: string[], timeoutMs = 15_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 20 * 1024 * 1024,
        windowsHide: true,
        encoding: 'buffer',
      },
      (err, stdout, stderr) => {
        if (err) {
          const msg = Buffer.isBuffer(stderr) ? stderr.toString('utf8').trim() : err.message;
          reject(new Error(msg || `Lỗi chạy lệnh ${bin}`));
          return;
        }
        resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout));
      }
    );
  });
}

function requireLdConsole(): string {
  const { ldconsolePath } = detectEmulatorBinaries();
  if (!ldconsolePath) {
    throw new Error(
      'Chưa tìm thấy LDPlayer trên máy tính. Hãy cài LDPlayer 9 hoặc nhập đúng đường dẫn thư mục cài LDPlayer.'
    );
  }
  return ldconsolePath;
}

function requireAdb(): string {
  const { adbPath } = detectEmulatorBinaries();
  if (!adbPath) {
    throw new Error('Chưa tìm thấy adb.exe trên máy tính.');
  }
  return adbPath;
}

/**
 * Tách một dòng `list2`. Tên máy có thể chứa dấu phẩy nên phải dò phần số ở cuối dòng:
 * LDPlayer 9 có 8 cột số sau tên, LDPlayer 4 có 5 cột.
 */
function splitList2Line(line: string): string[] | null {
  const m =
    /^(\d+),(.*),(-?\d+),(-?\d+),([01]),(-?\d+),(-?\d+),(\d+),(\d+),(\d+)$/.exec(line) ||
    /^(\d+),(.*),(-?\d+),(-?\d+),([01]),(-?\d+),(-?\d+)$/.exec(line);
  if (m) return m.slice(1);
  const parts = line.split(',');
  return parts.length >= 6 ? parts : null;
}

/** Danh sách máy ảo để hiển thị: đọc lỗi thì coi như trống */
export async function listRawLdInstances(): Promise<RawLdInstance[]> {
  return listRawLdInstancesStrict().catch(() => []);
}

/**
 * Đọc danh sách máy ảo từ `ldconsole list2` (hỗ trợ cả LDPlayer 4 và LDPlayer 9).
 * Báo lỗi khi không đọc được, dùng cho lúc tạo/nhân bản để không nhầm máy.
 */
export async function listRawLdInstancesStrict(): Promise<RawLdInstance[]> {
  const { ldconsolePath } = detectEmulatorBinaries();
  if (!ldconsolePath) return [];
  const { stdout } = await runExecText(ldconsolePath, ['list2'], 8_000);
  const out: RawLdInstance[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = splitList2Line(line);
    if (!parts) continue;
    const index = Number(parts[0]);
    if (!Number.isInteger(index) || index < 0) continue;
    const pid = Number(parts[5]) || -1;
    const inAndroid = parts[4] === '1';
    out.push({
      index,
      name: parts[1] || `LDPlayer-${index}`,
      topHwnd: Number(parts[2]) || 0,
      bindHwnd: Number(parts[3]) || 0,
      inAndroid,
      pid,
      vboxPid: Number(parts[6]) || -1,
      width: Number(parts[7]) || 720,
      height: Number(parts[8]) || 1280,
      dpi: Number(parts[9]) || 320,
      running: inAndroid || pid > 0,
    });
  }
  return out.sort((a, b) => a.index - b.index);
}

/** Tìm đúng máy vừa được tạo thêm. Không thấy thì báo lỗi, tuyệt đối không đoán. */
async function findNewInstance(before: Set<number>): Promise<RawLdInstance | undefined> {
  for (let i = 0; i < 5; i++) {
    const list = await listRawLdInstances();
    const fresh = list.filter((x) => !before.has(x.index));
    if (fresh.length > 0) return fresh[fresh.length - 1];
    await new Promise((r) => setTimeout(r, 1_000));
  }
  return undefined;
}

export async function listAdbDevices(): Promise<RawAdbDevice[]> {
  const { adbPath } = detectEmulatorBinaries();
  if (!adbPath) return [];
  try {
    const { stdout } = await runExecText(adbPath, ['devices', '-l'], 6_000);
    const out: RawAdbDevice[] = [];
    for (const rawLine of stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('List of devices') || line.startsWith('*')) continue;
      const tokens = line.split(/\s+/);
      if (tokens.length < 2) continue;
      const serial = tokens[0]!;
      const state = tokens[1]!;
      const modelMatch = /\bmodel:([^\s]+)/.exec(line);
      const prodMatch = /\bproduct:([^\s]+)/.exec(line);
      out.push({
        serial,
        state,
        model: (modelMatch?.[1] || '').replace(/_/g, ' '),
        product: prodMatch?.[1] || '',
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Ánh xạ chỉ số máy ảo LDPlayer sang mã thiết bị ADB đang online */
export function resolveAdbSerialForIndex(index: number, devices: RawAdbDevice[]): string {
  const expectedEmu = `emulator-${5554 + index * 2}`;
  const expectedTcp = `127.0.0.1:${5555 + index * 2}`;
  const hit = devices.find(
    (d) => d.state === 'device' && (d.serial === expectedEmu || d.serial === expectedTcp)
  );
  return hit?.serial || '';
}

/** Tách các thiết bị điện thoại Android thật (USB / Wi-Fi) không thuộc dải LDPlayer */
export function filterExternalAdbDevices(
  devices: RawAdbDevice[],
  ldIndices: number[]
): ExternalAdbDevice[] {
  const ldSerials = new Set<string>();
  for (const idx of ldIndices) {
    ldSerials.add(`emulator-${5554 + idx * 2}`);
    ldSerials.add(`127.0.0.1:${5555 + idx * 2}`);
  }
  return devices
    .filter((d) => !ldSerials.has(d.serial) && !/^emulator-\d+$/.test(d.serial))
    .map((d) => ({
      serial: d.serial,
      state: d.state,
      model: d.model,
      product: d.product,
    }));
}

/** Bọc tham số cho sh trong Android để ký tự như $ & ; ' không bị hiểu thành lệnh */
function quoteForAndroid(arg: string): string {
  return /^[a-zA-Z0-9_./:=+%@,-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`;
}

/** Chạy lệnh `adb shell` trên máy ảo theo chỉ số (ưu tiên adb trực tiếp, dự phòng ldconsole adb) */
export async function runEmulatorShell(
  index: number,
  shellArgs: string[],
  timeoutMs = 15_000
): Promise<string> {
  const { adbPath, ldconsolePath } = detectEmulatorBinaries();
  const quoted = shellArgs.map(quoteForAndroid);
  if (adbPath) {
    const devices = await listAdbDevices();
    const serial = resolveAdbSerialForIndex(index, devices);
    if (serial) {
      const { stdout } = await runExecText(adbPath, ['-s', serial, 'shell', ...quoted], timeoutMs);
      return stdout.trim();
    }
  }
  if (ldconsolePath) {
    const safeCmd = ['shell', ...quoted].join(' ');
    const { stdout } = await runExecText(
      ldconsolePath,
      ['adb', '--index', String(index), '--command', safeCmd],
      timeoutMs
    );
    return stdout.trim();
  }
  throw new Error('Không kết nối được ADB tới máy ảo.');
}

async function applyDeviceSpecToLd(
  ldconsolePath: string,
  index: number,
  spec: Partial<EmulatorDeviceSpec>,
  randomizeIds = true
): Promise<void> {
  // Chỉ gửi đúng những mục cần đổi, mục không nhắc tới thì LDPlayer giữ nguyên
  const args = ['modify', '--index', String(index)];
  if (spec.resolutionWidth && spec.resolutionHeight && spec.dpi) {
    args.push('--resolution', `${spec.resolutionWidth},${spec.resolutionHeight},${spec.dpi}`);
  }
  if (spec.cpu) args.push('--cpu', String(spec.cpu));
  if (spec.memoryMb) args.push('--memory', String(spec.memoryMb));
  if (spec.manufacturer) args.push('--manufacturer', spec.manufacturer);
  if (spec.model) args.push('--model', spec.model);
  if (spec.imei) args.push('--imei', spec.imei);
  if (spec.phoneNumber) args.push('--pnumber', spec.phoneNumber);
  if (randomizeIds) {
    args.push('--imsi', 'auto', '--simserial', 'auto', '--androidid', 'auto', '--mac', 'auto');
  }
  await runExecText(ldconsolePath, args, 25_000);
}

/** Phần nhận dạng máy, không gồm màn hình / CPU / RAM */
function identityOf(spec: EmulatorDeviceSpec): Partial<EmulatorDeviceSpec> {
  return {
    manufacturer: spec.manufacturer,
    model: spec.model,
    imei: spec.imei,
    phoneNumber: spec.phoneNumber,
  };
}

export async function createEmulatorInstance(input: {
  name: string;
  group?: string;
  note?: string;
  enabled?: boolean;
  targetApp?: EmulatorTargetApp;
  proxyId?: string;
  proxy?: Partial<ProxyConfig> | null;
  presetId?: string;
  device?: Partial<EmulatorDeviceSpec>;
}): Promise<{ index: number; name: string }> {
  const ld = requireLdConsole();
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Cần nhập tên cho máy ảo Android');

  const before = new Set((await listRawLdInstancesStrict()).map((i) => i.index));
  await runExecText(ld, ['add', '--name', name], 45_000);

  const created = await findNewInstance(before);
  if (!created) {
    throw new Error('Đã gửi lệnh tạo nhưng không đọc lại được máy ảo mới từ LDPlayer');
  }

  const device = generateRandomDeviceSpec(input.presetId, input.device);
  await applyDeviceSpecToLd(ld, created.index, device, true);

  // LDPlayer dùng lại số thứ tự của máy đã xóa, nên bỏ ghi nhớ cũ (proxy, nhóm...) trước
  deleteEmulatorMeta(created.index);
  upsertEmulatorMeta(created.index, {
    group: input.group || 'Facebook',
    note: input.note || '',
    enabled: input.enabled ?? true,
    targetApp: normalizeTargetApp(input.targetApp),
    ...(input.proxyId !== undefined ? { proxyId: input.proxyId || null } : {}),
    ...(input.proxy !== undefined ? { proxy: input.proxy } : {}),
    device,
    lastError: '',
  });

  pushLog(
    'ok',
    `Đã tạo máy ảo Android "${name}" (#${created.index} · ${device.manufacturer} ${device.model})`
  );
  return { index: created.index, name };
}

export async function cloneEmulatorInstance(
  sourceIndex: number,
  input: {
    name: string;
    group?: string;
    note?: string;
    targetApp?: EmulatorTargetApp;
    randomizeDevice?: boolean;
    presetId?: string;
    proxyId?: string | null;
    proxy?: Partial<ProxyConfig> | null;
  }
): Promise<{ index: number; name: string }> {
  const ld = requireLdConsole();
  const list = await listRawLdInstancesStrict();
  const source = list.find((i) => i.index === sourceIndex);
  if (!source) throw new Error(`Không tìm thấy máy ảo gốc #${sourceIndex}`);
  if (source.running) {
    throw new Error(`Hãy tắt máy ảo gốc "${source.name}" trước khi nhân bản để tránh lỗi dữ liệu.`);
  }

  const name = String(input.name || '').trim() || `${source.name} (Bản sao)`;
  const before = new Set(list.map((i) => i.index));
  await runExecText(ld, ['copy', '--name', name, '--from', String(sourceIndex)], 120_000);

  const created = await findNewInstance(before);
  if (!created) {
    throw new Error('Không tìm thấy máy ảo vừa nhân bản trong danh sách LDPlayer');
  }

  const sourceMeta = getEmulatorMeta(sourceIndex);
  let device = currentDeviceSpec(sourceIndex, source);
  if (input.randomizeDevice !== false) {
    device = generateRandomDeviceSpec(input.presetId, {
      resolutionWidth: device.resolutionWidth,
      resolutionHeight: device.resolutionHeight,
      dpi: device.dpi,
      cpu: device.cpu,
      memoryMb: device.memoryMb,
    });
    await applyDeviceSpecToLd(ld, created.index, identityOf(device), true);
  }

  // Có chọn proxy (kể cả chọn "không dùng") thì theo lựa chọn đó, không nói gì mới lấy theo máy gốc
  const choseProxy = input.proxyId !== undefined || input.proxy !== undefined;
  const proxyId = choseProxy ? input.proxyId || null : sourceMeta.proxyId || null;
  const proxy = proxyId
    ? undefined
    : choseProxy
      ? normalizeProxyInput(input.proxy, sourceMeta.proxy)
      : sourceMeta.proxy;

  deleteEmulatorMeta(created.index);
  upsertEmulatorMeta(created.index, {
    group: input.group || sourceMeta.group || 'Facebook',
    note: input.note ?? sourceMeta.note ?? '',
    enabled: true,
    targetApp: normalizeTargetApp(input.targetApp || sourceMeta.targetApp),
    ...(proxyId ? { proxyId } : proxy ? { proxy } : {}),
    device,
    lastError: '',
  });

  pushLog(
    'ok',
    `Đã nhân bản máy ảo "${source.name}" → "${name}" (#${created.index}${input.randomizeDevice !== false ? ', đã đổi mới IMEI & thiết bị' : ''})`
  );
  return { index: created.index, name };
}

export async function updateEmulatorInstance(
  index: number,
  patch: {
    name?: string;
    group?: string;
    note?: string;
    enabled?: boolean;
    targetApp?: EmulatorTargetApp;
    proxyId?: string | null;
    proxy?: Partial<ProxyConfig> | null;
    device?: Partial<EmulatorDeviceSpec>;
    randomizeIds?: boolean;
  }
): Promise<void> {
  const ld = requireLdConsole();
  const list = await listRawLdInstances();
  const inst = list.find((i) => i.index === index);
  if (!inst) throw new Error(`Không tìm thấy máy ảo #${index}`);

  if (patch.name !== undefined && patch.name.trim() && patch.name.trim() !== inst.name) {
    await runExecText(ld, ['rename', '--index', String(index), '--title', patch.name.trim()], 15_000);
  }

  let nextDevice: EmulatorDeviceSpec | undefined;
  if (patch.device) {
    if (inst.running) {
      throw new Error('Hãy tắt máy ảo trước khi đổi cấu hình thiết bị (Model, IMEI, CPU, RAM).');
    }
    const cur = currentDeviceSpec(index, inst);
    const want = patch.device;
    nextDevice = {
      manufacturer: want.manufacturer?.trim() || cur.manufacturer,
      model: want.model?.trim() || cur.model,
      // Ô IMEI để trống nghĩa là tự sinh số mới
      imei:
        want.imei === undefined
          ? cur.imei
          : want.imei.trim() ||
            generateValidImei(
              EMULATOR_PHONE_PRESETS.find((p) => p.model === (want.model?.trim() || cur.model))?.tac
            ),
      phoneNumber: want.phoneNumber?.trim() || cur.phoneNumber,
      resolutionWidth: want.resolutionWidth || cur.resolutionWidth,
      resolutionHeight: want.resolutionHeight || cur.resolutionHeight,
      dpi: want.dpi || cur.dpi,
      cpu: want.cpu || cur.cpu,
      memoryMb: want.memoryMb || cur.memoryMb,
    };
    const next = nextDevice;
    const diff: Partial<EmulatorDeviceSpec> = {};
    if (next.manufacturer !== cur.manufacturer) diff.manufacturer = next.manufacturer;
    if (next.model !== cur.model) diff.model = next.model;
    if (next.imei !== cur.imei) diff.imei = next.imei;
    if (next.phoneNumber !== cur.phoneNumber) diff.phoneNumber = next.phoneNumber;
    if (next.cpu !== cur.cpu) diff.cpu = next.cpu;
    if (next.memoryMb !== cur.memoryMb) diff.memoryMb = next.memoryMb;
    if (
      next.resolutionWidth !== cur.resolutionWidth ||
      next.resolutionHeight !== cur.resolutionHeight ||
      next.dpi !== cur.dpi
    ) {
      diff.resolutionWidth = next.resolutionWidth;
      diff.resolutionHeight = next.resolutionHeight;
      diff.dpi = next.dpi;
    }
    if (Object.keys(diff).length > 0 || patch.randomizeIds) {
      await applyDeviceSpecToLd(ld, index, diff, Boolean(patch.randomizeIds));
    }
  }

  upsertEmulatorMeta(index, {
    ...(patch.group !== undefined ? { group: patch.group } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    ...(patch.targetApp !== undefined ? { targetApp: patch.targetApp } : {}),
    ...(patch.proxyId !== undefined ? { proxyId: patch.proxyId } : {}),
    ...(patch.proxy !== undefined ? { proxy: patch.proxy } : {}),
    ...(nextDevice ? { device: nextDevice } : {}),
  });

  // Nếu đổi proxy khi máy ảo đang chạy thì áp dụng nóng luôn qua ADB
  if ((patch.proxyId !== undefined || patch.proxy !== undefined) && inst.inAndroid) {
    await applyProxyToInstance(index).catch((err) => {
      throw new Error(`Đã lưu, nhưng chưa gắn được proxy vào máy ảo: ${(err as Error).message}`);
    });
  }
}

export async function randomizeEmulatorDevice(
  index: number,
  presetId?: string
): Promise<EmulatorDeviceSpec> {
  const ld = requireLdConsole();
  const list = await listRawLdInstances();
  const inst = list.find((i) => i.index === index);
  if (!inst) throw new Error(`Không tìm thấy máy ảo #${index}`);
  if (inst.running) {
    throw new Error('Hãy tắt máy ảo trước khi đổi dấu vân tay thiết bị Android.');
  }
  const cur = currentDeviceSpec(index, inst);
  const spec = generateRandomDeviceSpec(presetId, {
    resolutionWidth: cur.resolutionWidth,
    resolutionHeight: cur.resolutionHeight,
    dpi: cur.dpi,
    cpu: cur.cpu,
    memoryMb: cur.memoryMb,
  });
  // Chỉ đổi danh tính máy, giữ nguyên màn hình / CPU / RAM anh đang đặt
  await applyDeviceSpecToLd(ld, index, identityOf(spec), true);
  upsertEmulatorMeta(index, { device: spec });
  pushLog(
    'info',
    `Đã đổi mới thiết bị máy ảo "${inst.name}" (#${index}): ${spec.manufacturer} ${spec.model} · IMEI ${spec.imei}`
  );
  return spec;
}

export async function removeEmulatorInstance(index: number): Promise<void> {
  const ld = requireLdConsole();
  const list = await listRawLdInstances();
  const inst = list.find((i) => i.index === index);
  if (!inst) throw new Error(`Không tìm thấy máy ảo #${index}`);
  if (inst.running) {
    throw new Error(`Hãy tắt máy ảo "${inst.name}" trước khi xóa.`);
  }
  await stopEmulatorProxyBridge(index);
  await runExecText(ld, ['remove', '--index', String(index)], 30_000);
  deleteEmulatorMeta(index);
  pushLog('warn', `Đã xóa máy ảo Android "${inst.name}" (#${index})`);
}

/** Gắn hoặc gỡ Proxy lên máy ảo Android đang chạy (tự mở cầu nối cục bộ cho mọi loại proxy) */
export async function applyProxyToInstance(index: number): Promise<{ enabled: boolean; summary: string }> {
  const meta = getEmulatorMeta(index);
  const resolved = resolveEmulatorProxy(meta);

  if (!resolved.config) {
    await stopEmulatorProxyBridge(index);
    await runEmulatorShell(index, ['settings', 'put', 'global', 'http_proxy', ':0']).catch(() => undefined);
    await runEmulatorShell(index, ['settings', 'delete', 'global', 'http_proxy']).catch(() => undefined);
    await runEmulatorShell(index, ['settings', 'delete', 'global', 'global_http_proxy_host']).catch(() => undefined);
    await runEmulatorShell(index, ['settings', 'delete', 'global', 'global_http_proxy_port']).catch(() => undefined);
    return { enabled: false, summary: 'Mạng trực tiếp máy tính' };
  }

  const bridge = await ensureEmulatorProxyBridge(index, resolved.config);
  const address = `${bridge.androidHost}:${bridge.port}`;
  await runEmulatorShell(index, ['settings', 'put', 'global', 'http_proxy', address]);
  // Đọc lại cho chắc, vì lệnh đi qua ldconsole có thể hỏng mà không báo lỗi
  const applied = await runEmulatorShell(index, ['settings', 'get', 'global', 'http_proxy']);
  if (!applied.includes(address)) throw new Error('Máy ảo chưa nhận proxy');
  const summary = `${resolved.config.type.toUpperCase()} ${resolved.config.host}:${resolved.config.port}`;
  pushLog('info', `Đã gắn Proxy (${summary}) cho máy ảo Android #${index} qua cầu nối cục bộ`);
  return { enabled: true, summary };
}

/** Chờ máy ảo khởi động hoàn tất vào Android (`sys.boot_completed = 1`) */
export async function waitUntilAndroidBooted(
  index: number,
  timeoutMs = 120_000,
  shouldStop?: () => boolean
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shouldStop?.()) return false;
    const list = await listRawLdInstances();
    const inst = list.find((i) => i.index === index);
    if (inst?.inAndroid) {
      const boot = await runEmulatorShell(index, ['getprop', 'sys.boot_completed'], 5_000).catch(
        () => ''
      );
      if (boot.trim() === '1') return true;
    }
    await new Promise((r) => setTimeout(r, 2_000));
  }
  return false;
}

export async function launchEmulatorInstance(index: number): Promise<void> {
  const ld = requireLdConsole();
  const list = await listRawLdInstances();
  const inst = list.find((i) => i.index === index);
  if (!inst) throw new Error(`Không tìm thấy máy ảo #${index}`);

  const meta = getEmulatorMeta(index);
  const resolved = resolveEmulatorProxy(meta);
  if (resolved.config) {
    await ensureEmulatorProxyBridge(index, resolved.config);
  }

  if (!inst.running) {
    await runExecText(ld, ['launch', '--index', String(index)], 20_000);
    pushLog('info', `Đang khởi động máy ảo Android "${inst.name}" (#${index})...`);
  }

  // Khi máy ảo vào Android xong thì tự áp đặt proxy (hoặc xóa proxy cũ nếu đã tắt proxy)
  void waitUntilAndroidBooted(index, 120_000)
    .then(async (ok) => {
      if (!ok) return;
      await new Promise((r) => setTimeout(r, 2_500));
      await applyProxyToInstance(index).catch((err) => {
        pushLog('warn', `Không gắn được Proxy tự động cho máy #${index}: ${(err as Error).message}`);
      });
    })
    .catch(() => undefined);
}

export async function quitEmulatorInstance(index: number): Promise<void> {
  const ld = requireLdConsole();
  await runExecText(ld, ['quit', '--index', String(index)], 25_000);
  await stopEmulatorProxyBridge(index);
  pushLog('info', `Đã tắt máy ảo Android #${index}`);
}

export async function quitAllEmulatorInstances(): Promise<void> {
  const ld = requireLdConsole();
  await runExecText(ld, ['quitall'], 30_000);
  await stopAllEmulatorProxyBridges();
  pushLog('warn', 'Đã tắt tất cả máy ảo Android đang chạy');
}

export async function rebootEmulatorInstance(index: number): Promise<void> {
  const ld = requireLdConsole();
  await runExecText(ld, ['reboot', '--index', String(index)], 25_000);
  pushLog('info', `Đang khởi động lại máy ảo Android #${index}`);
}

export async function sortEmulatorWindows(): Promise<void> {
  const ld = requireLdConsole();
  await runExecText(ld, ['sortWnd'], 15_000);
}

export async function installApkToInstance(index: number, apkPath: string): Promise<void> {
  const cleanPath = apkPath.trim().replace(/^["']|["']$/g, '');
  if (!cleanPath) throw new Error('Chưa chọn tệp APK');
  if (!fs.existsSync(cleanPath)) {
    throw new Error(`Không tìm thấy tệp APK tại: ${cleanPath}`);
  }
  if (!cleanPath.toLowerCase().endsWith('.apk')) {
    throw new Error('Tệp cài đặt phải có đuôi .apk');
  }

  const list = await listRawLdInstances();
  const inst = list.find((i) => i.index === index);
  if (!inst || !inst.inAndroid) {
    throw new Error('Máy ảo phải đang mở hoàn tất mới cài được tệp APK.');
  }

  const { adbPath, ldconsolePath } = detectEmulatorBinaries();
  if (adbPath) {
    const devices = await listAdbDevices();
    const serial = resolveAdbSerialForIndex(index, devices);
    if (serial) {
      const { stdout } = await runExecText(adbPath, ['-s', serial, 'install', '-r', cleanPath], 120_000);
      if (/Failure/i.test(stdout)) {
        throw new Error(`Cài APK thất bại: ${stdout.trim()}`);
      }
      pushLog('ok', `Đã cài APK vào máy ảo "${inst.name}" (#${index})`);
      return;
    }
  }
  if (ldconsolePath) {
    await runExecText(
      ldconsolePath,
      ['installapp', '--index', String(index), '--filename', cleanPath],
      120_000
    );
    pushLog('ok', `Đã cài APK vào máy ảo "${inst.name}" (#${index})`);
    return;
  }
  throw new Error('Không có công cụ ADB/LDConsole để cài APK.');
}

/** Mở ứng dụng theo mã preset (facebook, tiktok, zalo...) hoặc tên package cụ thể */
export async function launchAppOnInstance(
  index: number,
  appOrPkg: EmulatorTargetApp | string
): Promise<{ launched: boolean; packageName: string }> {
  if (appOrPkg === 'current' || !appOrPkg.trim()) {
    return { launched: false, packageName: '' };
  }
  const preset = EMULATOR_APP_PRESETS.find((a) => a.id === appOrPkg);
  const candidates = preset ? preset.packages : [appOrPkg.trim()];
  if (!candidates.length) return { launched: false, packageName: '' };

  let chosenPkg = '';
  for (const pkg of candidates) {
    if (!/^[a-zA-Z0-9._-]+$/.test(pkg)) continue;
    const pathOut = await runEmulatorShell(index, ['pm', 'path', pkg], 6_000).catch(() => '');
    if (pathOut.includes('package:')) {
      chosenPkg = pkg;
      break;
    }
  }
  if (!chosenPkg) {
    const label = preset ? preset.label : appOrPkg;
    throw new Error(`Chưa cài ứng dụng ${label} trên máy ảo #${index}. Hãy cài APK trước.`);
  }

  await runEmulatorShell(
    index,
    ['monkey', '-p', chosenPkg, '-c', 'android.intent.category.LAUNCHER', '1'],
    10_000
  );
  return { launched: true, packageName: chosenPkg };
}

export async function getEmulatorScreenSize(index: number): Promise<{ width: number; height: number }> {
  // cur= là cỡ màn hình theo chiều đang xoay, đúng hệ tọa độ mà lệnh chạm/vuốt dùng
  const display = await runEmulatorShell(index, ['dumpsys', 'window', 'displays'], 6_000).catch(
    () => ''
  );
  const cur = /\bcur=(\d+)x(\d+)/.exec(display);
  if (cur) return { width: Number(cur[1]), height: Number(cur[2]) };
  const out = await runEmulatorShell(index, ['wm', 'size'], 5_000).catch(() => '');
  const sizes = [...out.matchAll(/(\d+)x(\d+)/g)];
  const m = sizes[sizes.length - 1];
  if (m) return { width: Number(m[1]), height: Number(m[2]) };
  const inst = (await listRawLdInstances()).find((i) => i.index === index);
  return { width: inst?.width || 720, height: inst?.height || 1280 };
}

/** Chụp ảnh màn hình PNG trực tiếp từ máy ảo Android */
export async function captureEmulatorScreenshot(index: number): Promise<Buffer> {
  const adbPath = requireAdb();
  const devices = await listAdbDevices();
  const serial = resolveAdbSerialForIndex(index, devices);
  if (!serial) {
    throw new Error('Máy ảo chưa sẵn sàng ADB. Hãy chờ máy khởi động xong rồi thử lại.');
  }
  const buf = await runExecBuffer(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], 12_000);
  if (buf.length < 24 || !buf.subarray(0, 4).equals(PNG_MAGIC)) {
    throw new Error('Không chụp được ảnh màn hình từ máy ảo.');
  }
  return buf;
}

const KEY_CODES: Record<string, string> = {
  home: '3',
  back: '4',
  recents: '187',
  enter: '66',
  delete: '67',
  power: '26',
  volume_up: '24',
  volume_down: '25',
};

export async function sendEmulatorInput(
  index: number,
  action:
    | { kind: 'tap'; x: number; y: number }
    | { kind: 'swipe'; x1: number; y1: number; x2: number; y2: number; durationMs?: number }
    | { kind: 'key'; key: string }
    | { kind: 'text'; text: string }
): Promise<void> {
  if (action.kind === 'tap') {
    const x = Math.max(0, Math.round(action.x));
    const y = Math.max(0, Math.round(action.y));
    await runEmulatorShell(index, ['input', 'tap', String(x), String(y)], 6_000);
    return;
  }
  if (action.kind === 'swipe') {
    const x1 = Math.max(0, Math.round(action.x1));
    const y1 = Math.max(0, Math.round(action.y1));
    const x2 = Math.max(0, Math.round(action.x2));
    const y2 = Math.max(0, Math.round(action.y2));
    const dur = Math.max(120, Math.min(2000, Math.round(action.durationMs ?? 320)));
    await runEmulatorShell(
      index,
      ['input', 'swipe', String(x1), String(y1), String(x2), String(y2), String(dur)],
      8_000
    );
    return;
  }
  if (action.kind === 'key') {
    const code = KEY_CODES[action.key.toLowerCase()];
    if (!code) throw new Error('Phím điều khiển không hỗ trợ');
    await runEmulatorShell(index, ['input', 'keyevent', code], 6_000);
    return;
  }
  if (action.kind === 'text') {
    // Lệnh `input text` của Android chỉ gõ được chữ không dấu: bỏ dấu chứ không bỏ mất chữ
    const cleaned = action.text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^\x20-\x7E]/g, '')
      .slice(0, 200)
      .replace(/ /g, '%s');
    if (!cleaned) throw new Error('Nội dung gõ nhanh hiện hỗ trợ chữ không dấu và số');
    await runEmulatorShell(index, ['input', 'text', cleaned], 8_000);
  }
}
