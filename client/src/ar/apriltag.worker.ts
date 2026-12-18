/**
 * Off-main-thread Web Worker running single-threaded AprilTag `tag36h11` detection
 * via the locally vendored BSD-3-Clause `arenaxr/apriltag-js-standalone` WASM build
 * (`/wasm/apriltag_wasm.js` + `/wasm/apriltag_wasm.wasm`).
 *
 * Uses plain `postMessage` with zero external CDN / Comlink dependencies.
 */

interface InitMessage {
  type: 'init';
  wasmJsUrl: string;
  wasmBinaryUrl: string;
  quadDecimate: number;
  maxDetections: number;
}

interface DetectMessage {
  type: 'detect';
  grayscale: ArrayBuffer;
  width: number;
  height: number;
  timestampMs: number;
}

interface DisposeMessage {
  type: 'dispose';
}

type WorkerInboundMessage = InitMessage | DetectMessage | DisposeMessage;

export interface RawAprilTagWorkerDetection {
  tagId: number;
  /** Center X in normalized video space [0..1]. */
  centerX: number;
  /** Center Y in normalized video space [0..1]. */
  centerY: number;
  /** Tight bounding box in normalized video space [0..1]. */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  confidence: number;
}

interface ReadyReply {
  type: 'ready';
}

interface ResultReply {
  type: 'result';
  timestampMs: number;
  detections: RawAprilTagWorkerDetection[];
  inferenceMs: number;
}

interface ErrorReply {
  type: 'error';
  message: string;
  fatal: boolean;
}

type WorkerOutboundMessage = ReadyReply | ResultReply | ErrorReply;

interface WorkerGlobalLike {
  postMessage(message: WorkerOutboundMessage, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<WorkerInboundMessage>) => void) | null;
}

interface AprilTagEmscriptenModule {
  HEAPU8: Uint8Array;
  HEAP8: Int8Array;
  cwrap<TRet extends 'number' | null>(
    ident: string,
    returnType: TRet,
    argTypes: ReadonlyArray<'number'>,
  ): (...args: number[]) => number;
  getValue(ptr: number, type: 'i32' | 'i8'): number;
}

type AprilTagWasmFactory = (config: {
  wasmBinary: Uint8Array;
  locateFile?: (path: string) => string;
  print?: (text: string) => void;
  printErr?: (text: string) => void;
}) => Promise<AprilTagEmscriptenModule>;

interface ParsedNativeDetection {
  id: number;
  center?: { x: number; y: number };
  corners?: Array<{ x: number; y: number }>;
}

const workerScope = self as unknown as WorkerGlobalLike;

let wasmModule: AprilTagEmscriptenModule | null = null;
let fnInit: (() => number) | null = null;
let fnDestroy: (() => number) | null = null;
let fnSetOptions: ((
  decimate: number,
  sigma: number,
  nthreads: number,
  refineEdges: number,
  maxDetections: number,
  returnPose: number,
  returnSolutions: number,
) => number) | null = null;
let fnSetImgBuffer: ((width: number, height: number, stride: number) => number) | null = null;
let fnDetect: (() => number) | null = null;

let isBusy = false;

function hasWasmMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x73 &&
    bytes[3] === 0x6d
  );
}

function disposeDetector(): void {
  if (fnDestroy) {
    try {
      fnDestroy();
    } catch {
      // Ignore shutdown errors
    }
  }
  wasmModule = null;
  fnInit = null;
  fnDestroy = null;
  fnSetOptions = null;
  fnSetImgBuffer = null;
  fnDetect = null;
}

