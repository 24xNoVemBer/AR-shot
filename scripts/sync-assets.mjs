#!/usr/bin/env node
/**
 * Syncs static assets, MediaPipe WASM runtime files, ObjectDetector (EfficientDet-Lite0),
 * and PoseLandmarker (Full + Lite fallback) models into `client/public/` so the WebAR
 * client can load everything locally (LAN/offline safe).
 */

import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ASSETS_SRC = path.join(ROOT_DIR, 'assets');
const PUBLIC_DIR = path.join(ROOT_DIR, 'client', 'public');
const ASSETS_DEST = path.join(PUBLIC_DIR, 'assets');
const WASM_DEST = path.join(PUBLIC_DIR, 'wasm');
const MODELS_DEST = path.join(PUBLIC_DIR, 'models');
const MIN_VALID_MODEL_BYTES = 100 * 1024;

const MODEL_SPECS = [
  {
    filename: 'efficientdet_lite0.tflite',
    label: 'ObjectDetector EfficientDet-Lite0',
    urls: [
      'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/latest/efficientdet_lite0.tflite',
      'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/latest/efficientdet_lite0.tflite',
    ],
  },
  {
    filename: 'pose_landmarker_full.task',
    label: 'PoseLandmarker Full FP16',
    urls: [
      'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task',
    ],
  },
  {
    filename: 'pose_landmarker_lite.task',
    label: 'PoseLandmarker Lite FP16 (fallback)',
    urls: [
      'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task',
    ],
  },
];

async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function copyFileIfChanged(src, dest) {
  const srcStat = await fs.stat(src);
  if (await pathExists(dest)) {
    const destStat = await fs.stat(dest);
    if (destStat.size === srcStat.size && Math.abs(destStat.mtimeMs - srcStat.mtimeMs) < 1000) {
      return false;
    }
  }
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.copyFile(src, dest);
  await fs.utimes(dest, srcStat.atime, srcStat.mtime).catch(() => {});
  return true;
}

async function copyDirRecursive(srcDir, destDir, options = {}) {
  let copied = 0;
  let skipped = 0;
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  await fs.mkdir(destDir, { recursive: true });

  const fileNames = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));

  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      const sub = await copyDirRecursive(srcPath, destPath, options);
      copied += sub.copied;
      skipped += sub.skipped;
    } else if (entry.isFile()) {
      if (options.skipSupersededOgg && entry.name.toLowerCase().endsWith('.ogg')) {
        const stem = entry.name.slice(0, -4);
        if (fileNames.has(`${stem}.mp3`) || fileNames.has(`${stem}.wav`)) {
          skipped += 1;
          continue;
        }
      }
      const changed = await copyFileIfChanged(srcPath, destPath);
      if (changed) copied += 1;
      else skipped += 1;
    }
  }
  return { copied, skipped };
}

async function pruneStaleAudioDir(srcDir, destDir) {
  if (!(await pathExists(destDir))) return 0;
  let pruned = 0;
  const destEntries = await fs.readdir(destDir, { withFileTypes: true });
  const srcExists = await pathExists(srcDir);
  const srcFileNames = srcExists
    ? new Set((await fs.readdir(srcDir, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name))
    : new Set();

  for (const entry of destEntries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      if (!(await pathExists(srcPath))) {
        await fs.rm(destPath, { recursive: true, force: true });
        pruned += 1;
      } else {
        pruned += await pruneStaleAudioDir(srcPath, destPath);
      }
    } else if (entry.isFile()) {
      const isOgg = entry.name.toLowerCase().endsWith('.ogg');
      const stem = isOgg ? entry.name.slice(0, -4) : '';
      const supersededOgg = isOgg && (srcFileNames.has(`${stem}.mp3`) || srcFileNames.has(`${stem}.wav`));
      if (!srcFileNames.has(entry.name) || supersededOgg) {
        await fs.rm(destPath, { force: true });
        pruned += 1;
      }
    }
  }
  return pruned;
}

async function syncStaticAssets() {
  if (!(await pathExists(ASSETS_SRC))) {
    console.warn(`[sync-assets] Warning: ${ASSETS_SRC} not found, skipping asset copy.`);
    return;
  }
  const { copied, skipped } = await copyDirRecursive(ASSETS_SRC, ASSETS_DEST, {
    skipSupersededOgg: true,
  });
  const pruned = await pruneStaleAudioDir(
    path.join(ASSETS_SRC, 'audio'),
    path.join(ASSETS_DEST, 'audio')
  );
  console.log(
    `[sync-assets] assets/ -> client/public/assets/ (${copied} copied, ${skipped} up-to-date, ${pruned} stale audio pruned)`
  );
}

async function syncMediaPipeWasm() {
  const candidates = [
    path.join(ROOT_DIR, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm'),
    path.join(ROOT_DIR, 'client', 'node_modules', '@mediapipe', 'tasks-vision', 'wasm'),
  ];

  let wasmSrc = null;
  for (const candidate of candidates) {
    if (await pathExists(candidate)) {
      wasmSrc = candidate;
      break;
    }
  }

  if (!wasmSrc) {
    console.warn(
      '[sync-assets] Warning: @mediapipe/tasks-vision/wasm not found. Run `npm install` first.'
    );
    return;
  }

  const { copied, skipped } = await copyDirRecursive(wasmSrc, WASM_DEST);
  console.log(
    `[sync-assets] MediaPipe WASM -> client/public/wasm/ (${copied} copied, ${skipped} up-to-date)`
  );
}

async function syncModelFile(spec) {
  const destFile = path.join(MODELS_DEST, spec.filename);

  if (await pathExists(destFile)) {
    const stat = await fs.stat(destFile);
    if (stat.size >= MIN_VALID_MODEL_BYTES) {
      const mb = (stat.size / (1024 * 1024)).toFixed(2);
      console.log(`[sync-assets] ${spec.filename} already present (${mb} MB)`);
      return;
    }
    await fs.rm(destFile, { force: true });
  }

  const tmpPath = `${destFile}.tmp`;
  let lastMsg = 'unknown error';

  for (const url of spec.urls) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60_000);
    try {
      console.log(`[sync-assets] Downloading ${spec.filename} (${spec.label})...`);
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }

      await pipeline(Readable.fromWeb(res.body), createWriteStream(tmpPath));
      const stat = await fs.stat(tmpPath);
      if (stat.size < MIN_VALID_MODEL_BYTES) {
        throw new Error(`Downloaded file unexpectedly small (${stat.size} bytes)`);
      }

      await fs.rename(tmpPath, destFile);
      const mb = (stat.size / (1024 * 1024)).toFixed(2);
      console.log(`[sync-assets] Downloaded ${spec.filename} (${mb} MB)`);
      return;
    } catch (err) {
      await fs.rm(tmpPath, { force: true }).catch(() => {});
      lastMsg = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timeout);
    }
  }

  console.warn(
    `[sync-assets] Warning: Could not download ${spec.filename} (${lastMsg}). ` +
      `Client will fall back to MediaPipe CDN/fallback model at runtime.`
  );
}

async function syncModels() {
  await fs.mkdir(MODELS_DEST, { recursive: true });
  for (const spec of MODEL_SPECS) {
    await syncModelFile(spec);
  }
}

async function main() {
  await fs.mkdir(PUBLIC_DIR, { recursive: true });
  await syncStaticAssets();
  await syncMediaPipeWasm();
  await syncModels();
}

main().catch((err) => {
  console.error('[sync-assets] Fatal error:', err);
  process.exitCode = 1;
});
