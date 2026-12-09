// Shared test helpers: a static file server for the app, and a browser page
// with a fake camera and a stubbed detector, so tests run offline and give
// the same result every time.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.onnx': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

// headers: extra response headers, e.g. cross-origin isolation (options.isolate).
// native: port of tools/native_detect.py; /detect is passed to it, as
// tools/serve.mjs --native does.
function serve(headers = {}, native = 0) {
  const server = http.createServer((req, res) => {
    if (native && req.url.split('?')[0] === '/detect') {
      const fwd = http.request({ host: '127.0.0.1', port: native, path: req.url, method: req.method, headers: req.headers }, (up) => {
        res.writeHead(up.statusCode, { ...up.headers, ...headers });
        up.pipe(res);
      });
      fwd.on('error', () => res.writeHead(502).end());
      return req.pipe(fwd);
    }
    const rel = decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html');
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT)) {
      res.writeHead(403);
      return res.end();
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404);
        return res.end();
      }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', ...headers });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve(server)));
}

// Fake TensorFlow.js + COCO-SSD. Detections come from window.MU_STUB_DETS,
// given as fractions of the frame, so each test can set up its own scene.
const STUB_LIBS = `
window.tf = { setBackend: async () => true, ready: async () => {}, getBackend: () => 'stub' };
window.cocoSsd = { load: async () => ({ detect: async (src) => {
  const W = src.width || 320, H = src.height || 180;
  return (window.MU_STUB_DETS || []).map((d) => ({
    class: d.class, score: d.score,
    bbox: [d.box[0] * W, d.box[1] * H, d.box[2] * W, d.box[3] * H],
  }));
} }) };`;

// Fake ONNX Runtime for the YOLO path. The "model output" is built from
// window.MU_STUB_YOLO: [{ cls: Open Images class index, score, box: [x, y, w, h]
// as fractions of the model's square input }], so tests control exactly what
// the detector sees without running a 14 MB network.
const STUB_ORT = `
export const env = { wasm: {} };
export class Tensor { constructor(type, data, dims) { Object.assign(this, { type, data, dims }); } }
export const InferenceSession = { create: async () => ({
  inputNames: ['images'], outputNames: ['output0'],
  run: async (feeds) => {
    const size = feeds.images.dims[2], A = 64, C = 605, out = new Float32Array(C * A);
    (window.MU_STUB_YOLO || []).forEach((d, a) => {
      const [x, y, w, h] = d.box.map((v) => v * size);
      out[a] = x + w / 2; out[A + a] = y + h / 2; out[2 * A + a] = w; out[3 * A + a] = h;
      out[(4 + d.cls) * A + a] = d.score;
    });
    return { output0: { dims: [1, C, A], getData: async () => out } };
  },
}) };`;

const ORT_DIST = path.join(ROOT, 'node_modules', 'onnxruntime-web', 'dist');

/**
 * Opens the app in a phone-sized page.
 * options.dets   — stub detections ([{ class, score, box: [x, y, w, h] fractions }])
 * options.cdn    — 'stub' (default), 'block' (detector libraries fail to load),
 *                  or a function(route) to handle CDN requests yourself
 * options.query  — extra URL query, e.g. 'hud' or 'theme=holo'
 * options.native — port of a running tools/native_detect.py (for ?native)
 * options.yolo   — undefined: COCO-SSD stub (?model=coco); 'stub': YOLO path
 *                  with a fake runtime (MU_STUB_YOLO); 'real': the real model
 *                  and ONNX Runtime Web served from node_modules
 */