async function initDetector(msg: InitMessage): Promise<void> {
  disposeDetector();

  const [jsResp, wasmResp] = await Promise.all([
    fetch(msg.wasmJsUrl, { cache: 'force-cache' }),
    fetch(msg.wasmBinaryUrl, { cache: 'force-cache' }),
  ]);

  if (!jsResp.ok) {
    throw new Error(`Failed to fetch AprilTag glue script (${jsResp.status})`);
  }
  if (!wasmResp.ok) {
    throw new Error(`Failed to fetch AprilTag WASM binary (${wasmResp.status})`);
  }

  const [jsText, wasmBuf] = await Promise.all([jsResp.text(), wasmResp.arrayBuffer()]);
  const wasmBytes = new Uint8Array(wasmBuf);
  if (!hasWasmMagic(wasmBytes)) {
    throw new Error('Invalid AprilTag WASM binary header');
  }

  // Evaluate local vendored Emscripten UMD module without importScripts (ES module worker safe)
  const cjsModule: { exports: unknown } = { exports: {} };
  const evaluateFactory = new Function(
    'module',
    'exports',
    `${jsText}\nreturn typeof AprilTagWasm === 'function' ? AprilTagWasm : module.exports;`,
  ) as (m: { exports: unknown }, e: unknown) => unknown;

  const factory = evaluateFactory(cjsModule, cjsModule.exports);
  if (typeof factory !== 'function') {
    throw new Error('AprilTagWasm factory export not found');
  }

  const mod = await (factory as AprilTagWasmFactory)({
    wasmBinary: wasmBytes,
    locateFile: () => msg.wasmBinaryUrl,
    print: () => {},
    printErr: () => {},
  });

  wasmModule = mod;
  fnInit = mod.cwrap('atagjs_init', 'number', []);
  fnDestroy = mod.cwrap('atagjs_destroy', 'number', []);
  fnSetOptions = mod.cwrap('atagjs_set_detector_options', 'number', [
    'number',
    'number',
    'number',
    'number',
    'number',
    'number',
    'number',
  ]);
  fnSetImgBuffer = mod.cwrap('atagjs_set_img_buffer', 'number', ['number', 'number', 'number']);
  fnDetect = mod.cwrap('atagjs_detect', 'number', []);

  const rc = fnInit();
  if (rc !== 0) {
    disposeDetector();
    throw new Error(`atagjs_init failed (${rc})`);
  }

  // Fast 2D-only tag36h11 detection: quad_decimate=2.0, return_pose=0, return_solutions=0
  fnSetOptions(
    msg.quadDecimate,
    0.0, // quad_sigma
    1, // nthreads (single-threaded WASM)
    1, // refine_edges
    msg.maxDetections, // 0 = all
    0, // return_pose = 0 (no slow 3D pose estimation)
    0, // return_solutions = 0
  );
}

function runDetection(
  grayscale: Uint8Array,
  width: number,
  height: number,
): RawAprilTagWorkerDetection[] {
  if (!wasmModule || !fnSetImgBuffer || !fnDetect) return [];
  if (width <= 0 || height <= 0 || grayscale.byteLength < width * height) return [];

  const imgPtr = fnSetImgBuffer(width, height, width);
  if (!imgPtr) return [];

  wasmModule.HEAPU8.set(grayscale.subarray(0, width * height), imgPtr);

  const strJsonPtr = fnDetect();
  if (!strJsonPtr) return [];

  const strLen = wasmModule.getValue(strJsonPtr, 'i32');
  if (strLen <= 0) return [];

  const strDataPtr = wasmModule.getValue(strJsonPtr + 4, 'i32');
  const rawBytes = new Uint8Array(wasmModule.HEAP8.buffer, strDataPtr, strLen);

  let jsonStr = '';
  for (let i = 0; i < strLen; i++) {
    jsonStr += String.fromCharCode(rawBytes[i]);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  const invW = 1 / width;
  const invH = 1 / height;
  const out: RawAprilTagWorkerDetection[] = [];

  for (const entry of parsed as ParsedNativeDetection[]) {
    if (typeof entry?.id !== 'number' || !Number.isFinite(entry.id)) continue;

    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;
    let hasCorners = false;

    if (Array.isArray(entry.corners) && entry.corners.length > 0) {
      for (const c of entry.corners) {
        if (typeof c?.x !== 'number' || typeof c?.y !== 'number') continue;
        const nx = c.x * invW;
        const ny = c.y * invH;
        hasCorners = true;
        if (nx < minX) minX = nx;
        if (ny < minY) minY = ny;
        if (nx > maxX) maxX = nx;
        if (ny > maxY) maxY = ny;
      }
    }

    const cx =
      typeof entry.center?.x === 'number'
        ? entry.center.x * invW
        : hasCorners
          ? (minX + maxX) * 0.5
          : 0.5;
    const cy =
      typeof entry.center?.y === 'number'
        ? entry.center.y * invH
        : hasCorners
          ? (minY + maxY) * 0.5
          : 0.5;

    if (!hasCorners) {
      minX = Math.max(0, cx - 0.04);
      maxX = Math.min(1, cx + 0.04);
      minY = Math.max(0, cy - 0.04);
      maxY = Math.min(1, cy + 0.04);
    }

    out.push({
      tagId: entry.id,
      centerX: cx,
      centerY: cy,
      minX,
      minY,
      maxX,
      maxY,
      confidence: 0.99,
    });
  }

  return out;
}

workerScope.onmessage = async (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      await initDetector(msg);
      workerScope.postMessage({ type: 'ready' });
    } catch (err) {
      workerScope.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
        fatal: true,
      });
    }
    return;
  }

  if (msg.type === 'dispose') {
    disposeDetector();
    return;
  }

  if (msg.type === 'detect') {
    if (!wasmModule || isBusy) return;
    isBusy = true;
    const t0 = performance.now();
    try {
      const gray = new Uint8Array(msg.grayscale);
      const detections = runDetection(gray, msg.width, msg.height);
      workerScope.postMessage({
        type: 'result',
        timestampMs: msg.timestampMs,
        detections,
        inferenceMs: performance.now() - t0,
      });
    } catch (err) {
      workerScope.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
        fatal: false,
      });
    } finally {
      isBusy = false;
    }
  }
};
