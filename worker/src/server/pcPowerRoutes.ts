import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import { env } from '../config/env';

export interface PcPowerConfig {
  name: string;
  mac: string;
  /** Để trống = tự tính theo mạng Wi-Fi hiện tại của điện thoại */
  broadcast: string;
  port: number;
  updatedAt: number;
}

const CONFIG_PATH = path.join(env.dataDir, 'pc-power.json');

function loadConfig(): PcPowerConfig | null {
  if (!fs.existsSync(CONFIG_PATH)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<PcPowerConfig>;
    if (!raw?.mac) return null;
    return {
      name: String(raw.name || 'Máy tính Windows'),
      mac: normalizeMac(raw.mac),
      broadcast: typeof raw.broadcast === 'string' ? raw.broadcast.trim() : '',
      port: clampPort(raw.port),
      updatedAt: Number(raw.updatedAt || 0),
    };
  } catch {
    return null;
  }
}

function saveConfig(cfg: PcPowerConfig): void {
  fs.mkdirSync(env.dataDir, { recursive: true });
  const tmp = `${CONFIG_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf8');
  fs.renameSync(tmp, CONFIG_PATH);
}

function clampPort(raw: unknown): number {
  const n = Math.round(Number(raw));
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : 9;
}

export function normalizeMac(raw: string): string {
  const hex = String(raw || '')
    .trim()
    .replace(/[^0-9a-fA-F]/g, '')
    .toUpperCase();
  if (hex.length !== 12) {
    throw new Error('Địa chỉ MAC không hợp lệ (cần đủ 12 ký tự hex, ví dụ AA:BB:CC:DD:EE:FF).');
  }
  return hex.match(/.{2}/g)!.join(':');
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return 0;
  }
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function intToIpv4(num: number): string {
  return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join('.');
}

function isTailscaleIp(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

/** Tự tìm địa chỉ broadcast của mạng Wi-Fi / LAN nhà mà điện thoại đang nối */
export function detectLanBroadcasts(): string[] {
  const out = new Set<string>();
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (isTailscaleIp(info.address)) continue;
      const ipInt = ipv4ToInt(info.address);
      const maskInt = ipv4ToInt(info.netmask);
      if (!ipInt || !maskInt) continue;
      const bcast = (ipInt | (~maskInt >>> 0)) >>> 0;
      out.add(intToIpv4(bcast));
    }
  }
  return [...out];
}

export function buildMagicPacket(mac: string): Buffer {
  const clean = normalizeMac(mac);
  const macBytes = Buffer.from(
    clean.split(':').map((b) => parseInt(b, 16))
  );
  const packet = Buffer.alloc(6 + 16 * 6);
  packet.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i++) {
    macBytes.copy(packet, 6 + i * 6);
  }
  return packet;
}

function sendUdpOnce(packet: Buffer, host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    let settled = false;
    const done = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      try {
        sock.close();
      } catch {
        // Bỏ qua
      }
      resolve(ok);
    };
    sock.once('error', () => done(false));
    sock.bind(0, () => {
      try {
        sock.setBroadcast(true);
        sock.send(packet, 0, packet.length, port, host, (err) => done(!err));
      } catch {
        done(false);
      }
    });
  });
}

export async function sendWakeOnLan(
  mac: string,
  opts?: { broadcast?: string; port?: number }
): Promise<{ mac: string; targets: string[]; sentPackets: number }> {
  const cleanMac = normalizeMac(mac);
  const packet = buildMagicPacket(cleanMac);
  const primaryPort = clampPort(opts?.port);
  const ports = primaryPort === 9 ? [9, 7] : [primaryPort, 9];

  const targetHosts = new Set<string>(detectLanBroadcasts());
  if (opts?.broadcast && /^\d{1,3}(\.\d{1,3}){3}$/.test(opts.broadcast.trim())) {
    targetHosts.add(opts.broadcast.trim());
  }
  targetHosts.add('255.255.255.255');

  const hosts = [...targetHosts];
  let sentPackets = 0;

  // Gửi 3 đợt cách nhau 150ms để chắc chắn card mạng LAN bắt được gói tin
  for (let round = 0; round < 3; round++) {
    for (const host of hosts) {
      for (const port of ports) {
        const ok = await sendUdpOnce(packet, host, port);
        if (ok) sentPackets += 1;
      }
    }
    if (round < 2) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  if (sentPackets === 0) {
    throw new Error('Không gửi được gói Wake-on-LAN. Hãy kiểm tra điện thoại đang nối Wi-Fi nhà.');
  }
  return { mac: cleanMac, targets: hosts, sentPackets };
}

export function createPcPowerRouter(): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({
      ok: true,
      version: 1,
      config: loadConfig(),
      lanBroadcasts: detectLanBroadcasts(),
    });
  });

  router.put('/', (req, res) => {
    try {
      const mac = normalizeMac(String(req.body?.mac || ''));
      const name = String(req.body?.name || 'Máy tính Windows').trim() || 'Máy tính Windows';
      const broadcastRaw = String(req.body?.broadcast || '').trim();
      if (broadcastRaw && !/^\d{1,3}(\.\d{1,3}){3}$/.test(broadcastRaw)) {
        res.status(400).json({ error: 'Địa chỉ broadcast không hợp lệ (VD: 192.168.1.255).' });
        return;
      }
      const cfg: PcPowerConfig = {
        name,
        mac,
        broadcast: broadcastRaw,
        port: clampPort(req.body?.port),
        updatedAt: Date.now(),
      };
      saveConfig(cfg);
      res.json({ ok: true, config: cfg, lanBroadcasts: detectLanBroadcasts() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/wake', async (req, res) => {
    try {
      const saved = loadConfig();
      const macRaw = String(req.body?.mac || saved?.mac || '').trim();
      if (!macRaw) {
        res.status(400).json({
          error: 'Chưa lưu địa chỉ MAC của máy tính. Hãy mở Trình duyệt ảo khi PC đang bật để tự đồng bộ hoặc nhập MAC.',
        });
        return;
      }
      const broadcast = String(req.body?.broadcast ?? saved?.broadcast ?? '').trim();
      const port = clampPort(req.body?.port ?? saved?.port ?? 9);
      const result = await sendWakeOnLan(macRaw, { broadcast, port });
      console.log(
        `[PcPower] Đã gửi ${result.sentPackets} gói Wake-on-LAN tới ${result.mac} (${result.targets.join(', ')})`
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  return router;
}
