import { fetchWithAuth, getWorkerBaseUrl } from '@/config/firebase';

export interface WorkerPcPowerConfig {
  name: string;
  mac: string;
  broadcast: string;
  port: number;
  updatedAt: number;
}

export interface WorkerPcPowerState {
  ok: boolean;
  version: number;
  config: WorkerPcPowerConfig | null;
  lanBroadcasts: string[];
}

export class PcPowerOutdatedError extends Error {
  constructor() {
    super('Điện thoại (worker) chưa có tính năng bật máy tính từ xa. Hãy cài gói cập nhật v95.');
    this.name = 'PcPowerOutdatedError';
  }
}

async function callWorker<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetchWithAuth(`${getWorkerBaseUrl()}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });
  if (res.status === 404) throw new PcPowerOutdatedError();
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Lỗi từ điện thoại (HTTP ${res.status})`);
  }
  return data as T;
}

export const pcPowerApi = {
  get: () => callWorker<WorkerPcPowerState>('/api/pc-power'),

  save: (input: { name?: string; mac: string; broadcast?: string; port?: number }) =>
    callWorker<{ ok: boolean; config: WorkerPcPowerConfig; lanBroadcasts: string[] }>(
      '/api/pc-power',
      { method: 'PUT', body: JSON.stringify(input) }
    ),

  wake: (override?: { mac?: string; broadcast?: string; port?: number }) =>
    callWorker<{ ok: boolean; mac: string; targets: string[]; sentPackets: number }>(
      '/api/pc-power/wake',
      { method: 'POST', body: JSON.stringify(override || {}) }
    ),
};
