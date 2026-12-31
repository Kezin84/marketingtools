import { getCamoufoxStatus } from './browserLauncher.js';
import { shutdownAllEmulators, startEmulatorScheduler } from './emulatorRunner.js';
import { clearProxyFromEmulators, countEmulatorsUsingProxy } from './emulatorStore.js';
import { shutdownAll, startScheduler } from './runner.js';
import { createPcBrowserServer } from './server.js';
import { getConfig, pushLog, registerExternalProxyHooks } from './store.js';
import { shutdownAllWorkflowRuns } from './workflowRunner.js';

registerExternalProxyHooks({
  count: countEmulatorsUsingProxy,
  onDelete: clearProxyFromEmulators,
});

// Một lỗi lẻ không được làm tắt cả Trạm PC: ghi lại rồi chạy tiếp
process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.stack || reason.message : String(reason);
  console.error('[PC-Browser] Loi chua xu ly:', msg);
});
process.on('uncaughtException', (err) => {
  console.error('[PC-Browser] Loi chua xu ly:', err.stack || err.message);
});

const cfg = getConfig();
const host = process.env.PC_BROWSER_BIND || '127.0.0.1';
const port = Number(process.env.PC_BROWSER_PORT) || cfg.port;

const server = createPcBrowserServer();

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`[PC-Browser] Cong ${port} dang duoc dung (Tram PC da chay san roi).`);
    process.exit(0);
  }
  console.error('[PC-Browser] Loi may chu:', err.message);
  process.exit(1);
});

server.listen(port, host, () => {
  const cam = getCamoufoxStatus();
  console.log('');
  console.log('==============================================================');
  console.log('  SUPER SONAI — TRAM TRINH DUYET AO PC (Camoufox)');
  console.log('==============================================================');
  console.log(`  Dia chi ket noi : http://${host}:${port}`);
  console.log(`  Ma ket noi      : ${cfg.token}`);
  console.log(
    `  Loi Camoufox    : ${cam.installed ? `Da san sang (${cam.version})` : 'CHUA TAI (chay "yarn setup" hoac bam tren web)'}`
  );
  console.log('--------------------------------------------------------------');
  console.log('  Mo web SUPER SONAI -> Dung chung -> Trinh duyet ao (PC)');
  console.log('  Dan Ma ket noi o tren 1 lan la dung duoc ngay.');
  console.log('  (Giu cua so nay mo khi muon luot; dong lai la tat gon.)');
  console.log('==============================================================');
  console.log('');
  pushLog('info', `Trạm trình duyệt ảo PC đã khởi động trên cổng ${port}`);
  startScheduler();
  startEmulatorScheduler();
});

let closing = false;
async function handleExit(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  console.log(`\n[PC-Browser] Dang dong gon cac cua so trinh duyet (${signal})...`);
  server.close();
  await Promise.allSettled([shutdownAll(), shutdownAllEmulators(), shutdownAllWorkflowRuns()]);
  process.exit(0);
}

process.on('SIGINT', () => void handleExit('SIGINT'));
process.on('SIGTERM', () => void handleExit('SIGTERM'));
