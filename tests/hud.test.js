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

test('holographic style is the default; ?theme=unit and the STYLE button switch it', async () => {
  const app = await openApp();
  try {
    const holo = () => app.page.evaluate(() => [document.body.classList.contains('holo'), MU.tracker && document.querySelector('#style').textContent]);
    assert.deepEqual(await holo(), [true, 'STYLE // HOLO']);
    await app.page.click('#style');
    assert.deepEqual(await holo(), [false, 'STYLE // MOBILE UNIT']);
    // Remembered on reload.
    await app.page.reload();
    assert.deepEqual(await holo(), [false, 'STYLE // MOBILE UNIT']);
    await app.page.goto(app.page.url().replace('?debug', '?debug&theme=holo'));
    assert.deepEqual(await holo(), [true, 'STYLE // HOLO']);
    await app.engage();
    await app.page.waitForTimeout(800);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});
