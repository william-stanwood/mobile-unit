// Offline start: the service worker keeps the app so a headset works with no signal.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openApp } = require('./helpers');

test('service worker: with no network the app and the real detector start from cache; the manifest makes it installable', async () => {
  const app = await openApp({ sw: true, yolo: 'real', query: 'nogpu' });
  try {
    const { page, server, context } = app;
    // First visit installs the worker. Right after a first install Chromium can
    // take a moment before the new worker handles navigations; a real second
    // visit is much later.
    await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated', null, { timeout: 20000 });
    await page.waitForTimeout(1500);
    // Second visit, through the worker: the model and runtime get cached.
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#boot-log').textContent.includes('DETECTOR ONLINE'), null, { timeout: 90000 });
    await page.waitForFunction(async () => {
      const c = await caches.open('mu-v1');
      const keys = (await c.keys()).map((r) => r.url);
      return ['js/main.js', 'index.html', 'models/yolov8n-oiv7-416.onnx', 'ort-wasm-simd-threaded.wasm'].every((f) => keys.some((k) => k.endsWith(f)));
    }, null, { timeout: 20000 });
    const manifest = await page.evaluate(async () => {
      const href = document.querySelector('link[rel=manifest]').href;
      return (await fetch(href)).json();
    });
    assert.equal(manifest.display, 'fullscreen');
    assert.equal(manifest.start_url, './?app');
    for (const i of manifest.icons) assert.ok(fs.existsSync(path.join(__dirname, '..', i.src)), `${i.src} exists`);

    // Everything the shell list names exists, so the precache is complete.
    const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
    const shell = JSON.parse(sw.match(/const SHELL = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
    for (const f of shell.filter((f) => f !== './')) assert.ok(fs.existsSync(path.join(__dirname, '..', f)), `${f} exists`);
    // ...and every module the app loads is in it.
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'js'))) assert.ok(shell.includes(`js/${f}`), `js/${f} precached`);

    // Network gone: the server stops answering and the CDN can't be reached.
    const url = page.url();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await context.unrouteAll();
    await context.route('https://**', (route) => route.abort('internetdisconnected'));
    // A different query string still opens the cached app.
    await page.goto(url.replace(/\?.*/, '?debug&nogpu&hud'));
    await page.waitForFunction(() => /DETECTOR ONLINE|OFFLINE/.test(document.querySelector('#boot-log').textContent), null, { timeout: 90000 });
    assert.match(await page.textContent('#boot-log'), /DETECTOR ONLINE \/\/ YOLOV8N-OIV7/);
    await app.engage();
  } finally {
    await app.close();
  }
});

test('home-screen launch (?app) reopens with the options used last time', async () => {
  const app = await openApp({ query: 'hud&hudscale=0.6' });
  try {
    const { page } = app;
    const first = page.url();
    await page.goto(first.replace(/\?.*/, '?app'));
    await page.waitForURL(/hudscale=0\.6/);
    assert.equal(new URL(page.url()).search, new URL(first).search);
  } finally {
    await app.close();
  }
});

