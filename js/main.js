import { CONFIG } from './config.js';
import { startCamera, startClip, drawVideo, listCameras } from './camera.js';
import { loadDetector, isOperator } from './detector.js';
import { nativeMissing } from './yolo.js';
import { FlagStore, buildExport } from './flags.js';
import { Frame, analyzeScene, boxColour, isCovered } from './analyze.js';
import { Tracker } from './tracker.js';
import { HostId } from './host.js';
import { Sensors } from './sensors.js';
import { sunPosition, msUntilSunset, compass } from './sun.js';
import { Hud } from './hud.js';
import { Panels } from './panels.js';
import { Plates, maskPlates } from './plates.js';
import { Voice, Listener, Cue, callout, report, timeLine, batteryLine, headingLine, recentLine } from './voice.js';
import { SerialImu, imuAxes } from './imu.js';
import { RateGovernor } from './governor.js';
import { selfTest } from './selftest.js';

const $ = (s) => document.querySelector(s);
const RAD = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const video = $('#feed');
const frame = new Frame(CONFIG.detector.inputWidth, CONFIG.display.camflip);
const host = new HostId(CONFIG.host);
const sensors = new Sensors(CONFIG);
const panels = new Panels(CONFIG);
const hud = new Hud($('#hud'), video);
const tracker = new Tracker(CONFIG, onConfirm);
const plates = new Plates();
const voice = new Voice();
voice.on = CONFIG.voice.callouts;
const cue = CONFIG.voice.cue ? new Cue() : null;
// ?voicepack=NAME: the recorded voice (js/voice.js). Lines it lacks, or all of
// them if it doesn't load, use the device's own voice.
if (CONFIG.voice.pack) {
  voice
    .loadPack(`voice/${CONFIG.voice.pack}/`)
    .then((n) => log(`VOICE PACK // ${voice.pack.name.toUpperCase()} // ${n} CLIPS`, 'ok'))
    .catch((e) => log(`VOICE PACK // ${CONFIG.voice.pack.toUpperCase()} NOT LOADED: ${String(e.message || e).toUpperCase()} // DEVICE VOICE`, 'bad'));
}
// Which speaker is which: asked for, or the ear rig's first start.
const EARCHECK_KEY = 'mu-earcheck';
const wantEarCheck = CONFIG.voice.earcheck || (CONFIG.rig === 'ear' && !localStorage.getItem(EARCHECK_KEY));
const earCue = wantEarCheck ? cue ?? new Cue() : null;
const listener = new Listener(CONFIG.voice.lang, onVoiceCommand, onListenState);

const state = { interior: false, interiorScore: 0, hoodColour: null, scene: null, mode: 'AUTO', covered: false };
const cues = new Map();
let detector = null;
let source = null;
let detInterval = 0; // ms between detection passes (EMA)
let sun = null;
let sunset = { at: null, checked: 0 };

// ?debug exposes internals in the console as window.MU
if (new URLSearchParams(location.search).has('debug')) window.MU = { state, plates, hud, get detector() { return detector; }, tracker, host, cues, sensors, voice, listener, get imu() { return imu; }, get governor() { return governor; } };

// ---------------------------------------------------------------- offline

// The service worker (sw.js) keeps the app, model and detector libraries so
// the unit starts with no signal. It stores code only, never frames.
// ?nosw removes it and its cache.
if ('serviceWorker' in navigator) {
  if (new URLSearchParams(location.search).has('nosw')) {
    navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister()));
    caches?.keys().then((ks) => ks.filter((k) => k.startsWith('mu-')).forEach((k) => caches.delete(k)));
  } else {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

// ---------------------------------------------------------------- boot

function log(msg, cls = '') {
  const li = document.createElement('li');
  li.textContent = msg;
  li.className = cls;
  $('#boot-log').append(li);
}

log(`MOBILE UNIT ${CONFIG.unitId} // BOOT`);
if (!isSecureContext) log('WARNING // PAGE IS NOT HTTPS - CAMERA WILL BE BLOCKED', 'bad');
const detectorReady = loadDetector(CONFIG.detector, log)
  .then((d) => {
    detector = d;
    log(`DETECTOR ONLINE // ${d.name} // ${d.backend}${d.threads > 1 ? ` // ${d.threads} THREADS` : ''}`, 'ok');
    if (governor) keepGovernorBest(d);
  })
  .catch((e) => {
    console.warn(e);
    log(`DETECTOR OFFLINE // ${String(e.message || e).toUpperCase()}`, 'bad');
  });

const openCamera = async () => {
  if (camPicked) await camPicked; // ?cam=N decides which camera before it opens
  const src = await startCamera(video, camChoice);
  if (camChoice && !src.fellBack) localStorage.setItem('mu-camera', JSON.stringify(camChoice)); // its id may be new
  return src;
};
$('#engage').addEventListener('click', () => engage(openCamera));
if (CONFIG.rig) log(`RIG // ${CONFIG.rig.toUpperCase()}`);
// ?autostart (set by ?rig=pi): no tap needed. If the browser won't open the
// camera without one, CAMERA FAULT shows and ENGAGE still works.
if (CONFIG.autostart) {
  log('AUTOSTART // OPENING CAMERA');
  queueMicrotask(() => engage(openCamera));
}

// CAMERA: which camera to use; tap to step through them (e.g. a USB camera on
// a glasses frame). Remembered on this device. ?cam=N picks the Nth (from 1).
let camChoice = null; // { id, label } or null for the rear camera
try {
  camChoice = JSON.parse(localStorage.getItem('mu-camera') || 'null');
} catch {}
const camShort = (l) => l.toUpperCase().replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)/i, '').slice(0, 24);
const showCam = () => ($('#camera').textContent = `CAMERA // ${camChoice ? camShort(camChoice.label) : 'REAR'}`);
showCam();
const camParam = Number(new URLSearchParams(location.search).get('cam'));
const camPicked =
  camParam >= 1
    ? listCameras()
        .then((cams) => {
          const c = cams[camParam - 1];
          if (c?.id) {
            camChoice = c;
            showCam();
          }
        })
        .catch(() => {})
    : null;
