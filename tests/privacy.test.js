// Privacy audit: records every request the app makes (page and workers) and
// checks the promises in the README: nothing leaves the device, the only
// outside hosts are the pinned CDN files loaded at boot, and optional weather
// sends a location rounded to ~10 km. Run with:  npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp, hasNativePy, startNative } = require('./helpers');

// Counts uses of the browser's other ways to send data, which don't all show
// up as ordinary requests.
const SPIES = () => {
  window.MU_SENT = [];
  const note = (what) => window.MU_SENT.push(what);
  const wrap = (name) => {
    const Orig = window[name];
    if (!Orig) return;
    window[name] = function (...args) {
      note(name);
      return new Orig(...args);
    };
  };
  ['WebSocket', 'EventSource', 'RTCPeerConnection', 'webkitRTCPeerConnection'].forEach(wrap);
  if (navigator.sendBeacon) navigator.sendBeacon = () => (note('sendBeacon'), false);
};

const host = (u) => new URL(u).host;
const local = (u, page) => new URL(u).origin === new URL(page.url()).origin;

test('privacy audit: a live session with the real model sends nothing anywhere', async () => {
  const app = await openApp({ yolo: 'real', query: 'nogpu&hud', init: SPIES });
  try {
    const { page, requests } = app;
    await page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR ONLINE'), null, { timeout: 90000 });
    const bootCount = requests.length;
    await app.engage();
    // Run, flag a frame (stored on the device), switch to glasses mode and back.
    await page.waitForTimeout(3000);
    await page.keyboard.press('f');
    await page.keyboard.press('g');
    await page.waitForTimeout(2000);
    await page.keyboard.press('g');
    await page.waitForTimeout(2000);

    // The model really ran (otherwise "no requests" would prove little).
    assert.match(await page.textContent('#tb-cam'), /DET [1-9]\d*FPS/);

    for (const r of requests) {
      assert.ok(local(r.url, page) || host(r.url) === 'cdn.jsdelivr.net', `unexpected host: ${r.url}`);
      assert.equal(r.method, 'GET', `${r.method} ${r.url}`);
      assert.equal(r.bytes, 0, `request with a body: ${r.url}`);
      if (!local(r.url, page)) assert.match(r.url, /@\d+\.\d+\.\d+\//, `CDN file not pinned to a version: ${r.url}`);
    }
    // The CDN was used at boot (libraries + wasm), never once live.
    assert.ok(requests.slice(0, bootCount).some((r) => !local(r.url, page)), 'expected the runtime from the CDN at boot');
    const live = requests.slice(bootCount).filter((r) => !local(r.url, page));
    assert.deepEqual(live.map((r) => r.url), []);
    assert.deepEqual(await page.evaluate(() => window.MU_SENT), []);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('privacy audit: ?weather sends only a ~10 km location to Open-Meteo, once', async () => {
  const app = await openApp({ query: 'weather', init: SPIES });
  try {
    const { page, requests } = app;
    await app.engage();
    await page.waitForTimeout(3000);
    const out = requests.filter((r) => !local(r.url, page) && host(r.url) !== 'cdn.jsdelivr.net');
    assert.equal(out.length, 1, out.map((r) => r.url).join('\n'));
    const u = new URL(out[0].url);
    assert.equal(u.host, 'api.open-meteo.com');
    assert.equal(out[0].method, 'GET');
    // The test's position is 41.59, -93.62: one decimal place = ~11 km.
    assert.equal(u.searchParams.get('latitude'), '41.6');
    assert.equal(u.searchParams.get('longitude'), '-93.6');
    const keys = [...u.searchParams.keys()].sort();
    assert.deepEqual(keys, ['current', 'daily', 'forecast_days', 'latitude', 'longitude', 'temperature_unit', 'timezone']);
    assert.deepEqual(await page.evaluate(() => window.MU_SENT), []);
  } finally {
    await app.close();
  }
});

test('privacy audit: ?native posts frames only to its own origin, nothing but pixels', { skip: !hasNativePy && 'needs python3 with numpy + onnxruntime' }, async () => {
  const native = await startNative();
  const app = await openApp({ yolo: 'real', query: 'nogpu&native', isolate: true, native: native.port, init: SPIES });
  try {
    const { page, requests } = app;
    await page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR ONLINE'), null, { timeout: 90000 });
    await app.engage();
    await page.waitForTimeout(3000);
    const posts = requests.filter((r) => r.method !== 'GET');
    assert.ok(posts.length > 0, 'expected frames to go to the helper');
    for (const r of posts) {
      assert.ok(local(r.url, page), `POST off the device's server: ${r.url}`);
      const q = new URL(r.url).searchParams;
      assert.equal(new URL(r.url).pathname, '/detect');
      // The body is exactly the picture rows (planar RGB bytes): no other data rides along.
      assert.equal(r.bytes, 3 * Number(q.get('rows')) * Number(q.get('size')), r.url);
      assert.deepEqual([...q.keys()].sort(), ['min', 'rows', 'size', 'top']);
    }
    const out = requests.filter((r) => !local(r.url, page));
    assert.ok(out.every((r) => host(r.url) === 'cdn.jsdelivr.net' && r.method === 'GET'), out.map((r) => r.url).join('\n'));
    assert.deepEqual(await page.evaluate(() => window.MU_SENT), []);
  } finally {
    await app.close();
    native.stop();
  }
});
