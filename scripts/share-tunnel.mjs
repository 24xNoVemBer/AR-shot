#!/usr/bin/env node
/**
 * Windows-compatible Cloudflare Quick Tunnel launcher for AR Laser Tag
 * (adapted from the MIT `ETO-ze/dust2-web` one-command tunnel concept).
 *
 * Usage:
 *   npm run share                 # builds if needed, runs server on :2567, opens https://*.trycloudflare.com
 *   node scripts/share-tunnel.mjs --dev       # tunnels existing/spawned dev server
 *   node scripts/share-tunnel.mjs --no-server # attaches tunnel only to already-running localhost:2567
 *   node scripts/share-tunnel.mjs --build     # forces fresh production build before sharing
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const args = new Set(process.argv.slice(2));
const PORT = Number(process.env.PORT || 2567);
const DEV_MODE = args.has('--dev');
const NO_SERVER = args.has('--no-server');
const FORCE_BUILD = args.has('--build');
const IS_WIN = process.platform === 'win32';

const NPM_CMD = IS_WIN ? 'npm.cmd' : 'npm';
const TARGET_URL = `http://127.0.0.1:${DEV_MODE ? 5173 : PORT}`;
const HEALTH_URL = `http://127.0.0.1:${PORT}/api/health`;

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    if (/vethernet|wsl|docker|loopback|virtual/i.test(name)) continue;
    for (const info of addrs) {
      if (info.family === 'IPv4' && !info.internal) {
        return info.address;
      }
    }
  }
  return '127.0.0.1';
}

function findCloudflared() {
  const check = spawnSync(IS_WIN ? 'where' : 'which', ['cloudflared'], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  if (check.status === 0 && check.stdout.trim()) {
    return check.stdout.trim().split(/\r?\n/)[0];
  }
  if (IS_WIN) {
    const winCandidates = [
      'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
      'C:\\Program Files\\cloudflared\\cloudflared.exe',
    ];
    for (const candidate of winCandidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

async function waitForHealth(url, timeoutMs = 25_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // keep polling until server listens
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (IS_WIN && child.pid) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // ignore cleanup errors
  }
}

async function printQrBanner(tunnelUrl) {
  const lanIp = getLanIp();
  console.log('\n================================================================');
  console.log('  AR LASER TAG — MOBILE WEBAR TUNNEL LIVE');
  console.log('================================================================');
  console.log(`  Public HTTPS URL : ${tunnelUrl}`);
  console.log(`  Local Server URL : http://localhost:${PORT}`);
  console.log(`  Local Wi-Fi LAN  : http://${lanIp}:${PORT}`);
  console.log('----------------------------------------------------------------');
  console.log('  Scan this QR code with your iPhone / Android camera to join!');
  console.log('================================================================\n');

  try {
    const qrcodeMod = await import('qrcode');
    const QRCode = qrcodeMod.default ?? qrcodeMod;
    const asciiQr = await QRCode.toString(tunnelUrl, { type: 'terminal', small: true });
    console.log(asciiQr);
  } catch {
    console.log(`  (Open ${tunnelUrl} directly on your phone)`);
  }
  console.log('Press Ctrl+C to stop the tunnel and server.\n');
}

async function main() {
  const cloudflaredBin = findCloudflared();
  if (!cloudflaredBin) {
    console.error('[share] Error: `cloudflared` was not found on PATH.');
    console.error('[share] Install on Windows: winget install Cloudflare.cloudflared');
    process.exit(1);
  }

  const children = [];
  const cleanup = () => {
    for (const child of children) killTree(child);
  };
  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });

  if (!NO_SERVER) {
    if (DEV_MODE) {
      console.log('[share] Starting dev server (server :2567 + Vite :5173)...');
      const devChild = spawn(NPM_CMD, ['run', 'dev'], {
        cwd: ROOT_DIR,
        stdio: 'inherit',
        shell: IS_WIN,
      });
      children.push(devChild);
    } else {
      const clientIndex = path.join(ROOT_DIR, 'client', 'dist', 'index.html');
      const serverEntry = path.join(ROOT_DIR, 'server', 'dist', 'index.js');

      if (FORCE_BUILD || !fs.existsSync(clientIndex) || !fs.existsSync(serverEntry)) {
        console.log('[share] Building production bundle (shared + client + server)...');
        const buildRes = spawnSync(NPM_CMD, ['run', 'build'], {
          cwd: ROOT_DIR,
          stdio: 'inherit',
          shell: IS_WIN,
        });
        if (buildRes.status !== 0) {
          console.error('[share] Build failed. Fix build errors and retry.');
          process.exit(buildRes.status ?? 1);
        }
      }

      console.log(`[share] Starting AR Laser Tag server on port ${PORT}...`);
      const serverChild = spawn(process.execPath, [serverEntry], {
        cwd: path.join(ROOT_DIR, 'server'),
        env: { ...process.env, PORT: String(PORT), NODE_ENV: 'production' },
        stdio: 'inherit',
      });
      children.push(serverChild);
    }

    const ready = await waitForHealth(HEALTH_URL);
    if (!ready) {
      console.error(`[share] Server did not become healthy at ${HEALTH_URL} within 25s.`);
      cleanup();
      process.exit(1);
    }
    console.log(`[share] Server healthy at ${HEALTH_URL}`);
  }

  console.log(`[share] Launching Cloudflare Quick Tunnel -> ${TARGET_URL}`);
  const tunnelChild = spawn(
    cloudflaredBin,
    ['tunnel', '--url', TARGET_URL, '--no-autoupdate'],
    {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  children.push(tunnelChild);

  let announced = false;
  const urlRegex = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

  const handleOutput = (chunk) => {
    const text = chunk.toString('utf8');
    if (!announced) {
      const match = text.match(urlRegex);
      if (match) {
        announced = true;
        void printQrBanner(match[0]);
      }
    }
    if (!announced && /error|failed/i.test(text)) {
      process.stderr.write(`[cloudflared] ${text}`);
    }
  };

  tunnelChild.stdout.on('data', handleOutput);
  tunnelChild.stderr.on('data', handleOutput);

  tunnelChild.on('exit', (code) => {
    console.log(`[share] cloudflared exited with code ${code ?? 0}`);
    cleanup();
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error('[share] Fatal error:', err);
  process.exit(1);
});