$('#camera').addEventListener('click', async () => {
  const cams = (await listCameras({ unlock: true })).filter((c) => c.id);
  if (!cams.length) return log('NO CAMERAS LISTED', 'bad');
  const i = camChoice ? cams.findIndex((c) => c.id === camChoice.id) : -1;
  camChoice = i + 1 < cams.length ? cams[i + 1] : null; // last one wraps back to REAR
  localStorage.setItem('mu-camera', JSON.stringify(camChoice));
  showCam();
  log(`CAMERA ${camChoice ? `${cams.indexOf(camChoice) + 1} OF ${cams.length} // ${camShort(camChoice.label)}` : '// REAR (AUTO)'}`);
});
// SELF-TEST: what this device can do, listed in the boot log.
let testing = null; // the running self-test; ENGAGE waits for it so the detector isn't run twice at once
$('#selftest').addEventListener('click', () => {
  if (testing) return;
  testing = runSelfTest().finally(() => (testing = null));
});
async function runSelfTest() {
  const asked = sensors.requestOrientation(); // in the tap, for the gyro check
  log('SELF-TEST // RUNNING...');
  await detectorReady;
  const res = await selfTest({ detector, listener, sensors, asked });
  for (const [label, value, cls] of res) log(`${label} // ${value}`, cls);
  const bad = res.filter((r) => r[2] === 'bad').length;
  log(`SELF-TEST DONE // ${bad ? `${bad} PROBLEM${bad > 1 ? 'S' : ''}` : 'READY'}`, bad ? 'bad' : 'ok');
  $('#boot-log').lastElementChild.scrollIntoView({ block: 'nearest' });
}
$('#clip').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (f) engage(() => startClip(video, f));
});

let engaged = false;
let wakeLock = null;

let started = false; // things to start once, even if the camera fails and ENGAGE is tapped again

// Camera off and back on (the frame's kill switch, a loose cable). With no
// screen (?rig=ear) the only way to know is to hear it, so it's spoken when
// callouts are on, and the camera is retried every few seconds instead of
// waiting for a tap. Same on every rig with ?autostart, and after a loss.
const CAM_RETRY_MS = 3000;
let camDown = false; // the camera went away while live: detection pauses
let camFaulted = false; // autostart couldn't open it yet

// The puck's power bank sagging: a Pi 5 resets soon after, and with no screen
// nothing else would warn you. The native helper reads the Pi's under-voltage
// flag (tools/native_detect.py, GET /detect); checked now and every 15 s,
// spoken on the change and again at most every 5 minutes while it lasts.
const POWER_POLL_MS = 15000;
let powerLow = false;
function watchPower() {
  const check = async () => {
    const info = await fetch('detect', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const low = !!info?.power?.undervolt;
    if (low && !powerLow) {
      log('POWER LOW // UNDER-VOLTAGE: CHECK THE BATTERY AND CABLE', 'bad');
      toast('POWER LOW');
    } else if (!low && powerLow) log('POWER OK', 'ok');
    powerLow = low;
    if (low && voice.on) voice.say('Power low', { key: 'power', gap: 300000, force: true });
  };
  check();
  setInterval(check, POWER_POLL_MS);
}

// Says text once the current speech has finished (gives up after 15 s), so a
// status line doesn't cut off "Mobile unit online". Only with callouts on.
async function sayWhenQuiet(text) {
  for (let i = 0; i < 30 && voice.on; i++) {
    if (voice.say(text, { key: text, gap: 0 })) return;
    await sleep(500);
  }
}

function sayCam(on) {
  // force: cut in over a callout, but only when callouts are on (not muted).
  if (voice.on) voice.say(on ? 'Camera on' : 'Camera off', { force: true });
}

function watchCamera(open) {
  reopenCamera = open;
  const track = video.srcObject?.getVideoTracks?.()[0];
  if (!track) return; // a test clip
  track.addEventListener('ended', () => {
    if (camDown) return; // already being reopened (a stall)
    log('CAMERA LOST // RETRYING', 'bad');
    toast('CAMERA OFF');
    sayCam(false);
    recoverCamera(open, CAM_RETRY_MS);
  }, { once: true });
}

// Detection pauses (nothing seen, no stale boxes) and the camera is opened
// again every few seconds until it answers.
async function recoverCamera(open, wait) {
  camDown = true;
  tracker.tracks = [];
  for (;;) {
    await sleep(wait);
    wait = CAM_RETRY_MS;
    try {
      source = await open();
      break;
    } catch {
      // still off
    }
  }
  camDown = false;
  lastFrameAt = performance.now();
  log(`CAMERA BACK // ${source.label}`, 'ok');
  toast('CAMERA ON');
  sayCam(true);
  watchCamera(open);
}

// A camera can stop sending frames without its track ending (a USB hiccup,
// a driver stuck). Detection would then keep finding the same car in the
// last frame, and with no screen nothing would show it. Frames are counted
// as the video presents them; after 3 s without one the camera is let go
// and opened again, and that's spoken.
const STALL_MS = 3000;
let lastFrameAt = 0;
let reopenCamera = null;
function countFrames() {
  if (!video.requestVideoFrameCallback) return; // older Safari: not watched
  const tick = () => {
    lastFrameAt = performance.now();
    video.requestVideoFrameCallback(tick);
  };
  video.requestVideoFrameCallback(tick);
}
function stallCheck(now) {
  if (camDown || document.hidden || !lastFrameAt || !reopenCamera) return;
  if (now - lastFrameAt < STALL_MS) return;
  const stream = video.srcObject;
  if (!stream?.getVideoTracks?.().length) return; // a test clip
  log('CAMERA STALLED // REOPENING', 'bad');
  toast('CAMERA STALLED');
  if (voice.on) voice.say('Camera stalled', { force: true });
  camDown = true;
  for (const t of stream.getTracks()) t.stop(); // let the device go before asking for it again
  recoverCamera(reopenCamera, 0);
}

let opening = false; // an open is in flight (a tap during an autostart retry waits its turn)

async function engage(open) {
  if (engaged || opening) return;
  sensors.requestOrientation(); // first, while we still hold the tap gesture
  if (CONFIG.display.imu === 'serial') startImu();
  if (!started) {
    started = true;
    cue?.prime(); // while we hold the tap
    earCue?.prime();
    voice.prime();
    voice.say('Mobile unit online', { force: !!voice.on }); // iOS only speaks after a first call from a tap
    // The ear check first, so its words don't land in a voice training.
    const checked = earCue ? earCheck() : null;
    if (CONFIG.voice.listen) checked ? checked.then(startListening) : startListening();
    sensors.startGeo();
  }
  if (!camFaulted) log('OPENING CAMERA...');
  opening = true;
  try {
    source = await open();
  } catch (e) {
    opening = false;
    if (camFaulted) return setTimeout(() => engage(open), CAM_RETRY_MS);
    log(`CAMERA FAULT // ${String(e.message || e.name).toUpperCase()}${CONFIG.autostart ? ' // RETRYING' : ''}`, 'bad');
    if (CONFIG.autostart) {
      camFaulted = true;
      sayCam(false);
      setTimeout(() => engage(open), CAM_RETRY_MS);
    }
    return;
  }
  opening = false;
  if (camFaulted) sayCam(true);
  camFaulted = false;
  engaged = true;
  watchCamera(open);
  countFrames();
  if (source.fellBack) log('CHOSEN CAMERA NOT FOUND // USING REAR', 'bad');
  log(`FEED LIVE // ${source.name ? `${camShort(source.name)} // ` : ''}${source.label}`, 'ok');
  keepAwake();
  await detectorReady;
  // ?native asked for, helper not running: the in-browser detector is several
  // times slower. The screen says so; with no screen, so do the speakers.
  if (nativeMissing) sayWhenQuiet('Detector in slow mode');
  if (detector?.backend === 'NATIVE') watchPower();
  await testing; // a self-test still timing the detector

  document.body.classList.add('live');
  if (CONFIG.display.nodraw) {
    document.body.classList.add('nodraw');
    log('NO DISPLAY // AUDIO ONLY', 'ok');
  }
  measureSafe();
  addEventListener('resize', measureSafe);
  requestAnimationFrame(render);
  detectLoop();
  setInterval(slowTick, 250);
}

// Frame IMU over USB serial (?imu=serial): head turns drive the reprojection
// instead of the phone's gyro. Without it, the phone's gyro carries on.
let imu = null;
const imuFallback = CONFIG.rig ? 'NO HEAD TRACKING' : 'PHONE GYRO'; // a Pi has no gyro of its own
async function startImu(port = null) {
  if (imu) return; // already on, or already opening
  const dev = new SerialImu(sensors.turn, imuAxes(CONFIG.display.imuAxes));
  imu = dev;
  try {
    await dev.open(port);
  } catch (e) {
    imu = null;
    log(`HEAD IMU // ${String(e.message || e.name).toUpperCase()} // ${imuFallback}`, 'bad');
    return;
  }
  sensors.external = true;
  log('HEAD IMU // ONLINE', 'ok');
  if (port) toast('HEAD IMU BACK');
  const off = setInterval(() => {
    if (dev.on) return;
    clearInterval(off);
    if (imu === dev) imu = null;
    sensors.external = false;
    toast(`HEAD IMU LOST // ${imuFallback}`);
    // Plugged back in (a loose cable on the frame): pick it up again. No tap
    // needed for a port the browser has already granted.
    navigator.serial?.addEventListener?.(
      'connect',
      (e) => startImu(e.target && e.target !== navigator.serial ? e.target : dev.port),
      { once: true },
    );
  }, 1000);
}

// Double-tap the feed to cycle the scene mode when the heuristics guess wrong.
const MODES = ['AUTO', 'CABIN', 'STREET'];
let lastTap = 0;
$('#stage').addEventListener('pointerup', (e) => {
  if (!engaged || e.target.closest('#bottom, #topbar, #actions')) return;
  if (hud.calibrating || touch.calibEnded > e.timeStamp - 400) return;
  if (e.timeStamp - lastTap < 350) {
    state.mode = MODES[(MODES.indexOf(state.mode) + 1) % MODES.length];
    lastTap = 0;
    if (state.scene) updateSceneCues(state.scene);
  } else {
    lastTap = e.timeStamp;
  }
});

function keepAwake() {
  navigator.wakeLock?.request('screen').then((l) => (wakeLock = l)).catch(() => {});
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && engaged && (!wakeLock || wakeLock.released)) keepAwake();
});

