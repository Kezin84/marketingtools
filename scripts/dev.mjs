import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webDir = path.join(rootDir, 'web');
const workerDir = path.join(rootDir, 'worker');
const isWin = process.platform === 'win32';
const yarnCmd = isWin ? 'yarn.cmd' : 'yarn';

function readWorkerPort() {
  try {
    const envPath = path.join(workerDir, '.env');
    if (fs.existsSync(envPath)) {
      const match = fs
        .readFileSync(envPath, 'utf8')
        .match(/^\s*MEDIA_SERVER_PORT\s*=\s*(\d+)/m);
      if (match) return Number(match[1]);
    }
  } catch {
    // Fallback to default port
  }
  return 3847;
}

function isPortListening(port, host) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    socket.setTimeout(500);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function isWorkerAlreadyRunning(port) {
  return (
    (await isPortListening(port, '127.0.0.1')) ||
    (await isPortListening(port, '::1'))
  );
}

function ensureInstalled(name, dir) {
  if (fs.existsSync(path.join(dir, 'node_modules'))) {
    return Promise.resolve();
  }
  console.log(`[${name}] Chưa thấy node_modules, đang chạy yarn install...`);
  return new Promise((resolve, reject) => {
    const child = spawn(yarnCmd, ['install'], {
      cwd: dir,
      stdio: 'inherit',
      shell: isWin,
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`[${name}] yarn install thất bại (exit code ${code})`));
    });
    child.on('error', reject);
  });
}

function spawnPrefixed(name, colorCode, dir, args) {
  const child = spawn(yarnCmd, args, {
    cwd: dir,
    stdio: ['inherit', 'pipe', 'pipe'],
    shell: isWin,
  });

  const prefix = `\x1b[${colorCode}m[${name}]\x1b[0m `;
  const pipeLines = (stream, target) => {
    let remainder = '';
    stream.on('data', (chunk) => {
      remainder += chunk.toString();
      const lines = remainder.split(/\r?\n/);
      remainder = lines.pop() ?? '';
      for (const line of lines) {
        target.write(`${prefix}${line}\n`);
      }
    });
    stream.on('end', () => {
      if (remainder) target.write(`${prefix}${remainder}\n`);
    });
  };

  pipeLines(child.stdout, process.stdout);
  pipeLines(child.stderr, process.stderr);
  return child;
}

async function main() {
  const onlyArg = process.argv[2];
  const wantWorker = onlyArg !== 'web';
  const wantWeb = onlyArg !== 'worker';

  if (wantWorker) await ensureInstalled('worker', workerDir);
  if (wantWeb) await ensureInstalled('web', webDir);

  const children = [];

  if (wantWorker) {
    const workerPort = readWorkerPort();
    if (await isWorkerAlreadyRunning(workerPort)) {
      console.log(
        `\x1b[33m[worker]\x1b[0m Cổng ${workerPort} đang có Worker chạy sẵn — giữ nguyên để tránh trùng phiên Telegram MTProto.`
      );
    } else {
      children.push(spawnPrefixed('worker', '36', workerDir, ['dev']));
    }
  }

  if (wantWeb) {
    children.push(spawnPrefixed('web', '35', webDir, ['dev']));
  }

  if (children.length === 0) {
    console.log('Không có tiến trình mới nào cần khởi động.');
    return;
  }

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nĐang dừng các tiến trình (${signal})...`);
    for (const child of children) {
      if (child.exitCode === null && !child.killed) {
        try {
          child.kill(signal);
        } catch {
          // Ignore already exited child
        }
      }
    }
    setTimeout(() => process.exit(0), 2500).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  let alive = children.length;
  for (const child of children) {
    child.on('exit', () => {
      alive -= 1;
      if (alive <= 0) {
        process.exit(0);
      }
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
