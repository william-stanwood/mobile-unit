// YOLOv8n trained on Open Images V7 (601 classes), run in the browser with
// ONNX Runtime Web. WebGPU where the browser has it, WebAssembly otherwise.
// Frames never leave the phone: the model file is fetched once, like an image.

const ORT_VERSION = '1.31.1';
const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;

// Open Images classes the HUD uses. Anything not listed is ignored, on purpose:
// faces, heads, eyes and the rest of the body-part classes are never mapped,
// and Man / Woman / Boy / Girl all become a plain PEDESTRIAN (no gender or age).
// generic: a parent class (Vehicle, Person...) that loses to a specific one on
// the same object.
const V = (short, cls, generic) => ({ kind: 'veh', short, cls, generic });
const P = { kind: 'ped', short: 'PED', cls: 'PEDESTRIAN' };
const O = (short, cls) => ({ kind: 'obj', short, cls });
const B = (short, cls, generic) => ({ kind: 'bio', short, cls, generic });
export const OIV7_MAP = {
  Car: V('CAR', 'PASSENGER CAR'),
  Taxi: V('TAXI', 'TAXI'),
  Limousine: V('LIMO', 'LIMOUSINE'),
  Van: V('VAN', 'VAN'),
  Truck: V('TRUCK', 'TRUCK'),
  Bus: V('BUS', 'BUS'),
  Ambulance: V('EMS', 'EMERGENCY VEHICLE'),
  Motorcycle: V('MOTO', 'MOTORCYCLE'),
  Bicycle: V('BIKE', 'BICYCLE'),
  'Golf cart': V('CART', 'GOLF CART'),
  Snowplow: V('PLOW', 'SNOWPLOW'),
  Train: V('TRAIN', 'RAIL'),
  Vehicle: V('VEH', 'VEHICLE', true),
  'Land vehicle': V('VEH', 'LAND VEHICLE', true),

  Person: { ...P, generic: true },
  Man: P,
  Woman: P,
  Boy: P,
  Girl: P,

  'Human hand': { kind: 'op', short: 'OPERATOR', cls: 'HAND' },
  'Human arm': { kind: 'op', short: 'OPERATOR', cls: 'ARM' },

  // Found so it can be covered up. The pixels inside are never read.
  'Vehicle registration plate': { kind: 'plate', short: 'PLATE', cls: 'PLATE' },

  'Traffic light': O('SIGNAL', 'TRAFFIC SIGNAL'),
  'Traffic sign': O('SIGN', 'TRAFFIC SIGN'),
  'Stop sign': O('SIGN', 'STOP SIGN'),
  'Fire hydrant': O('HYDRANT', 'FIRE HYDRANT'),
  'Parking meter': O('METER', 'PARKING METER'),
  'Street light': O('LIGHT', 'STREET LIGHT'),
  Bench: O('BENCH', 'BENCH'),
  Billboard: O('BOARD', 'BILLBOARD'),
  'Waste container': O('BIN', 'WASTE CONTAINER'),

  Tree: B('TREE', 'FLORA // TREE'),
  'Palm tree': B('PALM', 'FLORA // PALM'),
  Maple: B('TREE', 'FLORA // MAPLE'),
  Willow: B('TREE', 'FLORA // WILLOW'),
  'Christmas tree': B('TREE', 'FLORA // CONIFER'),
  Houseplant: B('PLANT', 'POTTED PLANT'),
  Flower: B('FLOWER', 'FLORA // FLOWER'),
  Plant: B('PLANT', 'FLORA', true),
  Bird: B('BIRD', 'AVIAN'),
  Duck: B('BIRD', 'AVIAN // DUCK'),
  Goose: B('BIRD', 'AVIAN // GOOSE'),
  Cat: B('CAT', 'FELINE'),
  Dog: B('DOG', 'CANINE'),
  Squirrel: B('SQUIRREL', 'RODENT'),
  Rabbit: B('RABBIT', 'LAGOMORPH'),
  Raccoon: B('RACCOON', 'PROCYONID'),
  Deer: B('DEER', 'CERVID'),
  Horse: B('HORSE', 'EQUINE'),
  Animal: B('ANIMAL', 'FAUNA', true),

  Television: { kind: 'host', short: 'DISPLAY', cls: 'CENTER STACK' },
  'Computer monitor': { kind: 'host', short: 'DISPLAY', cls: 'CENTER STACK' },
  'Tablet computer': { kind: 'host', short: 'DISPLAY', cls: 'CENTER STACK' },
  Laptop: { kind: 'host', short: 'DISPLAY', cls: 'CENTER STACK' },
  'Mobile phone': { kind: 'host', short: 'HANDSET', cls: 'HANDSET' },
};