function measureSafe() {
  const top = $('#topbar').getBoundingClientRect().bottom;
  const glasses = document.body.classList.contains('glasses');
  const bottom = glasses ? 0 : innerHeight - $('#bottom').getBoundingClientRect().top;
  hud.setSafe(top, bottom);
}

// Glasses mode: for looking at the screen through a beam splitter or birdbath.
// The video keeps running for the detector but is not shown.
function setGlasses(on) {
  document.body.classList.toggle('glasses', on);
  document.body.classList.toggle('hudrect', on && !!CONFIG.display.hudrect);
  document.body.classList.toggle('patchgrid', on && CONFIG.display.patchGrid);
  hud.rect = CONFIG.display.hudrect;
  hud.patchGrid = CONFIG.display.patchGrid;
  hud.panel = CONFIG.display.panel;
  hud.setGlasses(on, CONFIG.display.glassesScale);
  // The top bar's text grows with ?hudscale too (css: --glass-text).
  document.body.style.setProperty('--glass-text', String(CONFIG.display.glassesScale / 1.35));
  measureSafe();
}
if (CONFIG.display.flip) document.body.classList.add(`flip-${CONFIG.display.flip}`);
if (CONFIG.display.camflip) document.body.classList.add(`camflip-${CONFIG.display.camflip}`);

const THEME_NAMES = { holo: 'HOLO', unit: 'MOBILE UNIT', visor: 'VISOR' };
function setTheme(name, remember) {
  document.body.classList.toggle('holo', name === 'holo');
  document.body.classList.toggle('visor', name === 'visor');
  hud.setStyle(name);
  $('#style').textContent = `STYLE // ${THEME_NAMES[name]}`;
  if (remember) localStorage.setItem('mu-theme', name);
}
// The STYLE button goes holo -> mobile unit -> visor -> holo.
const toggleTheme = () => setTheme({ holo: 'unit', unit: 'visor', visor: 'holo' }[hud.style], true);
setTheme(CONFIG.display.theme, false);
$('#style').addEventListener('click', toggleTheme);
setGlasses(CONFIG.display.glasses);
hud.calib = { ...CONFIG.display.calib };

// Calibration (glasses mode): C starts/ends it, arrows move, +/- resize, 0 resets.
function calibKey(e) {
  const c = hud.calib;
  const step = e.shiftKey ? 0.05 : 0.01;
  const k = e.key;
  if (k === 'c' || k === 'C' || k === 'Escape') endCalib();
  else if (k === 'ArrowLeft') c.dx -= step;
  else if (k === 'ArrowRight') c.dx += step;
  else if (k === 'ArrowUp') c.dy -= step;
  else if (k === 'ArrowDown') c.dy += step;
  else if (k === '+' || k === '=') c.zoom = Math.min(3, c.zoom + step * 2);
  else if (k === '-' || k === '_') c.zoom = Math.max(0.3, c.zoom - step * 2);
  else if (k === '0') Object.assign(c, { zoom: 1, dx: 0, dy: 0 });
  else return false;
  e.preventDefault();
  return true;
}

function startCalib(touch = false) {
  if (!hud.glass) return;
  hud.calibrating = true;
  hud.calibTouch = touch;
  document.body.classList.add('calibrating');
}

function endCalib() {
  const c = hud.calib;
  hud.calibrating = false;
  document.body.classList.remove('calibrating');
  const f = CONFIG.display.frame;
  localStorage.setItem(f ? `mu-calib:${f}` : 'mu-calib', [c.zoom, c.dx, c.dy].map((v) => v.toFixed(3)).join(','));
  toast(f ? `CALIBRATION SAVED // ${f.toUpperCase()}` : 'CALIBRATION SAVED');
}

