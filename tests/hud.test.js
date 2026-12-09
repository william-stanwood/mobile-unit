// End-to-end tests for the HUD. Run with:  npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openApp, zipEntries } = require('./helpers');

const HAND = { class: 'person', score: 0.91, box: [0.55, 0.6, 0.45, 0.4] };
const PEDESTRIAN = { class: 'person', score: 0.82, box: [0.4, 0.38, 0.06, 0.18] };
const CAR = { class: 'car', score: 0.88, box: [0.05, 0.45, 0.35, 0.15] };

const text = (page, sel) => page.textContent(sel);

test('boot screen shows and detector loads', async () => {
  const app = await openApp();
  try {
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR ONLINE'));
    assert.match(await text(app.page, '#boot h1'), /MOBILE UNIT/);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('live HUD fills the status bar', async () => {
  const app = await openApp();
  try {
    await app.engage();
    await app.page.waitForTimeout(1500);
    assert.match(await text(app.page, '#tb-time'), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d\d/);
    assert.match(await text(app.page, '#tb-cam'), /DET \d+FPS/);
    assert.match(await text(app.page, '#tb-nav'), /GPS LOCK/);
    assert.match(await text(app.page, '#tb-sun'), /°/);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('hand becomes OPERATOR, small upright person stays PEDESTRIAN', async () => {
  const app = await openApp({ dets: [HAND, PEDESTRIAN, CAR] });
  try {
    await app.engage();
    await app.page.waitForFunction(() => MU.tracker.tracks.filter((t) => t.id != null).length >= 3, null, { timeout: 15000 });
    const kinds = await app.page.evaluate(() => MU.tracker.tracks.map((t) => t.kind).sort());
    assert.deepEqual(kinds, ['op', 'ped', 'veh']);
    // The operator is not counted as identified (the counter refreshes at 4 Hz).
    await app.page.waitForFunction(() => document.querySelector('#c-ident').textContent === '02', null, { timeout: 3000 });
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('a confirmed car lands in RECENT READS', async () => {
  const app = await openApp({ dets: [CAR] });
  try {
    await app.engage();
    await app.page.waitForSelector('.read:not(.empty) img', { timeout: 15000 });
    assert.match(await text(app.page, '.read:not(.empty) .hi'), /CAR/);
  } finally {
    await app.close();
  }
});

test('flag and export produce a valid ZIP with COCO annotations', async () => {
  const app = await openApp({ dets: [HAND, CAR] });
  try {
    await app.engage();
    await app.page.waitForTimeout(1000);
    await app.page.tap('#flag');
    await app.page.waitForFunction(() => document.querySelector('#export').textContent.includes('01'));
    await app.page.keyboard.press('f');
    await app.page.waitForFunction(() => document.querySelector('#export').textContent.includes('02'));

    await app.page.click('#export');
    await app.page.waitForFunction(() => document.querySelector('#export').textContent.includes('SAVE'));
    const [download] = await Promise.all([app.page.waitForEvent('download'), app.page.click('#export')]);
    const file = path.join(os.tmpdir(), `mu-test-${Date.now()}.zip`);
    await download.saveAs(file);
    const entries = zipEntries(fs.readFileSync(file));
    fs.unlinkSync(file);

    const names = entries.map((e) => e.name);
    assert.ok(names.includes('images/flag-0001.jpg'));
    assert.ok(names.includes('images/flag-0002.jpg'));
    const coco = JSON.parse(entries.find((e) => e.name === 'annotations.json').data.toString());
    assert.equal(coco.images.length, 2);
    const labels = coco.annotations.map((a) => a.hud_label);
    assert.ok(labels.includes('OPERATOR'));
    assert.ok(labels.includes('CAR'));
    // The JPEG really is a JPEG.
    const jpg = entries.find((e) => e.name === 'images/flag-0001.jpg').data;
    assert.equal(jpg[0], 0xff);
    assert.equal(jpg[1], 0xd8);

    // The dialog is accepted, so the flags are cleared afterwards.
    await app.page.waitForFunction(() => document.querySelector('#export').textContent.includes('00'));
  } finally {
    await app.close();
  }
});

test('still runs when the detector cannot load', async () => {
  const app = await openApp({ cdn: 'block' });
  try {
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR OFFLINE'));
    await app.engage();
    await app.page.waitForTimeout(1000);
    assert.match(await text(app.page, '#tb-cam'), /DET OFFLINE/);
    // Only the blocked CDN scripts may complain.
    assert.deepEqual(app.errors.filter((e) => !/Failed to load resource|ERR_FAILED/.test(e)), []);
  } finally {
    await app.close();
  }
});

test('double-tap cycles the scene mode', async () => {
  const app = await openApp();
  try {
    await app.engage();
    await app.page.waitForTimeout(800);
    const tap = async () => {
      await app.page.touchscreen.tap(195, 400);
      await app.page.waitForTimeout(80);
      await app.page.touchscreen.tap(195, 400);
      await app.page.waitForTimeout(300);
    };
    await tap();
    assert.equal(await app.page.evaluate(() => MU.state.mode), 'CABIN');
    await tap();
    assert.equal(await app.page.evaluate(() => MU.state.mode), 'STREET');
    await tap();
    assert.equal(await app.page.evaluate(() => MU.state.mode), 'AUTO');
  } finally {
    await app.close();
  }
});

test('glasses mode (?hud&flip=x): no video, no panels, bigger HUD, mirrored', async () => {
  const app = await openApp({ dets: [CAR], query: 'hud&flip=x' });
  try {
    await app.engage();
    await app.page.waitForFunction(() => MU.tracker.tracks.some((t) => t.id != null));
    const s = await app.page.evaluate(() => ({
      glasses: document.body.classList.contains('glasses'),
      video: getComputedStyle(document.querySelector('#feed')).opacity,
      bottom: getComputedStyle(document.querySelector('#bottom')).display,
      fx: getComputedStyle(document.querySelector('#fx')).display,
      flip: getComputedStyle(document.querySelector('#stage')).transform,
    }));
    assert.deepEqual(s, { glasses: true, video: '0', bottom: 'none', fx: 'none', flip: 'matrix(-1, 0, 0, 1, 0, 0)' });
    // G toggles back to the normal view.
    await app.page.keyboard.press('g');
    assert.equal(await app.page.evaluate(() => document.body.classList.contains('glasses')), false);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('?detfps=3 caps detection passes; the HUD keeps drawing', async () => {
  const app = await openApp({ dets: [CAR], query: 'detfps=3' });
  try {
    await app.engage();
    await app.page.waitForFunction(() => MU.detector);
    const n = await app.page.evaluate(async () => {
      let calls = 0;
      const d = MU.detector;
      const detect = d.detect.bind(d);
      d.detect = (...a) => (calls++, detect(...a));
      let frames = 0;
      const t0 = performance.now();
      while (performance.now() - t0 < 2000) {
        await new Promise((r) => requestAnimationFrame(r));
        frames++;
      }
      return { calls, frames };
    });
    assert.ok(n.calls >= 4 && n.calls <= 7, `${n.calls} passes in 2 s`);
    assert.ok(n.frames > 30, `${n.frames} frames drawn`);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('?detfps=auto: low battery (not charging) holds detection to 3 a second and says why', async () => {
  const init = () => {
    const b = new EventTarget();
    Object.assign(b, { level: 0.1, charging: false });
    navigator.getBattery = async () => b;
  };
  const app = await openApp({ dets: [CAR], query: 'detfps=auto', init });
  try {
    await app.engage();
    await app.page.waitForFunction(() => MU.detector && MU.governor.cap === 3);
    await app.page.waitForFunction(() => document.querySelector('#toast').textContent.includes('ECO // BATTERY // DET 3/S'));
    const calls = await app.page.evaluate(async () => {
      let n = 0;
      const d = MU.detector;
      const detect = d.detect.bind(d);
      d.detect = (...a) => (n++, detect(...a));
      await new Promise((r) => setTimeout(r, 2000));
      return n;
    });
    assert.ok(calls >= 4 && calls <= 7, `${calls} passes in 2 s`);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('?detfps=auto: the best pass time is kept on the device and used on the next visit', async () => {
  // A kept best from an earlier visit (any key for this detector setup).
  const init = () => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('mu-govbest:COCO-SSD:STUB:0:416', '900');
    }
  };
  const app = await openApp({ dets: [CAR], query: 'detfps=auto', init });
  try {
    await app.page.waitForFunction(() => MU.detector);
    const key = await app.page.evaluate(() => `mu-govbest:${MU.detector.name}:${MU.detector.backend}:${MU.detector.threads || 0}:416`);
    assert.equal(key, 'mu-govbest:COCO-SSD:STUB:0:416', 'the stub detector setup the seed assumed');
    assert.equal(await app.page.evaluate(() => MU.governor.best), 900);
    await app.engage();
    await app.page.waitForFunction(() => MU.governor.samples >= 12, null, { timeout: 20000 });
    await app.page.evaluate(() => dispatchEvent(new Event('pagehide')));
    const kept = Number(await app.page.evaluate((k) => localStorage.getItem(k), key));
    // This visit was faster than the kept 900 ms, so its best replaces it
    // (the slower-visit drift is covered in governor.test.js).
    const mine = await app.page.evaluate(() => MU.governor.sessionBest);
    assert.ok(kept > 0 && kept < 900 && Math.abs(kept - mine) <= 0.06, `${kept} vs ${mine}`);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('lens patch (?hud&hudrect=160,160&hudscale=0.6): HUD drawn only inside the centred patch', async () => {
  const app = await openApp({ dets: [CAR], query: 'hud&hudrect=160,160&hudscale=0.6' });
  try {
    await app.engage();
    await app.page.waitForFunction(() => MU.tracker.tracks.some((t) => t.id != null));
    await app.page.waitForTimeout(300);
    const s = await app.page.evaluate(() => {
      const c = document.querySelector('#hud');
      const dpr = c.width / c.getBoundingClientRect().width;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < c.width; x++) {
          if (d[(y * c.width + x) * 4 + 3] === 0) continue;
          n++; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        }
      }
      return {
        n,
        box: [x0, y0, x1 + 1, y1 + 1].map((v) => Math.round(v / dpr)),
        patch: MU.hud.R,
        topbar: getComputedStyle(document.querySelector('#topbar')).display,
      };
    });
    // 390 x 844 screen: a 160 px patch centred at (115, 342).
    assert.deepEqual(s.patch, { x: 115, y: 342, w: 160, h: 160 });
    assert.equal(s.topbar, 'none');
    assert.ok(s.n > 200, `something is drawn (${s.n} px)`);
    const [x0, y0, x1, y1] = s.box;
    assert.ok(x0 >= 115 && y0 >= 342 && x1 <= 275 && y1 <= 502, `drawing ${s.box} stays in the patch`);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('touch calibration in glasses mode: hold to start, drag moves, pinch resizes, double-tap saves', async () => {
  const app = await openApp({ query: 'hud' });
  try {
    await app.engage();
    const r = await app.page.evaluate(async () => {
      const stage = document.querySelector('#stage');
      const ev = (type, id, x, y) =>
        stage.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, pointerType: 'touch', isPrimary: id === 1 }));
      const wait = (ms) => new Promise((res) => setTimeout(res, ms));
      const out = {};
      // Hold still for 0.8 s.
      ev('pointerdown', 1, 200, 400);
      await wait(800);
      ev('pointerup', 1, 200, 400);
      out.started = MU.hud.calibrating && MU.hud.calibTouch;
      // Drag 39 px right (a tenth of the 390 px screen) and 84 px down.
      ev('pointerdown', 1, 195, 400);
      ev('pointermove', 1, 215, 440);
      ev('pointermove', 1, 234, 484);
      ev('pointerup', 1, 234, 484);
      out.afterDrag = { ...MU.hud.calib };
      // Pinch: fingers 100 px apart, then 200.
      ev('pointerdown', 1, 150, 400);
      ev('pointerdown', 2, 250, 400);
      ev('pointermove', 2, 350, 400);
      ev('pointerup', 2, 350, 400);
      ev('pointerup', 1, 150, 400);
      out.afterPinch = { ...MU.hud.calib };
      out.still = MU.hud.calibrating;
      await wait(400);
      // Double-tap.
      ev('pointerdown', 1, 200, 400);
      ev('pointerup', 1, 200, 400);
      await wait(100);
      ev('pointerdown', 1, 200, 400);
      ev('pointerup', 1, 200, 400);
      out.ended = !MU.hud.calibrating;
      out.saved = localStorage.getItem('mu-calib');
      out.mode = MU.state.mode;
      return out;
    });
    assert.ok(r.started, 'a 0.8 s hold starts calibration');
    assert.ok(Math.abs(r.afterDrag.dx - 0.1) < 0.002 && Math.abs(r.afterDrag.dy - 0.1) < 0.002, `drag moved ${JSON.stringify(r.afterDrag)}`);
    assert.equal(r.afterDrag.zoom, 1);
    assert.ok(Math.abs(r.afterPinch.zoom - 2) < 0.01, `pinch zoom ${r.afterPinch.zoom}`);
    assert.ok(r.still, 'still calibrating after drag and pinch');
    assert.ok(r.ended, 'double-tap ends calibration');
    assert.equal(r.saved, '2.000,0.100,0.100');
    assert.equal(r.mode, 'AUTO', 'the double-tap did not also cycle the scene mode');
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('crowded lens patch: cards stay apart and off the centre core, shrinking to a title line when needed', async () => {
  const dets = [
    { class: 'person', score: 0.82, box: [0.3, 0.38, 0.06, 0.18] },
    { class: 'person', score: 0.8, box: [0.42, 0.36, 0.06, 0.18] },
    { class: 'person', score: 0.79, box: [0.55, 0.4, 0.06, 0.18] },
    { class: 'car', score: 0.88, box: [0.3, 0.5, 0.35, 0.15] },
  ];
  const app = await openApp({ dets, query: 'hud&theme=holo&hudrect=200,200&hudscale=0.7' });
  try {
    await app.engage();
    await app.page.waitForFunction(() => MU.tracker.tracks.filter((t) => t.id != null).length >= 3);
    await app.page.waitForTimeout(400);
    const r = await app.page.evaluate(() => ({
      cards: MU.hud.lastCards.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h, rows: c.rows.length })),
      W: MU.hud.W,
      H: MU.hud.H,
    }));
    assert.ok(r.cards.length >= 3, `${r.cards.length} cards`);
    const core = { x: r.W / 2 - 75, y: r.H / 2 - 40, w: 115, h: 80 };
    const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    r.cards.forEach((a, i) => {
      assert.ok(!meet(a, core), `card ${i} clear of the core`);
      r.cards.slice(i + 1).forEach((b, j) => assert.ok(!meet(a, b), `cards ${i} and ${i + 1 + j} apart`));
    });
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('finding the lens patch: ?patchgrid labels the screen; ?hudat centres the patch there', async () => {
  const app = await openApp({ dets: [CAR], query: 'hud&patchgrid' });
  try {
    await app.engage();
    await app.page.waitForTimeout(300);
    // Grid drawn over the whole screen, HUD not drawn.
    const lit = await app.page.evaluate(() => {
      const c = document.querySelector('#hud');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
      return { frac: n / (c.width * c.height), cards: (MU.hud.lastCards || []).length };
    });
    assert.ok(lit.frac > 0.05, `grid covers the screen (${lit.frac})`);
    assert.equal(lit.cards, 0);
    await app.page.goto(app.page.url().replace('patchgrid', 'hudrect=130,130&hudat=300,180'));
    await app.engage();
    assert.deepEqual(await app.page.evaluate(() => MU.hud.R), { x: 235, y: 115, w: 130, h: 130 });
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('holographic style is the phone default; ?theme= and the STYLE button switch it', async () => {
  const app = await openApp();
  try {
    const holo = () => app.page.evaluate(() => [document.body.classList.contains('holo'), MU.tracker && document.querySelector('#style').textContent]);
    assert.deepEqual(await holo(), [true, 'STYLE // HOLO']);
    await app.page.click('#style');
    assert.deepEqual(await holo(), [false, 'STYLE // MOBILE UNIT']);
    // Remembered on reload.
    await app.page.reload();
    assert.deepEqual(await holo(), [false, 'STYLE // MOBILE UNIT']);
    // Then visor, then back round to holo.
    await app.page.click('#style');
    assert.deepEqual(await holo(), [false, 'STYLE // VISOR']);
    assert.equal(await app.page.evaluate(() => document.body.classList.contains('visor')), true);
    await app.page.click('#style');
    assert.deepEqual(await holo(), [true, 'STYLE // HOLO']);
    await app.page.goto(app.page.url().replace('?debug', '?debug&theme=unit'));
    assert.deepEqual(await holo(), [false, 'STYLE // MOBILE UNIT']);
    await app.page.goto(app.page.url().replace('theme=unit', 'theme=holo'));
    assert.deepEqual(await holo(), [true, 'STYLE // HOLO']);
    await app.engage();
    await app.page.waitForTimeout(800);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

// Share of the canvas's solid pixels (alpha > 128) inside each card's rectangle.
// A card drawn as a panel is ~1 (on glasses its fill is opaque black, which a
// reflector shows as clear, but it is still a block); a visor card is only
// type and lines.
const cardCover = (page) => page.evaluate(() => {
  const c = document.querySelector('#hud');
  const h = MU.hud;
  const k = h.dpr * h.scale;
  const ctx = c.getContext('2d');
  return h.lastCards.filter((x) => x.rows.length).map((x) => {
    const d = ctx.getImageData(Math.round(h.R.x * h.dpr + x.x * k) + 3, Math.round(h.R.y * h.dpr + x.y * k) + 3, Math.round(x.w * k) - 6, Math.round(x.h * k) - 6).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++; // not the faint glow
    return n / (d.length / 4);
  });
});

test('glasses (?hud) default to the visor style: no blocks, centre kept clear, chevrons point at cars', async () => {
  const app = await openApp({ dets: [CAR, PEDESTRIAN], query: 'hud' });
  try {
    await app.engage();
    await app.page.waitForFunction(() => MU.tracker.tracks.filter((t) => t.id != null).length >= 2);
    await app.page.waitForFunction(() => MU.hud.lastVisor?.power === 1, null, { timeout: 5000 });
    const r = await app.page.evaluate(() => ({
      style: MU.hud.style,
      visor: document.body.classList.contains('visor'),
      button: document.querySelector('#style').textContent,
      cards: MU.hud.lastCards.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h })),
      W: MU.hud.W,
      H: MU.hud.H,
      top: MU.hud.safeTop,
      chevrons: MU.hud.lastVisor.chevrons,
      // The rings draw themselves in over the first 1.4 s.
      early: MU.hud.visorPower(MU.hud.t0 + 200),
      topbarBg: getComputedStyle(document.querySelector('#topbar')).backgroundColor,
    }));
    assert.equal(r.style, 'visor');
    assert.equal(r.visor, true);
    assert.equal(r.button, 'STYLE // VISOR');
    assert.equal(r.topbarBg, 'rgba(0, 0, 0, 0)', 'top bar has no background');
    assert.ok(r.early > 0 && r.early < 0.6, `power-up ${r.early}`);
    const cover = await cardCover(app.page);
    assert.ok(cover.length >= 2, `${cover.length} cards`);
    for (const f of cover) assert.ok(f < 0.45, `card is type and lines, not a block (${f.toFixed(2)} lit)`);
    // Nothing over the centre: the middle of your view is for the world.
    const cx = r.W / 2;
    const cy = (r.top + r.H) / 2;
    const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    for (const c of r.cards) assert.ok(!meet(c, { x: cx - 30, y: cy - 30, w: 60, h: 60 }), 'card clear of the centre');
    // The car (centre x 0.225) is left of the ring: its chevron points left.
    assert.equal(r.chevrons.length, 1, JSON.stringify(r.chevrons));
    assert.ok(Math.abs(r.chevrons[0].angle) > Math.PI / 2, `points left (${r.chevrons[0].angle})`);
    assert.equal(r.chevrons[0].hot, false);
    // A car closing in (what ?approach marks) turns its chevron hot.
    await app.page.evaluate(() => { MU.tracker.tracks.find((t) => t.kind === 'veh').approaching = true; });
    await app.page.waitForFunction(() => MU.hud.lastVisor.chevrons[0]?.hot === true);
    // The holo style on glasses, for contrast: its cards are blocks.
    await app.page.goto(app.page.url().replace('hud', 'hud&theme=holo'));
    await app.engage();
    await app.page.waitForFunction(() => MU.hud.lastCards?.some((c) => c.rows.length && c.born != null));
    await app.page.waitForTimeout(300);
    assert.equal(await app.page.evaluate(() => MU.hud.style), 'holo');
    const block = await cardCover(app.page);
    assert.ok(block.some((f) => f > 0.9), `holo cards are blocks (${block.map((f) => f.toFixed(2))})`);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('camflip undoes a mirrored camera; calibration keys move the HUD and are saved', async () => {
  const app = await openApp({ dets: [CAR], query: 'hud&camflip=x' });
  try {
    // drawVideo: a canvas that is red on the left, blue on the right, flipped in x.
    const px = await app.page.evaluate(async () => {
      const { drawVideo } = await import('/js/camera.js');
      const src = Object.assign(document.createElement('canvas'), { width: 20, height: 10 });
      const s = src.getContext('2d');
      s.fillStyle = '#f00';
      s.fillRect(0, 0, 10, 10);
      s.fillStyle = '#00f';
      s.fillRect(10, 0, 10, 10);
      const out = Object.assign(document.createElement('canvas'), { width: 20, height: 10 });
      drawVideo(out.getContext('2d'), src, 'x', 0, 0, 20, 10, 0, 0, 20, 10);
      return [...out.getContext('2d').getImageData(2, 5, 1, 1).data.slice(0, 3)];
    });
    assert.deepEqual(px, [0, 0, 255]);
    assert.equal(await app.page.evaluate(() => getComputedStyle(document.querySelector('#feed')).transform), 'matrix(-1, 0, 0, 1, 0, 0)');

    await app.engage();
    await app.page.keyboard.press('c');
    assert.equal(await app.page.evaluate(() => MU.hud.calibrating), true);
    await app.page.keyboard.press('ArrowRight');
    await app.page.keyboard.press('ArrowRight');
    await app.page.keyboard.press('ArrowUp');
    await app.page.keyboard.press('-');
    await app.page.keyboard.press('c');
    const saved = await app.page.evaluate(() => [MU.hud.calibrating, localStorage.getItem('mu-calib')]);
    assert.deepEqual(saved, [false, '0.980,0.020,-0.010']);
    // The mapping now shifts and shrinks the camera picture.
    const [x, y] = await app.page.evaluate(() => MU.hud.mapper()(0.5, 0.5));
    const W = await app.page.evaluate(() => MU.hud.W);
    assert.ok(Math.abs(x - (W / 2 + 0.02 * W)) < 1, `centre x ${x}`);
    assert.ok(y < (await app.page.evaluate(() => MU.hud.H / 2)));
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('?frame=NAME: each headset keeps its own calibration', async () => {
  const init = () => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('mu-calib', '0.500,0.000,0.000');
      localStorage.setItem('mu-calib:p2', '0.800,0.100,0.000');
    }
  };
  const app = await openApp({ dets: [CAR], query: 'hud&frame=P2', init });
  try {
    // The named frame's calibration is used, not the unnamed one.
    assert.deepEqual(await app.page.evaluate(() => MU.hud.calib), { zoom: 0.8, dx: 0.1, dy: 0 });
    await app.engage();
    await app.page.keyboard.press('c');
    await app.page.keyboard.press('ArrowLeft');
    await app.page.keyboard.press('c');
    const r = await app.page.evaluate(() => [localStorage.getItem('mu-calib:p2'), localStorage.getItem('mu-calib'), document.body.textContent.includes('CALIBRATION SAVED // P2')]);
    assert.deepEqual(r, ['0.800,0.090,0.000', '0.500,0.000,0.000', true], 'saved under the frame name only');
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('CAMERA button steps through the cameras, is remembered, and ENGAGE opens the chosen one', async () => {
  const app = await openApp({ cameras: 2 });
  try {
    const { page } = app;
    assert.equal(await page.textContent('#camera'), 'CAMERA // REAR');
    await page.click('#camera');
    await page.waitForFunction(() => document.querySelector('#camera').textContent !== 'CAMERA // REAR');
    const first = await page.textContent('#camera');
    await page.click('#camera');
    await page.waitForFunction((f) => document.querySelector('#camera').textContent !== f, first);
    const second = await page.textContent('#camera');
    assert.notEqual(first, second);
    await page.click('#camera');
    await page.waitForFunction(() => document.querySelector('#camera').textContent === 'CAMERA // REAR');
    await page.click('#camera');
    await page.click('#camera'); // second camera chosen
    await page.waitForFunction((s) => document.querySelector('#camera').textContent === s, second);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mu-camera')));
    await page.reload();
    assert.equal(await page.textContent('#camera'), second, 'remembered');
    await app.engage();
    // Ids change between visits here (as in Safari), so the camera is found again by name.
    const track = await page.evaluate(() => document.querySelector('#feed').srcObject.getVideoTracks()[0].label);
    assert.equal(track, saved.label, 'the chosen camera is the one running');
    assert.doesNotMatch(await page.textContent('#boot-log'), /NOT FOUND/);
    assert.match(await page.textContent('#boot-log'), /FEED LIVE \/\/ .+ \/\/ \d+P\d+/);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('?autostart&cam=2 opens the second camera (the pick is made before the camera opens)', async () => {
  const app = await openApp({ cameras: 2, query: 'autostart&cam=2' });
  try {
    const { page } = app;
    await page.waitForSelector('body.live', { timeout: 20000 });
    const { running, cams } = await page.evaluate(async () => ({
      running: document.querySelector('#feed').srcObject.getVideoTracks()[0].label,
      cams: (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').map((d) => d.label),
    }));
    assert.equal(cams.length, 2);
    assert.equal(running, cams[1]);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('a remembered camera that is gone falls back to the rear camera', async () => {
  const app = await openApp({ init: () => localStorage.setItem('mu-camera', JSON.stringify({ id: 'gone', label: 'USB CAM' })) });
  try {
    await app.engage();
    const logText = await app.page.textContent('#boot-log');
    assert.match(logText, /CHOSEN CAMERA NOT FOUND \/\/ USING REAR/);
    assert.match(logText, /FEED LIVE/);
  } finally {
    await app.close();
  }
});

test('?panel: bearing strip and a list instead of boxes, nearest first, plates still masked', async () => {
  const app = await openApp({ dets: [PEDESTRIAN, CAR], query: 'hud&panel' });
  try {
    await app.engage();
    await app.page.waitForFunction(() => MU.tracker.tracks.filter((t) => t.id != null).length >= 2);
    await app.page.waitForTimeout(400);
    const r = await app.page.evaluate(() => ({
      rows: MU.hud.lastPanel.rows,
      marks: MU.hud.lastPanel.marks.length,
      boxCards: MU.hud.lastCards.filter((c) => c.mode === 'box').length,
      vw: MU.hud.video.videoWidth,
      vh: MU.hud.video.videoHeight,
    }));
    assert.equal(r.boxCards, 0, 'no cards on boxes');
    assert.ok(r.marks >= 2, `${r.marks} strip marks`);
    const veh = r.rows.findIndex((x) => /VEH \d{3}/.test(x.text));
    const ped = r.rows.findIndex((x) => /PED \d{3}/.test(x.text));
    assert.ok(veh >= 0 && ped >= 0, JSON.stringify(r.rows));
    assert.ok(veh < ped, 'bigger (nearer) thing listed first');
    assert.match(r.rows[veh].text, /PLATE MASKED/);
    // Car centre at x = 0.225 of the frame: left of the camera's axis.
    const hfov = r.vw >= r.vh ? 65 : (2 * Math.atan(Math.tan((65 * Math.PI) / 360) * (r.vw / r.vh)) * 180) / Math.PI;
    assert.ok(Math.abs(r.rows[veh].bearing - (0.225 - 0.5) * hfov) < 2, `bearing ${r.rows[veh].bearing}`);
    assert.match(r.rows[veh].text, /\d+°L/);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('?rig=pi: glasses, list, big text and auto rate in one flag; starts without a tap', async () => {
  const app = await openApp({ dets: [CAR], query: 'rig=pi&hudscale=2.4', viewport: { width: 960, height: 540 } });
  try {
    // No click: ?autostart (part of the preset) opens the camera by itself.
    await app.page.waitForSelector('body.live', { timeout: 60000 });
    const r = await app.page.evaluate(() => ({
      glasses: document.body.classList.contains('glasses'),
      panel: MU.hud.panel,
      scale: MU.hud.scale,
      governor: !!MU.governor,
      log: document.querySelector('#boot-log').textContent,
    }));
    assert.equal(r.glasses, true);
    assert.equal(r.panel, true);
    assert.equal(r.scale, 2.4, 'a value in the URL beats the preset');
    // The top bar's text grows with it (11 px at the default 1.35).
    const fs = await app.page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#topbar')).fontSize));
    assert.ok(Math.abs(fs - (11 * 2.4) / 1.35) < 0.6, `top bar ${fs} px`);
    assert.equal(r.governor, true, 'detfps=auto');
    assert.match(r.log, /RIG \/\/ PI/);
    assert.match(r.log, /AUTOSTART/);
    // No IMU port granted here: it says so and carries on (a Pi has no gyro).
    assert.match(r.log, /HEAD IMU \/\/ .* \/\/ NO HEAD TRACKING/);
    await app.page.waitForFunction(() => MU.hud.lastPanel?.rows.some((x) => /VEH \d{3}/.test(x.text)));
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('SELF-TEST lists what this browser can do, then ENGAGE still counts the gyro once', async () => {
  // Headless Chromium's SpeechRecognition.available() crashes the page; the
  // voice tests stub it, here it's simply absent.
  const app = await openApp({ init: () => Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true }) });
  try {
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR ONLINE'));
    await app.page.click('#selftest');
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('SELF-TEST DONE'), null, { timeout: 15000 });
    const log = await app.page.textContent('#boot-log');
    for (const label of ['HTTPS // YES', 'DETECTOR //', 'CAMERAS // 1 LISTED', 'GYRO //', 'VOICE OUT //', 'VOICE IN //', 'FRAME IMU (USB) //', 'BATTERY //', 'OFFLINE //']) assert.ok(log.includes(label), `${label} in ${log}`);
    assert.match(log, /DETECTOR \/\/ .* \/\/ \d+ MS \/\/ UP TO \d+\/S/);
    assert.match(log, /SELF-TEST DONE \/\/ READY/);
    await app.engage();
    const moved = await app.page.evaluate(() => {
      const x0 = MU.sensors.turn.x;
      for (let i = 0; i < 10; i++) dispatchEvent(new DeviceMotionEvent('devicemotion', { rotationRate: { alpha: 0, beta: 0, gamma: 30 }, interval: 16 }));
      return MU.sensors.turn.x - x0;
    });
    assert.ok(Math.abs(moved - 4.8) < 0.01, `gyro counted once (${moved})`);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('ENGAGE pressed while SELF-TEST runs: both finish, no errors', async () => {
  const app = await openApp({ init: () => Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true }) });
  try {
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR ONLINE'));
    await app.page.click('#selftest');
    await app.engage();
    await app.page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('SELF-TEST DONE'), null, { timeout: 15000 });
    await app.page.waitForFunction(() => /DET \d+FPS/.test(document.querySelector('#tb-cam').textContent), null, { timeout: 10000 });
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});