const iou = (a, b) => {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y1 = Math.min(a[1] + a[3], b[1] + b[3]);
  const i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  return i / (a[2] * a[3] + b[2] * b[3] - i || 1);
};
// Fraction of a that lies inside b.
const inside = (a, b) => {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y1 = Math.min(a[1] + a[3], b[1] + b[3]);
  return (Math.max(0, x1 - x0) * Math.max(0, y1 - y0)) / (a[2] * a[3] || 1);
};

/**
 * Turns the raw model output into HUD detections. Pure function, so it can be
 * tested without a model.
 * out: Float32Array laid out [4 + classes][anchors] (cx, cy, w, h in input pixels,
 *      then one sigmoid score per class), as Ultralytics exports it.
 * classes: [{ index, label, ...map entry }] for the classes the HUD uses.
 * lb: letterbox { size, scale, padX, padY, w, h } from input pixels to the frame.
 */
export function decode(out, anchors, classes, lb, minScore, maxBoxes) {
  const cand = [];
  for (let a = 0; a < anchors; a++) {
    let best = null;
    let bestScore = minScore;
    for (const c of classes) {
      const s = out[(4 + c.index) * anchors + a];
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
    if (!best) continue;
    const cx = out[a];
    const cy = out[anchors + a];
    const bw = out[2 * anchors + a];
    const bh = out[3 * anchors + a];
    // Back from the padded square to 0..1 of the original frame.
    let x = (cx - bw / 2 - lb.padX) / lb.scale / lb.w;
    let y = (cy - bh / 2 - lb.padY) / lb.scale / lb.h;
    let w = bw / lb.scale / lb.w;
    let h = bh / lb.scale / lb.h;
    const x1 = Math.min(1, x + w);
    const y1 = Math.min(1, y + h);
    x = Math.max(0, x);
    y = Math.max(0, y);
    w = x1 - x;
    h = y1 - y;
    if (w <= 0 || h <= 0) continue;
    // Parent classes rank a little lower, so "Car" beats "Vehicle" on the same car.
    cand.push({ c: best, score: bestScore, rank: bestScore * (best.generic ? 0.85 : 1), box: [x, y, w, h] });
  }

  cand.sort((p, q) => q.rank - p.rank);
  const kept = [];
  for (const d of cand) {
    if (kept.some((k) => k.c.kind === d.c.kind && iou(k.box, d.box) > 0.5)) continue;
    kept.push(d);
  }

  const peds = kept.filter((d) => d.c.kind === 'ped');
  const dets = [];
  for (const d of kept) {
    const { kind, short, cls, label } = d.c;
    if (kind === 'op') {
      // A hand is only yours if it is big or comes in from the edge of the frame,
      // and is not someone else's hand inside a pedestrian box.
      const [x, y, w, h] = d.box;
      const edge = x < 0.02 || y < 0.02 || x + w > 0.98 || y + h > 0.98;
      if (!(edge || w * h > 0.03)) continue;
      if (peds.some((p) => inside(d.box, p.box) > 0.7 && p.box[2] * p.box[3] < 0.3)) continue;
    }
    dets.push({ kind, short, cls, label, score: d.score, box: d.box });
    if (dets.length >= maxBoxes) break;
  }
  return dets;
}

async function fetchWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`MODEL HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !total) return new Uint8Array(await res.arrayBuffer());
  const buf = new Uint8Array(total);
  const reader = res.body.getReader();
  let got = 0;
  let lastPct = -1;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf.set(value, got);
    got += value.length;
    const pct = Math.floor((got / total) * 4) * 25;
    if (pct !== lastPct && pct < 100) onProgress?.(pct);
    lastPct = pct;
  }
  return buf.subarray(0, got);
}

// ?native: the model runs in tools/native_detect.py on this same machine,
// reached through the page's own server (tools/serve.mjs --native), several
// times faster than WebAssembly on the same CPU. The page sends it the
// shrunk 416 x 416 frame and gets back the model output for the anchors
// that scored above the floor. Falls back to
// the browser if it isn't running.
// 502 means the page's server was started with --native but the helper isn't
// answering yet: at power-up on the Pi, Python takes a few seconds to load
// ONNX Runtime, so wait for it (up to waitMs) rather than settle for the
// browser for the whole session. Anything else (404: no --native) falls back
// at once.
// Set when ?native was asked for but the helper never answered (main.js says
// so out loud on a rig with no screen).
export let nativeMissing = false;

async function probeNative(log, waitMs = 15000) {
  const until = performance.now() + waitMs;
  let said = false;
  for (;;) {
    let status = 0;
    try {
      const r = await fetch('detect', { cache: 'no-store' });
      status = r.status;
      const info = r.ok ? await r.json() : null;
      if (info?.ok) return info;
    } catch {}
    if (status !== 502 || performance.now() > until) break;
    if (!said) log?.('NATIVE DETECTOR STARTING // WAITING');
    said = true;
    await new Promise((r) => setTimeout(r, 500));
  }
  log?.('NATIVE DETECTOR NOT RUNNING // IN-BROWSER', 'bad');
  nativeMissing = true;
  return null;
}

function mapClasses(names) {
  const classes = [];
  for (const [i, label] of Object.entries(names)) {
    if (OIV7_MAP[label]) classes.push({ index: Number(i), label, ...OIV7_MAP[label] });
  }
  return classes;
}

// Draws source into the square model input, letterboxed on grey, and returns
// its pixels and where the picture landed.
function letterbox(ctx, size, source) {
  const w = source.width;
  const h = source.height;
  const scale = Math.min(size / w, size / h);
  const dw = Math.round(w * scale);
  const dh = Math.round(h * scale);
  const padX = Math.floor((size - dw) / 2);
  const padY = Math.floor((size - dh) / 2);
  ctx.fillStyle = 'rgb(114,114,114)';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(source, 0, 0, w, h, padX, padY, dw, dh);
  return { px: ctx.getImageData(0, 0, size, size).data, geo: { size, scale, padX, padY, w, h } };
}

async function loadNative(cfg, info, log) {
  const names = await fetch(cfg.names).then((r) => r.json());
  const classes = mapClasses(names);
  const size = cfg.size;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let failing = false;
  // Only the picture's rows are sent (top, rows): the helper puts the grey
  // letterbox bars back. min: it only sends back anchors scoring at least
  // this (the full output is 8.6 MB a frame). A Blob uploads faster than a
  // typed array here (measured: 39 vs 63 ms a round trip).
  let input = new Uint8Array(3 * size * size);
  let top = 0;
  let rows = size;
  const run = async (min = 1) => {
    const r = await fetch(`detect?size=${size}&min=${min}&top=${top}&rows=${rows}`, {
      method: 'POST',
      body: new Blob([input]),
      headers: { 'content-type': 'application/octet-stream' },
    });
    if (!r.ok) throw new Error(`NATIVE DETECTOR HTTP ${r.status}`);
    const dims = (r.headers.get('x-dims') || '').split(',').map(Number);
    return { data: new Float32Array(await r.arrayBuffer()), anchors: dims[2] };
  };
  await run(); // warm-up: the helper loads the model on its first frame
  return {
    name: 'YOLOV8N-OIV7',
    backend: 'NATIVE',
    threads: info.threads || 1,
    async detect(source, maxBoxes, minScore) {
      const { px, geo } = letterbox(ctx, size, source);
      top = geo.padY;
      rows = size - 2 * geo.padY;
      const plane = rows * size;
      if (input.length !== 3 * plane) input = new Uint8Array(3 * plane);
      for (let i = 0, j = top * size * 4; i < plane; i++, j += 4) {
        input[i] = px[j];
        input[plane + i] = px[j + 1];
        input[2 * plane + i] = px[j + 2];
      }
      try {
        const { data, anchors } = await run(minScore);
        if (failing) log?.('NATIVE DETECTOR BACK', 'ok');
        failing = false;
        return decode(data, anchors, classes, geo, minScore, maxBoxes);
      } catch (e) {
        if (!failing) log?.('NATIVE DETECTOR LOST // RESTART IT', 'bad');
        failing = true;
        throw e;
      }
    },
  };
}

export async function loadYolo(cfg, log) {
  const info = cfg.native ? await probeNative(log) : null;
  if (info) return loadNative(cfg, info, log);
  // Some browsers never answer requestAdapter(); give up on WebGPU after 2 s.
  const adapter =
    cfg.webgpu && navigator.gpu
      ? await Promise.race([navigator.gpu.requestAdapter().catch(() => null), new Promise((r) => setTimeout(r, 2000, null))])
      : null;
  const ort = await import(`${ORT_BASE}${adapter ? 'ort.webgpu.min.mjs' : 'ort.wasm.min.mjs'}`).catch(() => {
    throw new Error('RUNTIME DID NOT LOAD');
  });
  ort.env.wasm.wasmPaths = ORT_BASE;
  // Threads need cross-origin isolation, which GitHub Pages does not give us.
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  // On WebAssembly, run inference in a worker so drawing never waits for it.
  ort.env.wasm.proxy = !adapter && cfg.worker !== false;

  const [names, model] = await Promise.all([
    fetch(cfg.names).then((r) => r.json()),
    fetchWithProgress(cfg.url, (p) => log?.(`LOADING MODEL // ${p}%`)),
  ]);
  const classes = mapClasses(names);

  const size = cfg.size;
  const input = new Float32Array(3 * size * size);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  let backend = adapter ? 'WEBGPU' : 'WASM';
  const create = (eps) => ort.InferenceSession.create(model, { executionProviders: eps, graphOptimizationLevel: 'all' });
  let session;
  const run = async () => {
    // The worker proxy takes ownership of the buffer it is given, so hand it a copy.
    const t = new ort.Tensor('float32', ort.env.wasm.proxy ? input.slice() : input, [1, 3, size, size]);
    const res = await session.run({ [session.inputNames[0]]: t });
    return res[session.outputNames[0]];
  };
  try {
    session = await create(adapter ? ['webgpu'] : ['wasm']);
    await run(); // warm-up; WebGPU compiles its shaders here
  } catch (e) {
    if (!adapter) throw e;
    console.warn('WebGPU failed, using WebAssembly', e);
    backend = 'WASM';
    session = await create(['wasm']);
    await run();
  }

  return {
    name: 'YOLOV8N-OIV7',
    backend,
    // CPU threads WebAssembly uses: more than 1 only on a cross-origin isolated
    // page (tools/serve.mjs), not on GitHub Pages.
    threads: backend === 'WASM' ? ort.env.wasm.numThreads : 0,
    // source: a canvas. Returns boxes normalised to 0..1 of the source size.
    async detect(source, maxBoxes, minScore) {
      const { px, geo } = letterbox(ctx, size, source);
      const plane = size * size;
      for (let i = 0, j = 0; i < plane; i++, j += 4) {
        input[i] = px[j] / 255;
        input[plane + i] = px[j + 1] / 255;
        input[2 * plane + i] = px[j + 2] / 255;
      }
      const out = await run();
      const data = await out.getData();
      const anchors = out.dims[2];
      out.dispose?.();
      return decode(data, anchors, classes, geo, minScore, maxBoxes);
    },
  };
}