// Touch calibration, for a phone with no keyboard (display glasses mirror its
// screen): in glasses mode, press and hold the screen to start; drag to move
// the grid, pinch to resize, double-tap to save.
const touch = { pts: new Map(), hold: 0, lastTap: 0, moved: false, calibEnded: -1e9 };
const onStage = (e) => !e.target.closest('#bottom, #topbar, #actions, #boot');
$('#stage').addEventListener('pointerdown', (e) => {
  if (!engaged || !hud.glass || !onStage(e)) return;
  touch.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  touch.moved = false;
  if (!hud.calibrating && touch.pts.size === 1) {
    clearTimeout(touch.hold);
    touch.hold = setTimeout(() => {
      if (touch.moved || touch.pts.size !== 1) return;
      startCalib(true);
      touch.moved = true; // lifting this finger isn't a tap
      touch.lastTap = 0;
      toast('CALIBRATE // DRAG, PINCH, DOUBLE-TAP TO SAVE', 2500);
    }, 700);
  }
});
$('#stage').addEventListener('pointermove', (e) => {
  const p = touch.pts.get(e.pointerId);
  if (!p) return;
  const dxPx = e.clientX - p.x;
  const dyPx = e.clientY - p.y;
  if (Math.hypot(dxPx, dyPx) > 8) touch.moved = true;
  if (hud.calibrating) {
    const c = hud.calib;
    if (touch.pts.size === 1) {
      // The picture follows the finger on the phone's own screen, mirrored or not.
      const sx = CONFIG.display.flip.includes('x') ? -1 : 1;
      const sy = CONFIG.display.flip.includes('y') ? -1 : 1;
      // dx, dy are fractions of the area the HUD draws in (the lens patch
      // with ?hudrect), so divide by that, not by the whole screen.
      c.dx += (sx * dxPx) / hud.R.w;
      c.dy += (sy * dyPx) / hud.R.h;
    } else if (touch.pts.size === 2) {
      const [a, b] = [...touch.pts.entries()].map(([id, q]) => (id === e.pointerId ? { x: e.clientX, y: e.clientY } : q));
      const [a0, b0] = [...touch.pts.values()];
      const d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y);
      const d1 = Math.hypot(a.x - b.x, a.y - b.y);
      if (d0 > 20) c.zoom = clampN(c.zoom * (d1 / d0), 0.3, 3);
    }
  }
  touch.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
});
const liftTouch = (e) => {
  if (!touch.pts.delete(e.pointerId)) return;
  clearTimeout(touch.hold);
  if (!hud.calibrating || touch.moved || touch.pts.size || e.type !== 'pointerup') return;
  if (e.timeStamp - touch.lastTap < 350) {
    touch.lastTap = 0;
    touch.calibEnded = e.timeStamp;
    endCalib();
  } else touch.lastTap = e.timeStamp;
};
for (const ev of ['pointerup', 'pointercancel']) $('#stage').addEventListener(ev, liftTouch);
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));

// ---------------------------------------------------------------- detection

