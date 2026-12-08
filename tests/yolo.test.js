// Tests for the YOLOv8n Open Images detector: the output decoder on its own,
// the whole app with a fake runtime, the real model on a real photo, and the
// fallback to COCO-SSD.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, hasNativePy, startNative } = require('./helpers');

// Open Images class indices (models/oiv7-classes.json).
const CLS = { car: 90, vehicle: 567, plate: 568, hand: 267, face: 264, man: 322, tree: 553 };

// Build a model output [4 + 601][anchors] from boxes in input pixels.
function fakeOutput(boxes, size = 320) {
  const A = boxes.length;
  const out = new Float32Array(605 * A);
  boxes.forEach((b, a) => {
    const [x, y, w, h] = b.box.map((v) => v * size);
    out[a] = x + w / 2;
    out[A + a] = y + h / 2;
    out[2 * A + a] = w;
    out[3 * A + a] = h;
    out[(4 + b.cls) * A + a] = b.score;
  });
  return { out, A };
}

test('decoder: specific beats generic, faces ignored, plates kept, stray hands dropped', async () => {
  const { decode, OIV7_MAP } = await import('../js/yolo.js');
  const names = require('../models/oiv7-classes.json');
  const classes = Object.entries(names)
    .filter(([, l]) => OIV7_MAP[l])
    .map(([i, label]) => ({ index: Number(i), label, ...OIV7_MAP[label] }));
  const { out, A } = fakeOutput([
    { cls: CLS.vehicle, score: 0.7, box: [0.1, 0.4, 0.4, 0.2] }, // generic, same car
    { cls: CLS.car, score: 0.65, box: [0.1, 0.41, 0.4, 0.2] },
    { cls: CLS.plate, score: 0.5, box: [0.25, 0.55, 0.06, 0.03] },
    { cls: CLS.face, score: 0.9, box: [0.7, 0.2, 0.05, 0.05] },
    { cls: CLS.man, score: 0.8, box: [0.6, 0.15, 0.15, 0.5] },
    { cls: CLS.hand, score: 0.6, box: [0.62, 0.4, 0.03, 0.03] }, // inside the pedestrian
    { cls: CLS.hand, score: 0.7, box: [0.7, 0.75, 0.3, 0.25] }, // big, at the edge: ours
  ]);
  const lb = { size: 320, scale: 1, padX: 0, padY: 0, w: 320, h: 320 };
  const dets = decode(out, A, classes, lb, 0.3, 12);
  const got = dets.map((d) => `${d.kind}:${d.short}`).sort();
  assert.deepEqual(got, ['op:OPERATOR', 'ped:PED', 'plate:PLATE', 'veh:CAR']);
  const ped = dets.find((d) => d.kind === 'ped');
  assert.equal(ped.cls, 'PEDESTRIAN'); // "Man" is never shown
});