async function openApp(options = {}) {
  const server = await serve(
    options.isolate ? { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'credentialless' } : {},
    options.native || 0,
  );
  const browser = await chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      // cameras: how many fake cameras the browser offers (default 1)
      options.cameras ? `--use-fake-device-for-media-stream=device-count=${options.cameras}` : '--use-fake-device-for-media-stream',
      '--enable-unsafe-swiftshader',
      // audio: a WAV file played (looped) as the microphone
      ...(options.audio ? [`--use-file-for-fake-audio-capture=${options.audio}`] : []),
      // video: a .y4m or .mjpeg file played (looped) as the camera
      ...(options.video ? [`--use-file-for-fake-video-capture=${options.video}`] : []),
    ],
  });
  const context = await browser.newContext({
    viewport: options.viewport || { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    acceptDownloads: true,
    geolocation: { latitude: 41.59, longitude: -93.62, accuracy: 5 },
    permissions: ['geolocation', 'camera', 'microphone'],
    timezoneId: 'America/Chicago',
    // The service worker would fetch the CDN around the stubs below, so it is
    // off except in the test that checks it (options.sw).
    serviceWorkers: options.sw ? 'allow' : 'block',
  });
  // Every request the app makes (page, workers), for the privacy audit.
  const requests = [];
  context.on('request', (r) => {
    const body = r.postDataBuffer();
    requests.push({ url: r.url(), method: r.method(), bytes: body ? body.length : 0, at: Date.now() });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('dialog', (d) => d.accept());

  await page.addInitScript(
    ([dets, yolo]) => {
      window.MU_STUB_DETS = dets;
      window.MU_STUB_YOLO = yolo;
    },
    [options.dets || [], options.yoloDets || []],
  );
  // init: a script run before the app, e.g. to stub browser APIs.
  if (options.init) await page.addInitScript(options.init);
  const cdn = options.cdn || 'stub';
  // With the service worker on, its own fetches must be stubbed too, which
  // only context-level routes see.
  const router = options.sw ? context : page;
  await router.route('https://cdn.jsdelivr.net/**', (route) => {
    if (typeof cdn === 'function') return cdn(route);
    if (cdn === 'block') return route.abort();
    const url = route.request().url();
    const ort = url.match(/onnxruntime-web@[^/]+\/dist\/([^?]+)/);
    if (ort) {
      const headers = { 'access-control-allow-origin': '*' };
      if (options.yolo === 'stub') return route.fulfill({ contentType: 'text/javascript', headers, body: STUB_ORT });
      if (options.yolo === 'real') {
        const file = path.join(ORT_DIST, path.basename(ort[1]));
        if (!fs.existsSync(file)) return route.abort();
        const type = file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript';
        return route.fulfill({ contentType: type, headers, body: fs.readFileSync(file) });
      }
      return route.abort();
    }
    // tf.min.js gets the whole stub; coco-ssd gets an empty script.
    return route.fulfill({ contentType: 'text/javascript', body: url.includes('tfjs@') ? STUB_LIBS : '' });
  });
  await router.route('https://storage.googleapis.com/**', (route) => route.abort());
  await router.route('https://api.open-meteo.com/**', (route) => route.abort());

  // routes: [[pattern, handler], ...] extra page routes, e.g. a test voice pack.
  for (const [pattern, handler] of options.routes || []) await page.route(pattern, handler);

  const query = ['debug', options.yolo ? '' : 'model=coco', options.query].filter(Boolean).join('&');
  await page.goto(`http://localhost:${server.address().port}/?${query}`);

  return {
    page,
    errors,
    requests,
    context,
    server,
    async engage() {
      await page.click('#engage');
      await page.waitForSelector('body.live', { timeout: 60000 });
    },
    async close() {
      await browser.close();
      server.close();
    },
  };
}

// Reads the file list out of a ZIP (stored entries) without any library.
function zipEntries(buf) {
  const names = [];
  let i = buf.length - 22;
  while (i >= 0 && buf.readUInt32LE(i) !== 0x06054b50) i--;
  if (i < 0) throw new Error('no end-of-central-directory record');
  const count = buf.readUInt16LE(i + 10);
  let p = buf.readUInt32LE(i + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory entry');
    const nameLen = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30);
    const comment = buf.readUInt16LE(p + 32);
    const size = buf.readUInt32LE(p + 24);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const localNameLen = buf.readUInt16LE(local + 26);
    const localExtra = buf.readUInt16LE(local + 28);
    const start = local + 30 + localNameLen + localExtra;
    names.push({ name, data: buf.subarray(start, start + size) });
    p += 46 + nameLen + extra + comment;
  }
  return names;
}

// The native helper needs Python with numpy and onnxruntime; skipped without.
const hasNativePy = (() => {
  try {
    require('node:child_process').execFileSync('python3', ['-c', 'import numpy, onnxruntime'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

async function startNative(extra = []) {
  const { spawn } = require('node:child_process');
  const proc = spawn('python3', [path.join(ROOT, 'tools', 'native_detect.py'), '--port', '0', ...extra], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((resolve, reject) => {
    proc.stdout.on('data', (b) => {
      const m = String(b).match(/127\.0\.0\.1:(\d+)/);
      if (m) resolve(Number(m[1]));
    });
    proc.on('exit', (c) => reject(new Error(`native_detect.py exited ${c}`)));
  });
  return { port, stop: () => proc.kill() };
}

module.exports = { openApp, zipEntries, ROOT, hasNativePy, startNative };