const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Shutter closed or lens covered: said once ("Camera covered", when callouts
// are on) after it has looked black for a second, and "Camera clear" after a
// second of picture again. While covered, detection pauses and the boxes clear.
let coverChange = null; // when the frame first disagreed with state.covered
function coverCheck(now) {
  const dark = isCovered(frame.data);
  if (dark === state.covered) coverChange = null;
  else if (coverChange == null) coverChange = now;
  else if (now - coverChange > 1000) {
    state.covered = dark;
    coverChange = null;
    if (dark) tracker.tracks = [];
    log(dark ? 'CAMERA COVERED // DETECTION PAUSED' : 'CAMERA CLEAR', dark ? 'bad' : 'ok');
    toast(dark ? 'CAMERA COVERED' : 'CAMERA CLEAR');
    if (voice.on) voice.say(dark ? 'Camera covered' : 'Camera clear', { force: true });
  }
  return state.covered;
}

async function detectLoop() {
  let last = performance.now();
  let lastScene = 0;
  let lastPass = -Infinity;
  const fixedGap = CONFIG.detector.maxFps ? 1000 / CONFIG.detector.maxFps : 0;
  for (;;) {
    await nextFrame();
    if (camDown || document.hidden || video.readyState < 2) continue;
    const minGap = governor ? 1000 / governor.cap : fixedGap;
    // A flag is never held back by the cap.
    if (!flagRequested && performance.now() - lastPass < minGap - 4) continue;
    lastPass = performance.now();
    if (!frame.capture(video)) continue;
    const now = performance.now();
    if (coverCheck(now)) continue; // shutter closed: nothing to detect
    const turn = { ...sensors.turn }; // where the view pointed when this frame was taken
    // A flag grabs the full-resolution frame here, at the same instant as the
    // detector's copy, so the saved boxes line up with the saved picture.
    const grab = flagRequested ? grabFrame() : null;
    flagRequested = false;

    if (detector) {
      let dets = [];
      try {
        const t0 = performance.now();
        dets = await detector.detect(frame.canvas, CONFIG.detector.maxBoxes, CONFIG.detector.minScore);
        governor?.noteInference(performance.now() - t0, performance.now());
      } catch (e) {
        console.warn(e);
      }
      const aspect = frame.h / frame.w;
      for (const d of dets) {
        if (d.kind === 'ped' && isOperator(d.box, aspect, CONFIG.operator)) {
          Object.assign(d, { kind: 'op', short: 'OPERATOR', cls: 'HAND // ARM' });
        }
        if (d.kind === 'veh') d.colour = boxColour(frame, d.box);
      }
      if (grab) saveFlag(grab, dets);
      // Plates are masked, never tracked or read.
      plates.update(dets.filter((d) => d.kind === 'plate'), now);
      for (const p of plates.list) if (p.seen === now) settle(p, turn);
      dets = dets.filter((d) => d.kind !== 'plate');
      const t = performance.now();
      const gap = Math.max(1, t - last);
      last = t;
      detInterval = detInterval ? detInterval * 0.9 + gap * 0.1 : gap;
      tracker.update(dets, now, detInterval);
      if (CONFIG.voice.approach) approachCheck();
      for (const tr of tracker.tracks) if (tr.seen === now) settle(tr, turn);
      for (const tr of tracker.tracks) if (tr.kind === 'veh' && plates.within(tr.box)) tr.plateSeen = now;
    } else {
      if (grab) saveFlag(grab, []);
      await sleep(150); // scene cues only, no need to spin
    }

    if (now - lastScene > 600) {
      lastScene = now;
      state.scene = analyzeScene(frame, hud.visibleRegion());
      updateSceneCues(state.scene);
    }
  }
}

// ?detfps=auto: the detection rate follows heat and battery (js/governor.js).
const governor = CONFIG.detector.autoRate ? new RateGovernor() : null;
if (governor) {
  navigator
    .getBattery?.()
    .then((b) => {
      const on = () => governor.setBattery(b.level, b.charging);
      on();
      b.addEventListener('levelchange', on);
      b.addEventListener('chargingchange', on);
    })
    .catch(() => {});
  // Say so when the cap changes.
  let shown = governor.cap;
  setInterval(() => {
    if (!engaged || governor.cap === shown) return;
    shown = governor.cap;
    toast(governor.reason ? `ECO // ${governor.reason} // DET ${shown}/S` : `DET RATE BACK TO ${shown}/S`, 2500);
  }, 1000);
}

// The governor's best pass time is kept per detector setup (a different
// model size, backend or thread count is a different best).
function keepGovernorBest(d) {
  const key = `mu-govbest:${d.name}:${d.backend}:${d.threads || 0}:${CONFIG.detector.yolo?.size || ''}`;
  const old = Number(localStorage.getItem(key)) || 0;
  governor.remember(old);
  let saved = false;
  const save = () => {
    const v = governor.toKeep(old);
    if (v != null) localStorage.setItem(key, String(Math.round(v * 10) / 10));
    saved = true;
  };
  setInterval(() => saved || governor.samples < 600 || save(), 5000); // after ~a minute of passes
  addEventListener('pagehide', save);
}

// ---------------------------------------------------------------- reprojection

// The camera's field of view across the video's width and height, in degrees.
function videoFov() {
  const vw = video.videoWidth || 9;
  const vh = video.videoHeight || 16;
  const t = Math.tan((CONFIG.cameraFovLong * RAD) / 2);
  const deg = (r) => (2 * Math.atan(t * r)) / RAD;
  return vw >= vh ? [CONFIG.cameraFovLong, deg(vh / vw)] : [deg(vw / vh), CONFIG.cameraFovLong];
}

// How far (in video units) to move something detected when the view pointed
// at `at`, to where it is now. Drawing adds this to every box and plate mask.
function reproject(at) {
  if (!at || !CONFIG.display.gyro) return [0, 0];
  const [fx, fy] = videoFov();
  return [(sensors.turn.x - at.x) / fx, (sensors.turn.y - at.y) / fy];
}

// A fresh detection was taken at `turn`: re-base the drawn position so the
// box doesn't jump, then let it glide to the new detection as usual.
function settle(o, turn) {
  if (o.rot) {
    const [fx, fy] = videoFov();
    o.disp[0] += (turn.x - o.rot.x) / fx;
    o.disp[1] += (turn.y - o.rot.y) / fy;
  }
  o.rot = turn;
}

// ---------------------------------------------------------------- flag & export

let flags = null;
let flagRequested = false;
let exportZip = null; // { blob, name, count } once packed, waiting for a tap to save

new FlagStore()
  .init()
  .then((s) => {
    flags = s;
    updateExportButton();
  })
  .catch((e) => console.warn('flag storage unavailable', e));

$('#flag').addEventListener('click', requestFlag);
$('#export').addEventListener('click', onExportTap);
// VOICE: tap to listen or stop; hold to train again.
let voiceHold = 0;
$('#voice').addEventListener('pointerdown', () => {
  voiceHold = setTimeout(() => {
    voiceHold = -1;
    trainVoice();
  }, 800);
});
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('#voice').addEventListener(ev, () => voiceHold > 0 && clearTimeout(voiceHold));
$('#voice').addEventListener('click', () => {
  if (voiceHold === -1) return void (voiceHold = 0);
  if (listener.cancelTraining) return listener.cancelTraining();
  toggleListening();
});
$('#voice').addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('keydown', (e) => {
  if (!engaged || e.target.closest?.('input, textarea')) return;
  if (hud.calibrating) return void calibKey(e);
  if ((e.key === 'c' || e.key === 'C') && hud.glass) return startCalib(false);
  // F, or the forward/back buttons of a Bluetooth presentation clicker
  // (they send PageDown / PageUp), flag the frame.
  if (e.key === 'f' || e.key === 'F' || e.key === 'PageDown' || e.key === 'PageUp') requestFlag();
  if (e.key === 't' || e.key === 'T') toggleTheme();
  if (e.key === 'g' || e.key === 'G') setGlasses(!document.body.classList.contains('glasses'));
  if (e.key === 'v' || e.key === 'V') setVoice(!voice.on);
  if (e.key === 'l' || e.key === 'L') toggleListening();
  if (e.key === 'k') trainVoice();
  if (e.key === 'K') {
    listener.forget();
    toast('VOICE TRAINING DELETED');
  }
  if (e.key === 'Escape') listener.cancelTraining?.();
  if (e.key === ' ' && source?.kind === 'clip') {
    e.preventDefault();
    video.paused ? video.play() : video.pause();
    toast(video.paused ? 'CLIP PAUSED // F TO FLAG' : 'CLIP PLAYING');
  }
});

function requestFlag() {
  if (!engaged) return;
  if (!flags) return toast('FLAG STORAGE UNAVAILABLE');
  flagRequested = true;
  toast('FLAGGING...'); // replaced by the saved message after the next detection pass
  const btn = $('#flag');
  btn.classList.add('hit');
  $('#stage').classList.add('flash');
  setTimeout(() => {
    btn.classList.remove('hit');
    $('#stage').classList.remove('flash');
  }, 180);
}

function grabFrame() {
  const c = document.createElement('canvas');
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  drawVideo(c.getContext('2d'), video, CONFIG.display.camflip, 0, 0, c.width, c.height, 0, 0, c.width, c.height);
  return {
    canvas: c,
    time: new Date().toISOString(),
    clipTime: source?.kind === 'clip' ? Math.round(video.currentTime * 100) / 100 : null,
  };
}

const HUD_NAMES = { op: 'OPERATOR', ped: 'PEDESTRIAN', plate: 'PLATE // MASKED' };

async function saveFlag(grab, dets) {
  const { canvas: c } = grab;
  // Plates are masked in the saved picture too; their boxes stay in the labels.
  maskPlates(c.getContext('2d'), [...dets.filter((d) => d.kind === 'plate').map((d) => d.box), ...plates.list.map((p) => p.box)]);
  const jpeg = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  try {
    await flags.add({
      jpeg,
      width: c.width,
      height: c.height,
      time: grab.time,
      source: source.kind,
      clip: source.kind === 'clip' ? source.name : null,
      clipTime: grab.clipTime,
      scene: { mode: state.mode, interior: state.interior },
      dets: dets.map((d) => ({
        model: d.label,
        hud: HUD_NAMES[d.kind] || d.short,
        score: Math.round(d.score * 1000) / 1000,
        bbox: [d.box[0] * c.width, d.box[1] * c.height, d.box[2] * c.width, d.box[3] * c.height].map(
          (v) => Math.round(v * 10) / 10,
        ),
      })),
    });
    exportZip = null; // a new flag makes any packed ZIP stale
    toast(`FLAGGED // ${String(flags.count).padStart(4, '0')} SAVED ON DEVICE`);
  } catch (e) {
    console.warn(e);
    toast('FLAG FAILED // STORAGE FULL?');
  }
  updateExportButton();
}

function updateExportButton() {
  const btn = $('#export');
  const n = flags?.count ?? 0;
  btn.disabled = n === 0;
  btn.classList.toggle('ready', !!exportZip);
  btn.textContent = exportZip ? 'SAVE ZIP ↓' : `EXPORT ${String(n).padStart(2, '0')}`;
}

// Two taps: the first packs the ZIP, the second saves it. iOS only opens the
// share sheet straight from a tap, and packing can take longer than it allows.
async function onExportTap() {
  if (!flags?.count) return;
  if (!exportZip) {
    const btn = $('#export');
    btn.disabled = true;
    btn.textContent = 'PACKING...';
    try {
      const records = await flags.all();
      const blob = await buildExport(records);
      const d = new Date();
      const stamp = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
      exportZip = { blob, name: `mobile-unit-flags-${stamp}.zip`, count: records.length };
      toast(`${records.length} FLAGS PACKED // TAP SAVE ZIP`);
    } catch (e) {
      console.warn(e);
      toast('EXPORT FAILED');
    }
    updateExportButton();
    return;
  }

  const { blob, name, count } = exportZip;
  const file = new File([blob], name, { type: 'application/zip' });
  let saved = false;
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] }); // AirDrop, Files, Mail...
      saved = true;
    } catch (e) {
      if (e.name === 'AbortError') return; // closed the share sheet: keep everything
      console.warn(e);
    }
  }
  if (!saved) {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    saved = true;
  }
  // Give the save a moment to start before asking about deleting.
  setTimeout(async () => {
    if (confirm(`Delete the ${count} flagged frames from this device? They're in ${name}.`)) {
      await flags.clear();
      exportZip = null;
      toast('FLAGS CLEARED');
    }
    updateExportButton();
  }, 800);
}