test('YOLO path: plates are masked on the HUD and in thumbnails; hands and trees mapped', async () => {
  const app = await openApp({
    yolo: 'stub',
    yoloDets: [
      { cls: CLS.car, score: 0.85, box: [0.05, 0.45, 0.5, 0.2] },
      { cls: CLS.plate, score: 0.6, box: [0.22, 0.56, 0.12, 0.05] },
      { cls: CLS.hand, score: 0.8, box: [0.65, 0.6, 0.35, 0.4] },
      { cls: CLS.tree, score: 0.7, box: [0.6, 0.0, 0.3, 0.35] },
    ],
  });
  try {
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('YOLOV8N-OIV7'));
    await app.engage();
    await app.page.waitForSelector('#reads img', { timeout: 20000 });
    await app.page.waitForFunction(() => MU.tracker.tracks.filter((t) => t.id != null).length >= 3);

    const kinds = await app.page.evaluate(() => MU.tracker.tracks.filter((t) => t.id != null).map((t) => t.kind).sort());
    assert.deepEqual(kinds, ['bio', 'op', 'veh']);
    assert.equal(await app.page.evaluate(() => MU.plates.list.length), 1);
    assert.ok(await app.page.evaluate(() => MU.tracker.tracks.some((t) => t.kind === 'veh' && t.plateSeen)));
    await app.page.waitForFunction(() => document.querySelector('#c-plates').textContent === '01');
    assert.notEqual(await app.page.textContent('#c-nature'), '00');

    // The thumbnail in RECENT READS has a black block where the plate is.
    const dark = await app.page.evaluate(async () => {
      const img = document.querySelector('#reads img');
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      // Find the plate's centre inside the crop the thumbnail shows.
      const p = MU.plates.list[0].box;
      const t = MU.tracker.tracks.find((x) => x.kind === 'veh');
      // The crop is centred on the car, so sample around the plate's offset from the car centre.
      const v = document.querySelector('#feed');
      const ar = c.width / c.height;
      let w = t.box[2] * v.videoWidth * 1.1;
      let h = t.box[3] * v.videoHeight * 1.1;
      if (w / h > ar) h = w / ar;
      else w = h * ar;
      const cx = (t.box[0] + t.box[2] / 2) * v.videoWidth;
      const cy = (t.box[1] + t.box[3] / 2) * v.videoHeight;
      const x0 = Math.max(0, Math.min(cx - w / 2, v.videoWidth - w));
      const y0 = Math.max(0, Math.min(cy - h / 2, v.videoHeight - h));
      const px = (((p[0] + p[2] / 2) * v.videoWidth - x0) / w) * c.width;
      const py = (((p[1] + p[3] / 2) * v.videoHeight - y0) / h) * c.height;
      const d = ctx.getImageData(Math.round(px) - 1, Math.round(py) - 1, 3, 3).data;
      let max = 0;
      for (let i = 0; i < d.length; i += 4) max = Math.max(max, d[i], d[i + 1], d[i + 2]);
      return max;
    });
    assert.ok(dark < 40, `plate area in thumbnail should be black, brightest pixel was ${dark}`);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('landscape glasses mode (display glasses mirror the phone at 16:9): compact top bar, cards on screen and apart', async () => {
  const app = await openApp({
    yolo: 'stub',
    query: 'hud',
    viewport: { width: 844, height: 390 },
    yoloDets: [
      { cls: CLS.car, score: 0.85, box: [0.05, 0.45, 0.5, 0.2] },
      { cls: CLS.plate, score: 0.6, box: [0.22, 0.56, 0.12, 0.05] },
      { cls: CLS.hand, score: 0.8, box: [0.65, 0.6, 0.35, 0.4] },
      { cls: CLS.tree, score: 0.7, box: [0.6, 0.0, 0.3, 0.35] },
      { cls: CLS.man, score: 0.7, box: [0.42, 0.3, 0.06, 0.2] },
    ],
  });
  try {
    await app.engage();
    await app.page.waitForFunction(() => (MU.hud.lastCards || []).length >= 4, null, { timeout: 30000 });
    await app.page.waitForTimeout(500);
    const r = await app.page.evaluate(() => ({
      bar: document.querySelector('#topbar').getBoundingClientRect().height,
      W: MU.hud.W,
      H: MU.hud.H,
      cards: MU.hud.lastCards.map((c) => [c.title, c.x, c.y, c.w, c.h]),
    }));
    assert.ok(r.bar < 390 * 0.2, `top bar ${r.bar}px`);
    for (const [t, x, y, w, h] of r.cards) assert.ok(x >= 0 && y >= 0 && x + w <= r.W + 0.5 && y + h <= r.H + 0.5, `${t} on screen`);
    for (let i = 0; i < r.cards.length; i++) {
      for (let j = i + 1; j < r.cards.length; j++) {
        const [a, ax, ay, aw, ah] = r.cards[i];
        const [b, bx, by, bw, bh] = r.cards[j];
        assert.ok(!(ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah), `${a} overlaps ${b}`);
      }
    }
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('gyro reprojection: a head turn moves boxes, and stretches plate masks to cover both spots, before the next detection', async () => {
  const app = await openApp({
    yolo: 'stub',
    query: 'detfps=2',
    yoloDets: [
      { cls: CLS.car, score: 0.85, box: [0.2, 0.45, 0.4, 0.2] },
      { cls: CLS.plate, score: 0.6, box: [0.35, 0.56, 0.1, 0.04] },
    ],
  });
  try {
    await app.engage();
    await app.page.waitForFunction(() => MU.tracker.tracks.some((t) => t.id != null && t.screen) && MU.plates.list.some((p) => p.screen));
    const r = await app.page.evaluate(async () => {
      const frame = () => new Promise((res) => requestAnimationFrame(res));
      MU.detector.detect = () => new Promise(() => {}); // no more detections
      for (let i = 0; i < 20; i++) await frame(); // let the boxes settle
      const car = () => MU.tracker.tracks.find((t) => t.id != null).screen[0];
      const plate = () => MU.plates.list[0].screen;
      const before = [car(), [...plate()]];
      // Turn left at 30 deg/s for 20 x 16 ms = 9.6 degrees.
      for (let i = 0; i < 20; i++) {
        dispatchEvent(new DeviceMotionEvent('devicemotion', { rotationRate: { alpha: 0, beta: 0, gamma: 30 }, interval: 16 }));
      }
      await frame();
      await frame();
      // Expected: 9.6 deg / horizontal FOV of the video x its drawn width.
      const v = document.querySelector('#feed');
      const s = Math.max(MU.hud.W / v.videoWidth, MU.hud.H / v.videoHeight);
      const t = Math.tan((65 * Math.PI) / 360);
      const fx = v.videoWidth >= v.videoHeight ? 65 : (2 * Math.atan((t * v.videoWidth) / v.videoHeight) * 180) / Math.PI;
      return { car: car() - before[0], plateL: plate()[0] - before[1][0], plateR: plate()[2] - before[1][2], expect: (9.6 / fx) * v.videoWidth * s, turn: MU.sensors.turn.x };
    });
    assert.ok(Math.abs(r.turn - 9.6) < 0.01, `turn ${r.turn}`);
    assert.ok(Math.abs(r.car - r.expect) < 2, `car moved ${r.car.toFixed(1)} px, expected ${r.expect.toFixed(1)}`);
    // Fail-safe: the mask still covers where the plate was detected (left edge
    // unchanged) and reaches where the gyro says it is now (right edge moved).
    assert.ok(Math.abs(r.plateL) < 1, `plate mask left edge stayed (${r.plateL.toFixed(1)} px)`);
    assert.ok(Math.abs(r.plateR - r.car) < 1, `plate mask right edge moved ${r.plateR.toFixed(1)} px with the car`);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('real model finds the bus and the people in a street photo', async () => {
  const app = await openApp({ yolo: 'real', query: 'nogpu' });
  try {
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR ONLINE'), null, {
      timeout: 90000,
    });
    assert.match(await app.page.textContent('#boot-log'), /YOLOV8N-OIV7 \/\/ WASM/);
    const dets = await app.page.evaluate(async () => {
      const img = new Image();
      img.src = 'tests/fixtures/street.jpg';
      await img.decode();
      const c = document.createElement('canvas');
      c.width = 416;
      c.height = Math.round((416 * img.naturalHeight) / img.naturalWidth);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const t0 = performance.now();
      for (let i = 0; i < 3; i++) await MU.detector.detect(c, 12, 0.25);
      const ms = (performance.now() - t0) / 3;
      return { ms, dets: await MU.detector.detect(c, 12, 0.25) };
    });
    console.log(`# real model, WebAssembly, 1 thread: ${Math.round(dets.ms)} ms per frame`);
    const labels = JSON.stringify(dets.dets.map((d) => d.label));
    assert.ok(dets.dets.some((d) => d.kind === 'veh'), `no vehicle in ${labels}`);
    assert.ok(dets.dets.some((d) => d.kind === 'ped'), `no people in ${labels}`);
    for (const d of dets.dets) for (const v of d.box) assert.ok(v >= 0 && v <= 1);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('if ONNX Runtime cannot load, the app falls back to COCO-SSD', async () => {
  const app = await openApp({ yolo: 'block' });
  try {
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR ONLINE'));
    const log = await app.page.textContent('#boot-log');
    assert.match(log, /YOLO OFFLINE/);
    assert.match(log, /DETECTOR ONLINE \/\/ COCO-SSD/);
  } finally {
    await app.close();
  }
});

test('cross-origin isolated (tools/serve.mjs headers): WebAssembly runs the real model on several threads, faster', async () => {
  const time = async (isolate) => {
    const app = await openApp({ yolo: 'real', query: 'nogpu', isolate });
    try {
      await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR ONLINE'), null, { timeout: 90000 });
      const r = await app.page.evaluate(async () => {
        const img = new Image();
        img.src = 'tests/fixtures/street.jpg';
        await img.decode();
        const c = document.createElement('canvas');
        c.width = 416;
        c.height = 416;
        c.getContext('2d').drawImage(img, 0, 0, 416, 416);
        await MU.detector.detect(c, 12, 0.25);
        const t0 = performance.now();
        for (let i = 0; i < 4; i++) await MU.detector.detect(c, 12, 0.25);
        return { iso: crossOriginIsolated, threads: MU.detector.threads, ms: (performance.now() - t0) / 4, n: (await MU.detector.detect(c, 12, 0.25)).length };
      });
      r.log = await app.page.textContent('#boot-log');
      assert.deepEqual(app.errors, []);
      return r;
    } finally {
      await app.close();
    }
  };
  const one = await time(false);
  const many = await time(true);
  console.log(`# 1 thread ${one.ms.toFixed(0)} ms, ${many.threads} threads ${many.ms.toFixed(0)} ms`);
  assert.equal(one.iso, false);
  assert.equal(one.threads, 1);
  assert.equal(many.iso, true);
  assert.match(many.log, /DETECTOR ONLINE \/\/ YOLOV8N-OIV7 \/\/ WASM \/\/ \d+ THREADS/);
  assert.equal(many.n, one.n, 'same detections either way');
  if (require('node:os').cpus().length >= 2) {
    assert.ok(many.threads >= 2, `${many.threads} threads`);
    assert.ok(many.ms < one.ms * 0.85, `faster with threads (${one.ms.toFixed(0)} -> ${many.ms.toFixed(0)} ms)`);
  }
});

test('?native: the same model run by tools/native_detect.py gives the same boxes as in the browser, faster', { skip: !hasNativePy && 'needs python3 with numpy + onnxruntime' }, async () => {
  const native = await startNative();
  const run = async (query) => {
    const app = await openApp({ yolo: 'real', query, isolate: true, native: native.port });
    try {
      await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR ONLINE'), null, { timeout: 90000 });
      const r = await app.page.evaluate(async () => {
        const img = new Image();
        img.src = 'tests/fixtures/street.jpg';
        await img.decode();
        const c = document.createElement('canvas');
        c.width = 416;
        c.height = Math.round((416 * img.naturalHeight) / img.naturalWidth);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        await MU.detector.detect(c, 12, 0.25);
        const t0 = performance.now();
        for (let i = 0; i < 4; i++) await MU.detector.detect(c, 12, 0.25);
        return { ms: (performance.now() - t0) / 4, dets: await MU.detector.detect(c, 12, 0.25) };
      });
      r.log = await app.page.textContent('#boot-log');
      assert.deepEqual(app.errors, []);
      return r;
    } finally {
      await app.close();
    }
  };
  try {
    const web = await run('nogpu');
    const nat = await run('nogpu&native');
    console.log(`# browser ${web.ms.toFixed(0)} ms, native ${nat.ms.toFixed(0)} ms per pass`);
    assert.match(nat.log, /DETECTOR ONLINE \/\/ YOLOV8N-OIV7 \/\/ NATIVE/);
    assert.ok(nat.dets.some((d) => d.kind === 'veh') && nat.dets.some((d) => d.kind === 'ped'), JSON.stringify(nat.dets.map((d) => d.label)));
    assert.deepEqual(nat.dets.map((d) => d.label), web.dets.map((d) => d.label), 'same things found');
    nat.dets.forEach((d, i) => d.box.forEach((v, k) => assert.ok(Math.abs(v - web.dets[i].box[k]) < 0.01, `box ${i}`)));
    assert.ok(nat.ms < web.ms, `native faster (${web.ms.toFixed(0)} -> ${nat.ms.toFixed(0)} ms)`);
  } finally {
    native.stop();
  }
});

test('?native with no helper running: says so and runs in the browser', async () => {
  const app = await openApp({ yolo: 'stub', query: 'native' });
  try {
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR ONLINE'));
    const log = await app.page.textContent('#boot-log');
    assert.match(log, /NATIVE DETECTOR NOT RUNNING \/\/ IN-BROWSER/);
    assert.match(log, /DETECTOR ONLINE \/\/ YOLOV8N-OIV7 \/\/ (WASM|WEBGPU)/);
  } finally {
    await app.close();
  }
});

test('tools/serve.mjs sends the isolation headers and refuses paths outside the repo', async () => {
  const { createServer, ISOLATION } = await import('../tools/serve.mjs');
  const server = createServer();
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  try {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    for (const [k, v] of Object.entries(ISOLATION)) assert.equal(res.headers.get(k), v);
    assert.match(await res.text(), /<title>Mobile Unit<\/title>/);
    assert.equal((await fetch(`${base}/js/main.js`)).headers.get('content-type'), 'text/javascript');
    // A raw request with .. in it (fetch would tidy the path first).
    const raw = (p) =>
      new Promise((resolve) => require('node:http').get({ host: 'localhost', port: server.address().port, path: p }, (r) => resolve(r.statusCode)));
    for (const p of ['/../../etc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fetc%2fpasswd']) assert.notEqual(await raw(p), 200, p);
    assert.equal((await fetch(`${base}/.git/config`)).status, 403);
  } finally {
    server.close();
  }
});


test('frame IMU over Web Serial (?imu=serial) drives head turns; the phone gyro steps aside', async () => {
  const init = () => {
    const enc = new TextEncoder();
    let text = 'booting imu\n';
    for (let i = 0; i < 20; i++) text += `G ${1000 + i * 16} 0.5 -10 30\n`;
    // Delivered in awkward chunks, splitting lines.
    const chunks = text.match(/[\s\S]{1,37}/g).map((c) => enc.encode(c));
    const port = {
      open: async () => {},
      close: async () => {},
      readable: new ReadableStream({
        start(ctrl) {
          window.MU_IMU_GO = () => {
            chunks.forEach((c) => ctrl.enqueue(c));
          };
        },
      }),
    };
    Object.defineProperty(navigator, 'serial', { value: { getPorts: async () => [port], requestPort: async () => port }, configurable: true });
  };
  const app = await openApp({ yolo: 'stub', query: 'imu=serial', init });
  try {
    await app.engage();
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('HEAD IMU // ONLINE'));
    const r = await app.page.evaluate(async () => {
      const before = { ...MU.sensors.turn };
      // The phone's gyro is ignored while the frame IMU is on.
      for (let i = 0; i < 10; i++) dispatchEvent(new DeviceMotionEvent('devicemotion', { rotationRate: { alpha: 50, beta: 50, gamma: 50 }, interval: 16 }));
      const afterPhone = { ...MU.sensors.turn };
      MU_IMU_GO();
      await new Promise((res) => setTimeout(res, 300));
      return { before, afterPhone, after: { ...MU.sensors.turn }, lines: MU.imu.lines };
    });
    assert.deepEqual(r.afterPhone, r.before, 'phone gyro ignored');
    assert.equal(r.lines, 20);
    // 19 intervals of 16 ms: yaw 30 deg/s -> x 9.12 deg; pitch -10 deg/s about +y (left) is nose up -> y 3.04 deg.
    assert.ok(Math.abs(r.after.x - r.before.x - 9.12) < 0.01, `x ${r.after.x}`);
    assert.ok(Math.abs(r.after.y - r.before.y - 3.04) < 0.01, `y ${r.after.y}`);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('frame IMU unplugged: phone gyro takes over; plugged back in: picked up again without a tap', async () => {
  const init = () => {
    const enc = new TextEncoder();
    const batch = (t0) => {
      let text = '';
      for (let i = 0; i < 10; i++) text += `G ${t0 + i * 16} 0 0 30\n`;
      return enc.encode(text);
    };
    let opens = 0;
    const port = {
      open: async () => {
        opens++;
      },
      close: async () => {},
      // A real port gives a fresh stream each time it's opened.
      get readable() {
        const n = opens;
        return new ReadableStream({
          start(ctrl) {
            window[`MU_IMU_${n}`] = (unplug) => {
              ctrl.enqueue(batch(n === 1 ? 1000 : 5));
              if (unplug) ctrl.error(new DOMException('device lost', 'NetworkError'));
            };
          },
        });
      },
    };
    const serial = new EventTarget();
    serial.getPorts = async () => [port];
    serial.requestPort = async () => port;
    Object.defineProperty(navigator, 'serial', { value: serial, configurable: true });
  };
  const app = await openApp({ yolo: 'stub', query: 'imu=serial', init });
  try {
    await app.engage();
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('HEAD IMU // ONLINE'));
    await app.page.evaluate(() => MU_IMU_1(true));
    await app.page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('HEAD IMU LOST'), null, { timeout: 3000 });
    const lost = await app.page.evaluate(() => ({ external: MU.sensors.external, imu: MU.imu }));
    assert.equal(lost.external, false, 'phone gyro back in charge');
    assert.equal(lost.imu, null);
    await app.page.evaluate(() => navigator.serial.dispatchEvent(new Event('connect')));
    await app.page.waitForFunction(() => MU.imu?.on && MU.sensors.external);
    const x0 = await app.page.evaluate(() => MU.sensors.turn.x);
    await app.page.evaluate(() => MU_IMU_2(false));
    await app.page.waitForFunction(() => MU.imu.lines === 10);
    const dx = (await app.page.evaluate(() => MU.sensors.turn.x)) - x0;
    // 9 intervals of 16 ms at 30 deg/s; the restarted clock (5 ms) isn't mixed with the old one.
    assert.ok(Math.abs(dx - 4.32) < 0.01, `x ${dx}`);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('?imu=serial without Web Serial: says so and keeps the phone gyro', async () => {
  const app = await openApp({ yolo: 'stub', query: 'imu=serial', init: () => Object.defineProperty(navigator, 'serial', { value: undefined, configurable: true }) });
  try {
    await app.engage();
    await app.page.waitForFunction(() => /HEAD IMU \/\/ NO WEB SERIAL/.test(document.querySelector('#boot-log').textContent));
    const moved = await app.page.evaluate(() => {
      const x0 = MU.sensors.turn.x;
      for (let i = 0; i < 10; i++) dispatchEvent(new DeviceMotionEvent('devicemotion', { rotationRate: { alpha: 0, beta: 0, gamma: 30 }, interval: 16 }));
      return MU.sensors.turn.x - x0;
    });
    assert.ok(Math.abs(moved - 4.8) < 0.01, `phone gyro still used (${moved})`);
  } finally {
    await app.close();
  }
});

test('native helper: refuses bad requests without reading them; a stalled upload does not block the next frame', { skip: !hasNativePy && 'needs python3 with numpy + onnxruntime' }, async () => {
  const net = require('node:net');
  const native = await startNative(['--timeout', '1']);
  const raw = (text, waitMs = 5000) =>
    new Promise((resolve) => {
      const sock = net.connect(native.port, '127.0.0.1', () => sock.write(text));
      let got = '';
      sock.on('data', (b) => (got += b));
      const done = () => resolve(got);
      sock.on('close', done);
      setTimeout(() => (sock.destroy(), done()), waitMs);
    });
  try {
    // Claims 10 GB: answered 400 at once (nothing read, connection closed).
    const t0 = Date.now();
    const big = await raw('POST /detect?size=416&min=0.3&top=0&rows=416 HTTP/1.1\r\nhost: x\r\ncontent-length: 10000000000\r\n\r\nabc');
    assert.match(big, /^HTTP\/1\.[01] 400/);
    assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
    // Promises a whole frame, sends 10 bytes, then stalls.
    const stalled = raw(`POST /detect?size=320&min=0.3&top=0&rows=320 HTTP/1.1\r\nhost: x\r\ncontent-length: ${3 * 320 * 320}\r\n\r\n0123456789`, 4000);
    await new Promise((r) => setTimeout(r, 200));
    // A real frame right behind it is still answered (after the 1 s timeout).
    const t1 = Date.now();
    const res = await fetch(`http://127.0.0.1:${native.port}/detect?size=320&min=0.3&top=0&rows=320`, { method: 'POST', body: new Uint8Array(3 * 320 * 320) });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('x-dims'), /^1,605,\d+$/);
    assert.ok(Date.now() - t1 < 3500, `waited ${Date.now() - t1} ms behind the stalled upload`);
    await stalled;
  } finally {
    native.stop();
  }
});

test('?native: a helper that starts after the page (Pi power-up) is waited for, not skipped', { skip: !hasNativePy && 'needs python3 with numpy + onnxruntime' }, async () => {
  // A free port for the helper, which isn't running yet when the page loads.
  const port = await new Promise((r) => {
    const s = require('node:net').createServer().listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => r(p));
    });
  });
  const app = await openApp({ yolo: 'real', query: 'nogpu&native', isolate: true, native: port });
  let native;
  try {
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('NATIVE DETECTOR STARTING'), null, { timeout: 20000 });
    native = await startNative(['--port', String(port)]);
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR ONLINE'), null, { timeout: 30000 });
    const log = await app.page.textContent('#boot-log');
    assert.match(log, /DETECTOR ONLINE \/\/ YOLOV8N-OIV7 \/\/ NATIVE/);
    assert.doesNotMatch(log, /NOT RUNNING/);
  } finally {
    await app.close();
    native?.stop();
  }
});
