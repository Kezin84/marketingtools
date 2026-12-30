import { execFile } from 'node:child_process';
import fs from 'node:fs';
import {
  ensureEmulatorProxyBridge,
  stopAllEmulatorProxyBridges,
  stopEmulatorProxyBridge,
} from './emulatorProxyBridge.js';
import {
  detectEmulatorBinaries,
  EMULATOR_APP_PRESETS,
  deleteEmulatorMeta,
  generateRandomDeviceSpec,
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
import { pushLog } from './store.js';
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

/** Đọc danh sách máy ảo từ `ldconsole list2` (hỗ trợ cả LDPlayer 4 và LDPlayer 9) */
export async function listRawLdInstances(): Promise<RawLdInstance[]> {
  const { ldconsolePath } = detectEmulatorBinaries();
  if (!ldconsolePath) return [];
  try {
    const { stdout } = await runExecText(ldconsolePath, ['list2'], 8_000);
    const out: RawLdInstance[] = [];
    for (const rawLine of stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const parts = line.split(',');
      if (parts.length < 6) continue;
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
  } catch {
    return [];
  }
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

/** Chạy lệnh `adb shell` trên máy ảo theo chỉ số (ưu tiên adb trực tiếp, dự phòng ldconsole adb) */
export async function runEmulatorShell(
  index: number,
  shellArgs: string[],
  timeoutMs = 15_000
): Promise<string> {
  const { adbPath, ldconsolePath } = detectEmulatorBinaries();
  if (adbPath) {
    const devices = await listAdbDevices();
    const serial = resolveAdbSerialForIndex(index, devices);
    if (serial) {
      const { stdout } = await runExecText(adbPath, ['-s', serial, 'shell', ...shellArgs], timeoutMs);
      return stdout.trim();
    }
  }
  if (ldconsolePath) {
    // Escaping từng tham số an toàn trước khi truyền cho --command của ldconsole
    const safeCmd = ['shell', ...shellArgs]
      .map((a) => (/^[a-zA-Z0-9_./:=+-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`))
      .join(' ');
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
  spec: EmulatorDeviceSpec,
  randomizeIds = true
): Promise<void> {
  const args = [
    'modify',
    '--index',
    String(index),
    '--resolution',
    `${spec.resolutionWidth},${spec.resolutionHeight},${spec.dpi}`,
    '--cpu',
    String(spec.cpu),
    '--memory',
    String(spec.memoryMb),
    '--manufacturer',
    spec.manufacturer,
    '--model',
    spec.model,
    '--imei',
    spec.imei || 'auto',
    '--pnumber',
    spec.phoneNumber || '',
  ];
  if (randomizeIds) {
    args.push('--imsi', 'auto', '--simserial', 'auto', '--androidid', 'auto', '--mac', 'auto');
  }
  await runExecText(ldconsolePath, args, 25_000);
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

  const before = new Set((await listRawLdInstances()).map((i) => i.index));
  await runExecText(ld, ['add', '--name', name], 45_000);

  const after = await listRawLdInstances();
  const created =
    after.find((i) => !before.has(i.index)) ||
    [...after].reverse().find((i) => i.name === name);
  if (!created) {
    throw new Error('Đã gửi lệnh tạo nhưng không đọc lại được máy ảo mới từ LDPlayer');
  }

  const device = generateRandomDeviceSpec(input.presetId, input.device);
  await applyDeviceSpecToLd(ld, created.index, device, true);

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
    proxyId?: string;
    proxy?: Partial<ProxyConfig> | null;
  }
): Promise<{ index: number; name: string }> {
  const ld = requireLdConsole();
  const list = await listRawLdInstances();
  const source = list.find((i) => i.index === sourceIndex);
  if (!source) throw new Error(`Không tìm thấy máy ảo gốc #${sourceIndex}`);
  if (source.running) {
    throw new Error(`Hãy tắt máy ảo gốc "${source.name}" trước khi nhân bản để tránh lỗi dữ liệu.`);
  }

  const name = String(input.name || '').trim() || `${source.name} (Bản sao)`;
  const before = new Set(list.map((i) => i.index));
  await runExecText(ld, ['copy', '--name', name, '--from', String(sourceIndex)], 120_000);

  const after = await listRawLdInstances();
  const created =
    after.find((i) => !before.has(i.index)) ||
    [...after].reverse().find((i) => i.name === name);
  if (!created) {
    throw new Error('Không tìm thấy máy ảo vừa nhân bản trong danh sách LDPlayer');
  }

  const sourceMeta = getEmulatorMeta(sourceIndex);
  let device = sourceMeta.device || generateRandomDeviceSpec();
  if (input.randomizeDevice !== false) {
    device = generateRandomDeviceSpec(input.presetId, {
      resolutionWidth: device.resolutionWidth,
      resolutionHeight: device.resolutionHeight,
      dpi: device.dpi,
      cpu: device.cpu,
      memoryMb: device.memoryMb,
    });
    await applyDeviceSpecToLd(ld, created.index, device, true);
  }

  upsertEmulatorMeta(created.index, {
    group: input.group || sourceMeta.group || 'Facebook',
    note: input.note ?? sourceMeta.note ?? '',
    enabled: true,
    targetApp: normalizeTargetApp(input.targetApp || sourceMeta.targetApp),
    ...(input.proxyId !== undefined
      ? { proxyId: input.proxyId || null }
      : input.proxy !== undefined
        ? { proxy: input.proxy }
        : sourceMeta.proxyId
          ? { proxyId: sourceMeta.proxyId }
          : sourceMeta.proxy
            ? { proxy: sourceMeta.proxy }
            : {}),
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
    const cur = getEmulatorMeta(index).device || generateRandomDeviceSpec();
    nextDevice = {
      manufacturer: patch.device.manufacturer?.trim() || cur.manufacturer,
      model: patch.device.model?.trim() || cur.model,
      imei: patch.device.imei?.trim() || cur.imei,
      phoneNumber: patch.device.phoneNumber?.trim() || cur.phoneNumber,
      resolutionWidth: patch.device.resolutionWidth || cur.resolutionWidth,
      resolutionHeight: patch.device.resolutionHeight || cur.resolutionHeight,
      dpi: patch.device.dpi || cur.dpi,
      cpu: patch.device.cpu || cur.cpu,
      memoryMb: patch.device.memoryMb || cur.memoryMb,
    };
    await applyDeviceSpecToLd(ld, index, nextDevice, Boolean(patch.randomizeIds));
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
    await applyProxyToInstance(index).catch(() => undefined);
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
  const cur = getEmulatorMeta(index).device;
  const spec = generateRandomDeviceSpec(presetId, {
    resolutionWidth: cur?.resolutionWidth || inst.width || 720,
    resolutionHeight: cur?.resolutionHeight || inst.height || 1280,
    dpi: cur?.dpi || inst.dpi || 320,
    cpu: cur?.cpu || 2,
    memoryMb: cur?.memoryMb || 2048,
  });
  await applyDeviceSpecToLd(ld, index, spec, true);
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
  await runEmulatorShell(index, [
    'settings',
    'put',
    'global',
    'http_proxy',
    `${bridge.androidHost}:${bridge.port}`,
  ]);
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
  const out = await runEmulatorShell(index, ['wm', 'size'], 5_000).catch(() => '');
  const m = /(\d+)x(\d+)/.exec(out);
  if (m) {
    return { width: Number(m[1]), height: Number(m[2]) };
  }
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
    // Chỉ cho phép ký tự ASCII in được để tránh lỗi shell của Android `input text`
    const cleaned = action.text
      .replace(/[^\x20-\x7E]/g, '')
      .slice(0, 200)
      .replace(/ /g, '%s');
    if (!cleaned) throw new Error('Nội dung gõ nhanh hiện hỗ trợ chữ không dấu và số');
    await runEmulatorShell(index, ['input', 'text', cleaned], 8_000);
  }
}