const pad2 = (n) => String(n).padStart(2, '0');

let toastTimer = 0;
function toast(msg, ms = 1600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ?approach: a vehicle due to reach the camera within APPROACH_S seconds, by
// how fast its box grows (tracker.js timeToContact), is called out at once,
// cutting in over other speech: "car approaching, left". Once per approach:
// it can be said again only after it has eased off past CLEAR_S. A box cut
// off by the bottom edge stops growing honestly, so it isn't judged.
const APPROACH_S = 3;
const CLEAR_S = 6;
function approachCheck() {
  for (const t of tracker.tracks) {
    if (t.kind !== 'veh' || t.id == null || t.ttc == null) continue;
    if (t.approaching) {
      if (t.ttc > CLEAR_S) t.approaching = false;
      continue;
    }
    if (t.ttc >= APPROACH_S || t.box[1] + t.box[3] > 0.98) continue;
    t.approaching = true;
    const c = callout(t);
    const text = c.text.replace(', ', ' approaching, ');
    log(`APPROACHING // ${text.toUpperCase()} // ${t.ttc.toFixed(1)} S`, 'bad');
    toast(text.toUpperCase());
    if (voice.on && voice.say(text, { key: `approach:${t.id}`, gap: 4000, force: true, pan: c.pan })) cue?.play(c.pan, c.kind);
  }
}

function onConfirm(t) {
  if (t.kind === 'veh') panels.addRead(t, thumbnail(t.box));
  const c = callout(t);
  if (c && voice.say(c.text, { key: c.key, gap: 6000, pan: c.pan })) cue?.play(c.pan, c.kind);
}

// ---------------------------------------------------------------- voice

function setVoice(on) {
  voice.on = on;
  localStorage.setItem('mu-voice', on ? '1' : '0');
  if (!on) return toast('VOICE OFF');
  if (voice.say('Voice on', { force: true })) toast(`VOICE ON // ${voice.name.toUpperCase()}`);
  else {
    voice.on = false;
    toast('NO ON-DEVICE VOICE // STAYING SILENT');
  }
}

// Starts listening; without on-device recognition and before any training,
// this starts the training instead.
// Left, then right: "Left ear" and two beeps panned hard left, the same on the
// right. A beep in the wrong ear means the speaker wires are swapped (the
// low-profile frame's build, BUILD_2L test L3); silence on one side, a loose
// wire or a dead speaker. Remembered, so the ear rig asks only once.
async function earCheck() {
  for (const [side, pan] of [['Left', -1], ['Right', 1]]) {
    await voice.speakAndWait(`${side} ear`);
    for (let i = 0; i < 2; i++) {
      earCue.play(pan);
      await sleep(250);
    }
    await sleep(400);
  }
  localStorage.setItem(EARCHECK_KEY, '1');
  log('EAR CHECK // LEFT THEN RIGHT', 'ok');
}

async function startListening() {
  const r = await listener.start();
  if (r === 'untrained') return trainVoice({ missingOnly: listener.missing.length > 0 });
  if (r === 'downloading') toast('ON-DEVICE SPEECH STILL DOWNLOADING // TRY AGAIN SOON');
}

const toggleListening = () => (listener.on ? listener.stop() : startListening());

// Say each command three times. Before mounting the glasses: the prompts are
// on the phone screen.
// missingOnly: a training from before a command was added; ask only for the new
// one(s) and keep the rest.
async function trainVoice({ missingOnly = false } = {}) {
  if (listener.busy) return;
  if (missingOnly) toast(`NEW COMMAND // ${listener.missing.join(', ').toUpperCase()}`, 2500);
  try {
    // No screen (?nodraw): the prompts are spoken too, and each recording
    // waits until the prompt has finished.
    const prompt = (cmd, n, of) => {
      toast(`SAY "${cmd.toUpperCase()}" // ${n} OF ${of}`, 60000);
      if (CONFIG.display.nodraw) return voice.speakAndWait(`Say ${cmd}, ${n} of ${of}`);
    };
    const { ok, of } = await listener.train(prompt, { missingOnly });
    if (CONFIG.display.nodraw) voice.speakAndWait(ok === of ? 'Voice trained' : `Voice trained, ${ok} of ${of} checks passed`);
    onListenState('off', true);
    toast(ok === of ? 'VOICE TRAINED // LISTENING' : `VOICE TRAINED // ${ok}/${of} CHECKS OK // K TO RETRAIN`, 3000);
    await listener.start();
  } catch (e) {
    onListenState('off', true);
    toast(e.message === 'cancelled' ? 'TRAINING CANCELLED' : `MIC OFF // ${String(e.name || e.message).toUpperCase()}`);
  }
}

function onListenState(s, detail) {
  hud.listening = s === 'listening' || s === 'training';
  const btn = $('#voice');
  btn.classList.toggle('on', hud.listening);
  btn.textContent = s === 'training' ? 'TRAINING' : hud.listening ? 'VOICE // ON' : 'VOICE';
  if (s === 'listening') toast(detail === 'spotter' ? 'LISTENING // TRAINED COMMANDS' : 'LISTENING // ON-DEVICE');
  else if (s === 'installing') toast('DOWNLOADING ON-DEVICE SPEECH...');
  else if (s === 'error') toast(`MIC OFF // ${String(detail).toUpperCase()}`);
  else if (s === 'off' && !detail) toast('NOT LISTENING');
}

function onVoiceCommand(cmd) {
  toast(`HEARD // ${cmd.toUpperCase()}`);
  if (cmd === 'flag') requestFlag();
  else if (cmd === 'status') voice.say(statusLine(), { force: true });
  else if (cmd === 'mute') setVoice(false);
  else if (cmd === 'unmute') setVoice(true);
  else if (cmd === 'glasses') setGlasses(!document.body.classList.contains('glasses'));
  else if (cmd === 'theme') toggleTheme();
  else if (cmd === 'calibrate' && hud.glass) startCalib(false);
  else if (cmd === 'stop') listener.stop();
  else if (cmd === 'time') voice.say(timeLine(), { force: true });
  else if (cmd === 'recent') voice.say(recentLine(panels.reads), { force: true });
  else if (cmd === 'heading') voice.say(headingLine(sensors.heading, sensors.speed, CONFIG.units === 'metric'), { force: true });
  else if (cmd === 'battery') {
    const say = (b) => voice.say(batteryLine(b), { force: true });
    (navigator.getBattery ? navigator.getBattery() : Promise.resolve(null)).then(say, () => say(null));
  }
}

// "2 vehicles, 1 pedestrian, 1 plate masked" for what is in view right now.
// With no picture there is nothing to count, and "nothing in view" would
// sound like a clear street: say why instead.
function statusLine() {
  if (camDown || camFaulted || !engaged) return 'Camera off: not watching';
  if (state.covered) return 'Camera covered: not watching';
  const now = performance.now();
  const live = tracker.tracks.filter((t) => t.id != null && now - t.seen < 1500);
  return report(live, plates.list.length, videoFov()[0]);
}

// Crop the tracked box out of the full-resolution frame. Kept in memory only.
const thumbCanvas = Object.assign(document.createElement('canvas'), { width: 128, height: 80 });
function thumbnail(box) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const ar = thumbCanvas.width / thumbCanvas.height;
  let w = box[2] * vw * 1.1;
  let h = box[3] * vh * 1.1;
  const cx = (box[0] + box[2] / 2) * vw;
  const cy = (box[1] + box[3] / 2) * vh;
  if (w / h > ar) h = w / ar;
  else w = h * ar;
  if (w > vw) { w = vw; h = w / ar; }
  if (h > vh) { h = vh; w = h * ar; }
  const x = clamp(cx - w / 2, 0, vw - w);
  const y = clamp(cy - h / 2, 0, vh - h);
  const tc = thumbCanvas.getContext('2d');
  drawVideo(tc, video, CONFIG.display.camflip, x, y, w, h, 0, 0, thumbCanvas.width, thumbCanvas.height);
  maskPlates(tc, plates.list.map((p) => p.box), { x: x / vw, y: y / vh, w: w / vw, h: h / vh });
  return thumbCanvas.toDataURL('image/jpeg', 0.72);
}

// ---------------------------------------------------------------- scene cues

// A cue fades in after it has been seen a few times in a row and out after
// it has been missing for a while, so labels do not flicker.
function setCue(key, present, pos, make) {
  let c = cues.get(key);
  if (!c) {
    c = { key, s: 0, x: pos?.x ?? 0.5, y: pos?.y ?? 0.5, visible: false };
    cues.set(key, c);
  }
  c.s += ((present ? 1 : 0) - c.s) * 0.4;
  if (pos) {
    c.x += (pos.x - c.x) * 0.4;
    c.y += (pos.y - c.y) * 0.4;
  }
  const now = performance.now();
  if (present) {
    Object.assign(c, make());
    c.lastSeen = now;
  }
  if (!c.visible && c.s > 0.55) {
    c.visible = true;
    if (!c.hiddenAt || now - c.hiddenAt > 3000) c.born = now; // re-type only after a real absence
  } else if (c.visible && c.s < 0.25) {
    c.visible = false;
    c.hiddenAt = now;
  }
}

function isWinter() {
  const m = new Date().getMonth(); // 0 = Jan
  const north = (sensors.geo?.lat ?? 1) >= 0;
  const winterN = m >= 10 || m <= 2;
  return north ? winterN : !winterN && m >= 4 && m <= 8;
}

function updateSceneCues(sc) {
  const vehicles = tracker.tracks.some((t) => t.kind === 'veh' && t.id != null);
  state.interiorScore += ((sc.interior && !vehicles ? 1 : 0) - state.interiorScore) * 0.35;
  const auto = state.interiorScore > 0.6;
  const interior = (state.interior = state.mode === 'AUTO' ? auto : state.mode === 'CABIN');
  state.hoodColour = !interior && sc.hood ? sc.hood.colour : null;
  const winter = isWinter();
  const out = !interior;

  setCue('sky', out && !!sc.sky, sc.sky, () => {
    const oc = sc.sky.overcast > 0.6;
    const rows = oc
      ? [['COVER', `OVERCAST ${Math.round(sc.sky.overcast * 100)}%`], ['LIGHT', 'DIFFUSE // NO SHADOWS']]
      : [['COVER', `${Math.round(sc.sky.overcast * 100)}%`], ['LIGHT', 'DIRECT']];
    if (sun && sun.elevation > -0.833) rows.push(['SUN', `${sun.elevation.toFixed(1)}° ${compass(sun.azimuth)}`]);
    return { theme: 'sky', title: oc ? 'SKY // CLOUD DECK' : 'SKY // CLEAR', rows };
  });

  setCue('grass', out && !!sc.grass, sc.grass, () => ({
    theme: 'green',
    title: 'NATURE // TURFGRASS',
    rows: winter ? [['TYPE', 'COOL-SEASON'], ['STATE', 'STILL GREEN']] : [['TYPE', 'LAWN'], ['STATE', 'ACTIVE GROWTH']],
  }));

  setCue('foliage', out && !!sc.foliage, sc.foliage, () =>
    winter
      ? { theme: 'green', title: 'NATURE // CONIFER', rows: [['STATE', 'EVERGREEN']] }
      : { theme: 'green', title: 'NATURE // CANOPY', rows: [['STATE', 'LEAF-ON']] },
  );

  setCue('branches', out && winter && !!sc.branches, sc.branches, () => ({
    theme: 'green',
    title: 'NATURE // DECIDUOUS',
    rows: [['CROWN', 'VASE-FORM // LEAF-OFF'], ['SEASON', 'WINTER DORMANCY']],
  }));

  setCue('hood', out && !!sc.hood, sc.hood, () => ({
    theme: 'red',
    title: 'HOST // HOOD',
    marker: 'reticle',
    leader: true,
    rows: [['PAINT', sc.hood.colour], ['MATCH', sc.hood.colour === CONFIG.host.paint ? 'PROFILE' : 'CHECKING']],
  }));
}

// Where the sun is in the picture, from GPS + compass + tilt. Portrait only.
function sunInView() {
  if (!sun || sun.elevation < -1 || sensors.heading == null || sensors.beta == null) return null;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || vw > vh) return null;
  const tl = Math.tan((CONFIG.cameraFovLong * RAD) / 2);
  const tanH = (tl * vw) / vh;
  const rel = ((sun.azimuth - sensors.heading + 540) % 360) - 180;
  const de = sun.elevation - (sensors.beta - 90);
  if (Math.abs(rel) > 75 || Math.abs(de) > 75) return null;
  const x = 0.5 + Math.tan(rel * RAD) / (2 * tanH);
  const y = 0.5 - Math.tan(de * RAD) / (2 * tl);
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}

// ---------------------------------------------------------------- slow tick (4 Hz)

let lastSlow = performance.now();

function slowTick() {
  const now = performance.now();
  const dt = (now - lastSlow) / 1000;
  lastSlow = now;
  stallCheck(now);

  // Sun
  if (sensors.geo) {
    const d = new Date();
    sun = sunPosition(d, sensors.geo.lat, sensors.geo.lon);
    if (Date.now() - sunset.checked > 60000) {
      const ms = msUntilSunset(d, sensors.geo.lat, sensors.geo.lon);
      sunset = { at: ms == null ? null : Date.now() + ms, checked: Date.now() };
    }
  }
  const sp = !state.interior && sunInView();
  setCue('sun', !!sp, sp, () => ({
    theme: 'sky',
    title: 'SKY // SUN',
    marker: 'reticle',
    leader: true,
    rows: [
      ['ELEV', `${sun.elevation.toFixed(1)}°`],
      ['AZ', `${Math.round(sun.azimuth)}° ${compass(sun.azimuth)}`],
      ['STATE', state.scene?.sky?.overcast > 0.6 ? 'BEHIND CLOUD DECK' : 'DIRECT'],
    ],
  }));

  // Host vehicle
  const display = tracker.tracks.some((t) => t.kind === 'host' && t.short === 'DISPLAY' && t.id != null);
  host.update(dt, now, { interior: state.interior, hoodColour: state.hoodColour, display });
  const hostMoving = (sensors.speed ?? 0) > 1.5;

  // Status bar
  const tracks = tracker.tracks;
  const natureCues = ['grass', 'foliage', 'branches'].filter((k) => cues.get(k)?.visible).length;
  panels.status({
    cam: `${device()} // ${source.label} // DET ${detector ? `${Math.round(1000 / (detInterval || 1000))}FPS${governor?.reason ? ' ECO' : ''}${detector.backend === 'WEBGL' ? '' : ` ${detector.backend}`}` : 'OFFLINE'}`,
    nav: navLine(hostMoving),
    env: envLine(),
    sun: sunLine(),
    veh: tracker.counters.veh,
    moving: tracks.filter((t) => t.kind === 'veh' && t.id != null && t.moving).length,
    plates: tracker.counters.veh,
    nature: natureCues + tracks.filter((t) => t.kind === 'bio' && t.id != null).length,
    ident: tracker.identified,
  });
  panels.host(host, hostMoving);
  panels.renderReads();
}

function device() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'IPHONE';
  if (/iPad/.test(ua)) return 'IPAD';
  if (/Android/.test(ua)) return 'ANDROID';
  return 'DESKTOP';
}

function navLine(moving) {
  if (!sensors.geo) return `GPS ${sensors.geoErr || 'ACQUIRING...'}`;
  const metric = CONFIG.units === 'metric';
  const v = sensors.speed ?? 0;
  const spd = metric ? `${Math.round(v * 3.6)} KM/H` : `${Math.round(v * 2.237)} MPH`;
  let s = `GPS LOCK ±${Math.round(sensors.geo.acc)} M // ${spd} // ${moving ? 'MOVING' : 'STATIONARY'}`;
  if (sensors.heading != null) s += ` // HDG ${Math.round(sensors.heading)}° ${compass(sensors.heading)}`;
  return s;
}

function envLine() {
  let scene = state.scene ? (state.interior ? 'CABIN' : 'EXTERIOR') : '---';
  if (state.mode !== 'AUTO') scene += ' (MANUAL)';
  const w = sensors.wx;
  if (w) {
    const rain = w.rain != null ? ` // RAIN ${w.rain}% TODAY` : '';
    return `${w.temp}°${w.unit} // ${w.sky}${rain}`;
  }
  return `WX LINK ${CONFIG.weather ? 'PENDING' : 'OFF'} // SCENE ${scene}`;
}

function sunLine() {
  if (!sun) return 'POSITION UNKNOWN // NO FIX';
  const head = `${sun.elevation.toFixed(1)}° ${compass(sun.azimuth)}`;
  if (sunset.at == null) return `${head} // BELOW HORIZON`;
  const s = Math.max(0, Math.floor((sunset.at - Date.now()) / 1000));
  const hms = `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  return `${head} // DAYLIGHT LEFT ${hms}`;
}

// ---------------------------------------------------------------- render (every frame)

let lastFrame = performance.now();

function render(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  panels.tick();

  const visibleCues = [];
  for (const c of cues.values()) {
    if (!c.visible || !c.title) continue;
    visibleCues.push({ ...c, alpha: clamp((c.s - 0.2) / 0.4, 0, 1) });
  }

  const centre = [];
  if (state.interior) {
    if (host.locked) {
      centre.push({
        theme: 'red',
        title: `HOST // ${CONFIG.host.name}`,
        rows: [['TRIM', CONFIG.host.trim], ['MATCH', 'CONFIRMED']],
        born: host.lockedAt,
      });
    } else if (host.scanning) {
      centre.push({
        theme: 'red',
        title: 'HOST // CABIN SCAN',
        rows: [['TARGET', host.scanning.label], ['STATE', 'ACQUIRING']],
        born: host.scanSince,
      });
    }
  }

  const metric = CONFIG.units === 'metric';
  const gauges = {
    det: detector && detInterval ? 1000 / detInterval : null,
    speed: sensors.speed != null ? sensors.speed * (metric ? 3.6 : 2.237) : null,
    speedUnit: metric ? 'KM/H' : 'MPH',
    heading: sensors.heading,
  };
  if (!CONFIG.display.nodraw) hud.draw({ tracks: tracker.tracks, plates: plates.list, gauges, cues: visibleCues, centre, host, interval: detInterval, reproject, fov: videoFov() }, now, dt);
  requestAnimationFrame(render);
}
