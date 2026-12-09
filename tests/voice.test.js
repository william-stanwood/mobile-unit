// Voice: callouts only through on-device voices, commands only through
// on-device recognition. The browser speech APIs are stubbed so the test can
// see exactly what would be said and whether the microphone would be used.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openApp, hasNativePy, startNative } = require('./helpers');

const CAR = { class: 'car', score: 0.88, box: [0.05, 0.45, 0.35, 0.15] };

// Two voices: a network one (the default) and an on-device one. Records every
// utterance and every recogniser the page creates.
function stubSpeech({ localVoice = true, recognition = 'local' } = {}) {
  window.SPOKEN = [];
  window.RECS = [];
  const voices = [{ name: 'Cloud Voice', lang: 'en-US', localService: false, default: true }];
  if (localVoice) voices.push({ name: 'Device Voice', lang: 'en-US', localService: true, default: false });
  // speechSynthesis is a read-only accessor; shadow it with an own property.
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
    speaking: false,
    getVoices: () => voices,
    cancel() {},
    speak(u) { window.SPOKEN.push({ text: u.text, voice: u.voice && u.voice.name }); },
  } });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  delete window.SpeechRecognition;
  delete window.webkitSpeechRecognition;
  class Rec {
    constructor() { window.RECS.push(this); }
    start() { this.started = true; }
    stop() { this.started = false; }
    say(text) { this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] }); }
  }
  if (recognition === 'local') {
    Rec.prototype.processLocally = false;
    Rec.available = async (o) => (o.processLocally ? 'available' : 'unavailable');
    window.SpeechRecognition = Rec;
  } else if (recognition === 'cloud-only') {
    // Like Chrome on Android: recognition exists, but only on a server.
    window.webkitSpeechRecognition = Rec;
  }
}

test('voice: parser and callouts', async () => {
  const { parseCommand, callout } = await import('../js/voice.js');
  assert.equal(parseCommand('Flag'), 'flag');
  assert.equal(parseCommand('unit, give me a status report'), 'status');
  assert.equal(parseCommand('mute'), 'mute');
  // Long chatter nearby is not a command, even with a command word in it.
  assert.equal(parseCommand('did you see the flag on that building over there'), null);
  assert.equal(parseCommand('hello there'), null);
  assert.deepEqual(callout({ kind: 'veh', short: 'CAR', box: [0.05, 0.4, 0.2, 0.1] }), { text: 'car, left', key: 'veh:left', pan: -0.87, kind: 'veh' });
  assert.deepEqual(callout({ kind: 'ped', short: 'PED', box: [0.4, 0.4, 0.1, 0.3] }), { text: 'pedestrian, ahead', key: 'ped:ahead', pan: -0.12, kind: 'ped' });
  assert.equal(callout({ kind: 'bio', short: 'TREE', box: [0, 0, 1, 1] }), null);
});

test('voice: time, battery and heading answers', async () => {
  const { parseCommand, timeLine, batteryLine, headingLine } = await import('../js/voice.js');
  assert.equal(parseCommand('what time is it'), null, 'four words need "unit" first');
  assert.equal(parseCommand('unit, what time is it'), 'time');
  assert.equal(parseCommand('time'), 'time');
  assert.equal(parseCommand('unit, battery level'), 'battery');
  assert.equal(parseCommand('which way'), 'heading');
  assert.equal(parseCommand('speak'), 'unmute', 'speak is still unmute, not speed');
  assert.match(timeLine(new Date(2026, 11, 8, 7, 42)), /^It's 7:42\sAM$/);
  assert.equal(batteryLine({ level: 0.734, charging: true }), 'Battery 73 percent, charging');
  assert.equal(batteryLine(null), 'Battery level not available');
  assert.equal(headingLine(44, 10.3), 'Heading northeast, 23 miles per hour');
  assert.equal(headingLine(350, 10.3, true), 'Heading north, 37 kilometers per hour');
  assert.equal(headingLine(-90, 0.2), 'Heading west, stationary');
  assert.equal(headingLine(null, null), 'Heading unknown');
});

test('voice: "what did I pass?" lists the last vehicles seen, newest first', async () => {
  const { parseCommand, recentLine } = await import('../js/voice.js');
  assert.equal(parseCommand('what was that'), 'recent');
  assert.equal(parseCommand('last seen'), 'recent');
  assert.equal(parseCommand('unit, what did I just pass'), 'recent');
  assert.equal(parseCommand('what did I pass'), null, 'four words need "unit" first');
  const now = new Date(2026, 11, 8, 7, 42, 0);
  const at = (s) => new Date(now - s * 1000);
  const reads = [
    { track: { short: 'CAR', colour: 'RED' }, at: at(12) },
    { track: { short: 'TRUCK', colour: 'SAMPLING' }, at: at(1) },
    { track: { short: 'BUS', colour: 'WHITE' }, at: at(130) },
    { track: { short: 'CAR', colour: 'BLACK' }, at: at(4000) },
  ];
  assert.equal(recentLine(reads, now), 'Last seen: red car, 12 seconds ago; truck, 1 second ago; white bus, 2 minutes ago');
  assert.equal(recentLine(reads.slice(3), now), 'Last seen: black car, over an hour ago');
  assert.equal(recentLine([], now), 'Nothing seen yet');
});

test('voice: status report gives counts, then the nearest thing with its bearing', async () => {
  const { report } = await import('../js/voice.js');
  assert.equal(report([], 0, 65), 'All clear');
  const car = { kind: 'veh', short: 'CAR', box: [0.05, 0.45, 0.35, 0.15], moving: true, vx: 0.1 };
  const ped = { kind: 'ped', short: 'PED', box: [0.48, 0.4, 0.05, 0.2], moving: false };
  const tree = { kind: 'bio', short: 'TREE', box: [0, 0, 1, 1] };
  // Car centre 0.225 of a 65-degree view: 17.9 degrees left, rounded to 20.
  assert.equal(report([ped, car, tree], 1, 65), '1 vehicle, 1 pedestrian, 1 plate masked. Nearest: car, 20 degrees left, moving right');
  assert.equal(report([ped], 0, 65), '1 pedestrian. Nearest: pedestrian, dead ahead');
});

test('voice: callouts speak only with an on-device voice; spoken commands flag and report', async () => {
  const app = await openApp({ dets: [CAR], query: 'voice', init: stubSpeech });
  try {
    await app.engage();
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'car, left'));
    let spoken = await app.page.evaluate(() => SPOKEN);
    assert.equal(spoken[0].text, 'Mobile unit online');
    assert.ok(spoken.every((u) => u.voice === 'Device Voice'), JSON.stringify(spoken));

    // L starts on-device listening; "flag" saves a frame, "status" answers.
    await app.page.keyboard.press('l');
    await app.page.waitForFunction(() => RECS.length === 1 && RECS[0].started && RECS[0].processLocally === true);
    assert.equal(await app.page.evaluate(() => MU.hud.listening), true);
    await app.page.evaluate(() => RECS[0].say('flag'));
    await app.page.waitForFunction(() => document.querySelector('#export').textContent === 'EXPORT 01');
    await app.page.evaluate(() => RECS[0].say('status'));
    await app.page.waitForFunction(() => SPOKEN.some((u) => /^1 vehicle(, 1 plate masked)?\. Nearest: car, \d+ degrees left/.test(u.text)));
    // Quick answers.
    await app.page.evaluate(() => RECS[0].say('what time'));
    await app.page.waitForFunction(() => SPOKEN.some((u) => /^It's \d{1,2}:\d\d/.test(u.text)));
    await app.page.evaluate(() => RECS[0].say('battery'));
    await app.page.waitForFunction(() => SPOKEN.some((u) => /^Battery (\d+ percent|level not available)/.test(u.text)));
    await app.page.evaluate(() => RECS[0].say('which way'));
    await app.page.waitForFunction(() => SPOKEN.some((u) => /^Heading /.test(u.text)));
    await app.page.evaluate(() => RECS[0].say('what was that'));
    await app.page.waitForFunction(() => SPOKEN.some((u) => /^Last seen: (\w+ )?car, \d+ seconds? ago$/.test(u.text)));
    // "mute" turns callouts off and is remembered.
    await app.page.evaluate(() => RECS[0].say('mute'));
    assert.equal(await app.page.evaluate(() => [MU.voice.on, localStorage.getItem('mu-voice')].join()), 'false,0');
    await app.page.keyboard.press('l');
    assert.equal(await app.page.evaluate(() => [RECS[0].started, MU.hud.listening].join()), 'false,false');
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('?rig=ear: audio-only frame, starts by itself, speaks and listens, draws nothing', async () => {
  const app = await openApp({ dets: [CAR], query: 'rig=ear', init: stubSpeech });
  try {
    // No click: the preset includes ?autostart.
    await app.page.waitForSelector('body.live', { timeout: 60000 });
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'car, left'));
    await app.page.waitForFunction(() => RECS.length === 1 && RECS[0].started && RECS[0].processLocally === true);
    const r = await app.page.evaluate(() => {
      const c = document.querySelector('#hud');
      const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let lit = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i]) lit++;
      return {
        nodraw: document.body.classList.contains('nodraw'),
        glasses: document.body.classList.contains('glasses'),
        hud: getComputedStyle(c).visibility,
        feed: getComputedStyle(document.querySelector('#feed')).visibility,
        lit,
        governor: !!MU.governor,
        reads: document.querySelectorAll('#reads > *').length,
        log: document.querySelector('#boot-log').textContent,
      };
    });
    assert.equal(r.nodraw, true);
    assert.equal(r.glasses, false);
    assert.equal(r.hud, 'hidden');
    assert.equal(r.feed, 'hidden');
    assert.equal(r.lit, 0, 'the HUD canvas is never drawn');
    assert.equal(r.governor, true, 'detfps=auto');
    assert.ok(r.reads >= 1, 'RECENT READS still fills (for "what was that")');
    assert.match(r.log, /RIG \/\/ EAR/);
    assert.match(r.log, /AUTOSTART/);
    assert.match(r.log, /NO DISPLAY \/\/ AUDIO ONLY/);
    await app.page.evaluate(() => RECS[0].say('what was that'));
    await app.page.waitForFunction(() => SPOKEN.some((u) => /^Last seen: (\w+ )?car, \d+ seconds? ago$/.test(u.text)));
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

// The frame's kill switch: while CAM_OFF is set the camera can't be opened,
// as when it has no power.
function killSwitch() {
  window.CAM_OFF = true;
  const md = navigator.mediaDevices;
  const real = md.getUserMedia.bind(md);
  md.getUserMedia = (c) => (window.CAM_OFF ? Promise.reject(new DOMException('Could not start video source', 'NotReadableError')) : real(c));
}

test('?rig=ear: a camera that stops sending frames (track still live) is spoken, dropped and reopened; no phantom car meanwhile', async () => {
  const count = () => {
    window.OPENS = 0;
    const md = navigator.mediaDevices;
    const real = md.getUserMedia.bind(md);
    md.getUserMedia = (c) => { if (c.video) OPENS++; return real(c); };
  };
  const app = await openApp({ dets: [CAR], query: 'rig=ear', init: [stubSpeech.toString(), `(${count})()`, 'stubSpeech()'].join(';') });
  try {
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'car, left'), null, { timeout: 60000 });
    const opens = await app.page.evaluate(() => OPENS);
    // Frozen: no new frames, but the track still says live and the last
    // picture (with its car) stays in the video element.
    const t0 = await app.page.evaluate(() => {
      const v = document.querySelector('#feed');
      v.pause();
      return { at: performance.now(), live: v.srcObject.getVideoTracks()[0].readyState };
    });
    assert.equal(t0.live, 'live');
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'Camera stalled'), null, { timeout: 10000 });
    const stalled = await app.page.evaluate(() => ({ at: performance.now(), tracks: MU.tracker.tracks.length, log: document.querySelector('#boot-log').textContent }));
    assert.ok(stalled.at - t0.at >= 3000, `waited ${Math.round(stalled.at - t0.at)} ms`);
    assert.match(stalled.log, /CAMERA STALLED \/\/ REOPENING/);
    assert.equal(stalled.tracks, 0, 'the frozen car is dropped');
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'Camera on'), null, { timeout: 10000 });
    const after = await app.page.evaluate(() => ({ opens: OPENS, paused: document.querySelector('#feed').paused }));
    assert.equal(after.opens, opens + 1, 'opened once more');
    assert.equal(after.paused, false, 'frames again');
    await app.page.waitForFunction(() => MU.tracker.tracks.length > 0, null, { timeout: 10000 });
    await app.page.waitForTimeout(4000);
    assert.equal(await app.page.evaluate(() => SPOKEN.filter((u) => u.text === 'Camera stalled').length), 1, 'a running camera is left alone');
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('looming: time to contact from how fast a box grows (Lee 1976)', async () => {
  const { timeToContact } = await import('../js/tracker.js');
  // 13 heights 100 ms apart, growing at `rate` per second.
  const grow = (rate) => Array.from({ length: 13 }, (_, i) => [i * 100, 0.1 * Math.exp((rate * i) / 10)]);
  assert.ok(Math.abs(timeToContact(grow(0.5)) - 2) < 0.01, 'e^0.5t: 2 s');
  assert.equal(timeToContact(grow(0)), Infinity, 'steady');
  assert.equal(timeToContact(grow(-0.3)), Infinity, 'going away');
  assert.equal(timeToContact(grow(0.5).slice(0, 3)), Infinity, 'too little history');
  // The Pi's rate: three boxes, half a second apart.
  const pi = [0, 500, 1000].map((ms) => [ms, 0.1 * Math.exp(0.5 * ms / 1000)]);
  assert.ok(Math.abs(timeToContact(pi) - 2) < 0.01, '2 passes a second is enough');
});

// Grows the stub car about its centre at `rate` per second for `ms`.
function loom(rate, ms) {
  const [x, y, w, h] = [0.05, 0.35, 0.12, 0.08];
  const t0 = performance.now();
  const id = setInterval(() => {
    const t = (performance.now() - t0) / 1000;
    if (t * 1000 > ms) return clearInterval(id);
    const k = Math.exp(rate * t);
    MU_STUB_DETS = [{ class: 'car', score: 0.88, box: [x + (w - w * k) / 2, y + (h - h * k) / 2, w * k, h * k] }];
  }, 50);
}

test('?approach: a car whose box grows fast is called out once as approaching, at a phone\'s or a Pi\'s detection rate; a still car, a slow one, or no ?approach, is not', async () => {
  const still = { class: 'car', score: 0.88, box: [0.05, 0.35, 0.12, 0.08] };
  // detfps=2: the Pi's detection rate, too.
  for (const query of ['voice&approach', 'voice&approach&detfps=2', 'voice']) {
    const app = await openApp({ dets: [still], query, init: stubSpeech });
    try {
      await app.engage();
      await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'car, left'), null, { timeout: 30000 });
      await app.page.waitForTimeout(2500);
      const approaching = () => app.page.evaluate(() => SPOKEN.filter((u) => /approaching/.test(u.text)).map((u) => u.text));
      assert.deepEqual(await approaching(), [], 'a still car');
      await app.page.evaluate(`(${loom})(0.15, 2000)`); // slowly nearer: time to contact ~7 s
      await app.page.waitForTimeout(2500);
      assert.deepEqual(await approaching(), [], 'a slow closer');
      await app.page.evaluate(`(${loom})(0.6, 3000)`); // time to contact 1.7 s
      if (query === 'voice') {
        await app.page.waitForTimeout(4000);
        assert.deepEqual(await approaching(), [], 'off without ?approach');
      } else {
        await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'car approaching, left'), null, { timeout: 6000 });
        assert.match(await app.page.textContent('#boot-log'), /APPROACHING \/\/ CAR APPROACHING, LEFT \/\/ \d\.\d S/);
        // Seen too, for the HUD frame: its card turns red and says so.
        await app.page.waitForFunction(() => MU.hud.lastCards.some((c) => c.theme === 'red' && c.rows?.some(([k, v]) => k === 'STATUS' && v === 'APPROACHING')));
        await app.page.waitForTimeout(2500);
        assert.deepEqual(await approaching(), ['car approaching, left'], 'once per approach');
      }
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
    }
  }
});

test('?native on a Pi whose power sags: "Power low" is spoken (the helper reads the under-voltage flag); nothing when the flags are clear', { skip: !hasNativePy && 'needs python3 with numpy + onnxruntime' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mu-power-'));
  const vcgencmd = path.join(dir, 'vcgencmd');
  // 0x50005: under-voltage and throttled now, and since boot. 0x0: all clear.
  for (const [flags, low] of [['0x50005', true], ['0x0', false]]) {
    fs.writeFileSync(vcgencmd, `#!/bin/sh\necho throttled=${flags}\n`, { mode: 0o755 });
    const native = await startNative(['--power-cmd', vcgencmd]);
    const app = await openApp({ yolo: 'real', query: 'nogpu&native&voice', isolate: true, native: native.port, init: stubSpeech });
    try {
      await app.engage();
      await app.page.waitForSelector('body.live', { timeout: 90000 });
      if (low) {
        await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'Power low'), null, { timeout: 10000 });
        assert.match(await app.page.textContent('#boot-log'), /POWER LOW \/\/ UNDER-VOLTAGE/);
      } else {
        await app.page.waitForTimeout(2000);
        assert.ok(!(await app.page.evaluate(() => SPOKEN.some((u) => u.text === 'Power low'))));
        assert.doesNotMatch(await app.page.textContent('#boot-log'), /POWER LOW/);
      }
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
      native.stop();
    }
  }
  fs.rmSync(dir, { recursive: true });
});

test('?rig=ear: camera off at start, then on, then pulled and back: each is spoken, nothing seen while it is off', async () => {
  const app = await openApp({ dets: [CAR], query: 'rig=ear', init: [stubSpeech.toString(), killSwitch.toString(), 'stubSpeech(); killSwitch()'].join(';') });
  try {
    // Switch off at power-up: it says so and keeps trying, without a tap.
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'Camera off'));
    assert.match(await app.page.textContent('#boot-log'), /CAMERA FAULT \/\/ .* \/\/ RETRYING/);
    assert.equal(await app.page.evaluate(() => document.body.classList.contains('live')), false);
    await app.page.evaluate(() => { CAM_OFF = false; });
    await app.page.waitForSelector('body.live', { timeout: 15000 });
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'Camera on'));
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'car, left'));
    assert.equal(await app.page.evaluate(() => SPOKEN.filter((u) => u.text === 'Mobile unit online').length), 1, 'online is said once, not per retry');

    // Switch flipped off while live: the track ends.
    await app.page.evaluate(() => {
      CAM_OFF = true;
      const t = document.querySelector('#feed').srcObject.getVideoTracks()[0];
      t.stop();
      t.dispatchEvent(new Event('ended'));
    });
    await app.page.waitForFunction(() => SPOKEN.filter((u) => u.text === 'Camera off').length === 2);
    assert.equal(await app.page.evaluate(() => MU.tracker.tracks.length), 0, 'no stale tracks');
    // "status" now: not "nothing in view", which would sound like a clear street.
    await app.page.waitForFunction(() => RECS.at(-1)?.started, null, { timeout: 30000 });
    await app.page.evaluate(() => RECS.at(-1).say('status'));
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'Camera off: not watching'));
    await app.page.waitForTimeout(800);
    assert.equal(await app.page.evaluate(() => MU.tracker.tracks.length), 0, 'detection paused while it is off');
    await app.page.evaluate(() => { CAM_OFF = false; });
    await app.page.waitForFunction(() => SPOKEN.filter((u) => u.text === 'Camera on').length === 2, null, { timeout: 15000 });
    await app.page.waitForFunction(() => MU.tracker.tracks.length > 0);
    assert.match(await app.page.textContent('#boot-log'), /CAMERA LOST \/\/ RETRYING[\s\S]*CAMERA BACK/);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

// Records the Web Audio graph the page builds: oscillators and stereo panners.
function spyAudio() {
  window.AUDIO = { osc: [], pan: [] };
  const P = AudioContext.prototype;
  const osc = P.createOscillator;
  const pan = P.createStereoPanner;
  P.createOscillator = function () { const n = osc.call(this); AUDIO.osc.push(n); return n; };
  P.createStereoPanner = function () { const n = pan.call(this); AUDIO.pan.push(n); return n; };
}

// Notes how many beeps had played when each line was spoken.
function markBeeps() {
  const speak = speechSynthesis.speak;
  speechSynthesis.speak = (u) => { speak(u); SPOKEN.at(-1).beeps = AUDIO.pan.map((p) => p.pan.value); };
}

test('?earcheck: "Left ear" then beeps on the left, "Right ear" then beeps on the right; the ear rig does it once, before training', async () => {
  const init = [stubSpeech, spyAudio, markBeeps].map(String).join(';') + ';stubSpeech(); spyAudio(); markBeeps()';
  const app = await openApp({ dets: [], query: 'earcheck', init });
  try {
    await app.engage();
    await app.page.waitForFunction(() => /EAR CHECK/.test(document.querySelector('#boot-log').textContent), null, { timeout: 15000 });
    const r = await app.page.evaluate(() => ({
      said: SPOKEN.filter((u) => /ear$/.test(u.text)).map((u) => [u.text, u.beeps]),
      beeps: AUDIO.pan.map((p) => p.pan.value),
      saved: localStorage.getItem('mu-earcheck'),
    }));
    assert.deepEqual(r.said, [['Left ear', []], ['Right ear', [-1, -1]]], 'each side named before its beeps');
    assert.deepEqual(r.beeps, [-1, -1, 1, 1]);
    assert.equal(r.saved, '1');
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }

  // The ear rig, first start: the check, and only then the spoken training.
  // Its second start (remembered): no check.
  for (const before of [null, '1']) {
    const pre = before ? `localStorage.setItem('mu-earcheck', '${before}');` : '';
    // Cloud-only recognition: the spotter, so a first start trains it.
    const earInit = pre + [stubSpeech, spyAudio, markBeeps].map(String).join(';') + ';stubSpeech({ recognition: "cloud-only" }); spyAudio(); markBeeps()';
    const ear = await openApp({ query: 'rig=ear', audio: trainingTrack(), init: earInit });
    try {
      await ear.page.waitForFunction(() => SPOKEN.some((u) => /^Say flag/.test(u.text)), null, { timeout: 60000 });
      const said = await ear.page.evaluate(() => SPOKEN.map((u) => u.text));
      if (before) {
        assert.ok(!said.includes('Left ear'), 'asked only once');
      } else {
        const first = said.findIndex((t) => /^Say /.test(t));
        assert.ok(said.indexOf('Right ear') >= 0 && said.indexOf('Right ear') < first, said.join(' | '));
      }
      await ear.page.keyboard.press('Escape');
      assert.deepEqual(ear.errors, []);
    } finally {
      await ear.close();
    }
  }
});

test('?cue: a tone panned to the side of the callout plays with it; none without ?cue', async () => {
  for (const query of ['voice&cue', 'voice']) {
    const app = await openApp({ dets: [CAR], query, init: [stubSpeech.toString(), spyAudio.toString(), 'stubSpeech(); spyAudio()'].join(';') });
    try {
      await app.engage();
      await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'car, left'));
      await app.page.waitForTimeout(200);
      const a = await app.page.evaluate(() => ({ pans: AUDIO.pan.map((p) => p.pan.value), freqs: AUDIO.osc.map((o) => o.frequency.value) }));
      if (query === 'voice') {
        assert.deepEqual(a, { pans: [], freqs: [] }, 'no tone without ?cue');
      } else {
        // The car's box centre is at x = 0.225: left of centre.
        assert.equal(a.pans.length, 1, 'one tone for one callout');
        assert.ok(Math.abs(a.pans[0] - -0.69) < 0.01, `pan ${a.pans[0]}`);
        assert.deepEqual(a.freqs, [660], 'vehicle tone');
      }
      assert.deepEqual(app.errors, []);
    } finally {
      await app.close();
    }
  }
});

// A camera clip for --use-file-for-fake-video-capture: `black` seconds of
// black (shutter closed), then `open` seconds of a grey picture with
// texture, at 10 fps, looped by the browser.
function shutterClip(black = 2, open = 2) {
  const W = 160, H = 120, fps = 10;
  const frame = (y) => {
    const b = Buffer.alloc(W * H * 1.5, 128);
    for (let i = 0; i < W * H; i++) b[i] = y === 16 ? 16 : 60 + ((i * 37) % 140);
    return Buffer.concat([Buffer.from('FRAME\n'), b]);
  };
  const dark = frame(16), pic = frame(128);
  const parts = [Buffer.from(`YUV4MPEG2 W${W} H${H} F${fps}:1 Ip A1:1 C420jpeg\n`)];
  for (let i = 0; i < black * fps; i++) parts.push(dark);
  for (let i = 0; i < open * fps; i++) parts.push(pic);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mu-shutter-')), 'shutter.y4m');
  fs.writeFileSync(file, Buffer.concat(parts));
  return file;
}

test('shutter: a black picture is "Camera covered" (detection paused, boxes cleared), then "Camera clear"', async () => {
  const app = await openApp({ dets: [CAR], query: 'voice&listen', video: shutterClip(2.5, 2.5), init: stubSpeech });
  try {
    await app.engage();
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'Camera covered'), null, { timeout: 20000 });
    assert.equal(await app.page.evaluate(() => [MU.state.covered, MU.tracker.tracks.length].join()), 'true,0');
    await app.page.evaluate(() => RECS.at(-1).say('status'));
    assert.ok(await app.page.evaluate(() => SPOKEN.some((u) => u.text === 'Camera covered: not watching')), '"status" while covered says so');
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'Camera clear'), null, { timeout: 20000 });
    await app.page.waitForFunction(() => !MU.state.covered && MU.tracker.tracks.length > 0);
    assert.match(await app.page.textContent('#boot-log'), /CAMERA COVERED \/\/ DETECTION PAUSED[\s\S]*CAMERA CLEAR/);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('shutter: dark but with lights (a street at night) is not "covered"', async () => {
  const { isCovered } = await import('../js/analyze.js');
  const px = (n, f) => { const d = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) { const v = f(i); d.set([v, v, v, 255], i * 4); } return d; };
  assert.equal(isCovered(px(20000, () => 4)), true, 'black');
  assert.equal(isCovered(px(20000, (i) => (i % 50 === 0 ? 230 : 6))), false, 'black with 2% lights');
  assert.equal(isCovered(px(20000, () => 90)), false, 'dim room');
  assert.equal(isCovered(null), false);
});

test('?native with no helper running: "Detector in slow mode" is spoken once, after "online"; not without ?native', async () => {
  for (const query of ['voice&native', 'voice']) {
    // The YOLO path (stub runtime) is the one that tries the native helper.
    const app = await openApp({ yolo: 'stub', query, init: stubSpeech });
    try {
      await app.engage();
      await app.page.waitForSelector('body.live', { timeout: 60000 });
      await app.page.waitForTimeout(600);
      const said = await app.page.evaluate(() => SPOKEN.map((u) => u.text).filter((t) => /online|slow mode/.test(t)));
      if (query === 'voice') assert.deepEqual(said, ['Mobile unit online']);
      else {
        assert.deepEqual(said, ['Mobile unit online', 'Detector in slow mode']);
        assert.match(await app.page.textContent('#boot-log'), /NATIVE DETECTOR NOT RUNNING/);
      }
      // The probe's GET /detect answers 404 here (no helper): expected.
      assert.deepEqual(app.errors.filter((e) => !/status of 404/.test(e) || query === 'voice'), []);
    } finally {
      await app.close();
    }
  }
});

test('voice: no on-device voice means silence; server-only recognition is never started, training is offered', async () => {
  const app = await openApp({ init: [stubSpeech.toString(), 'stubSpeech({ localVoice: false, recognition: "cloud-only" })'].join(';') });
  try {
    await app.engage();
    await app.page.keyboard.press('v');
    await app.page.waitForFunction(() => document.querySelector('#toast').textContent.includes('NO ON-DEVICE VOICE'));
    // No on-device recognition and nothing trained: L starts training instead.
    await app.page.keyboard.press('l');
    await app.page.waitForFunction(() => document.querySelector('#toast').textContent.includes('SAY "FLAG" // 1 OF 3'));
    assert.equal(await app.page.textContent('#voice'), 'TRAINING');
    await app.page.keyboard.press('Escape');
    await app.page.waitForFunction(() => document.querySelector('#toast').textContent === 'TRAINING CANCELLED');
    assert.deepEqual(await app.page.evaluate(() => [SPOKEN.length, RECS.length, MU.voice.on, MU.hud.listening]), [0, 0, false, false]);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

// ---------------------------------------------------------------- trained spotter

const VOICE_DIR = path.join(__dirname, 'fixtures', 'voice');
function readWav(name) {
  const b = fs.readFileSync(path.join(VOICE_DIR, `${name}.wav`));
  const sr = b.readUInt32LE(24);
  const at = b.indexOf('data') + 8;
  const x = new Float32Array((b.length - at) / 2);
  for (let i = 0; i < x.length; i++) x[i] = b.readInt16LE(at + 2 * i) / 32768;
  return { x, sr };
}
// Run a recording through the same segmenter the microphone uses.
async function utterance(name) {
  const { Segmenter, features } = await import('../js/kws.js');
  const { x, sr } = readWav(name);
  const got = [];
  const seg = new Segmenter(sr, (s) => got.push(s));
  seg.push(x);
  seg.push(new Float32Array(sr)); // trailing silence ends the last word
  assert.equal(got.length, 1, `${name}: one utterance`);
  return features(got[0], sr);
}

test('voice spotter: trained on 3 recordings per command, it gets held-out ones right (incl. 12 dB noise) and ignores other words', async () => {
  const { Spotter, KWS_COMMANDS } = await import('../js/kws.js');
  const t = {};
  for (const c of KWS_COMMANDS) t[c] = await Promise.all([1, 2, 3].map((i) => utterance(`${c}-train${i}`)));
  const sp = new Spotter(t);
  assert.deepEqual(sp.selfCheck(), { ok: 15, of: 15 });
  for (const c of KWS_COMMANDS) {
    for (const i of [1, 2, 3]) assert.equal(sp.match(await utterance(`${c}-test${i}`)).cmd, c, `${c}-test${i}`);
  }
  for (const w of ['hello', 'banana', 'seven', 'glasses', 'what-time-is-it']) {
    assert.equal(sp.match(await utterance(`other-${w}`)).cmd, null, w);
  }
  // Survives a save and load.
  const back = Spotter.fromJSON(JSON.parse(JSON.stringify(sp.toJSON())));
  assert.equal(back.match(await utterance('status-test2')).cmd, 'status');
});

// One WAV that says each word's 3 training recordings in order with gaps, at
// 16 kHz (by default all five commands: 15 words).
function trainingTrack(words = ['flag', 'status', 'mute', 'speak', 'recent']) {
  const parts = [];
  const gap = (s) => parts.push(new Float32Array(Math.round(16000 * s)));
  gap(1.5);
  for (const c of words) {
    for (const i of [1, 2, 3]) {
      const { x, sr } = readWav(`${c}-train${i}`);
      const y = new Float32Array(Math.round((x.length * 16000) / sr));
      for (let j = 0; j < y.length; j++) y[j] = x[Math.min(x.length - 1, Math.round((j * sr) / 16000))];
      parts.push(y);
      gap(0.9);
    }
  }
  gap(1);
  const n = parts.reduce((a, p) => a + p.length, 0);
  const b = Buffer.alloc(44 + 2 * n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + 2 * n, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(2 * n, 40);
  let o = 44;
  for (const p of parts) for (const v of p) { b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), o); o += 2; }
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mu-voice-')), 'train.wav');
  fs.writeFileSync(file, b);
  return file;
}

test('voice spotter in the app: K trains from the microphone, then saying "flag" flags a frame', async () => {
  const app = await openApp({
    audio: trainingTrack(),
    init: [stubSpeech.toString(), 'stubSpeech({ recognition: "cloud-only" })'].join(';'),
  });
  try {
    await app.engage();
    await app.page.keyboard.press('k');
    await app.page.waitForFunction(() => document.querySelector('#toast').textContent.startsWith('VOICE TRAINED'), null, { timeout: 60000 });
    const trained = await app.page.evaluate(() => [document.querySelector('#toast').textContent, Object.keys(JSON.parse(localStorage.getItem('mu-kws')))]);
    assert.equal(trained[0], 'VOICE TRAINED // LISTENING', 'every recording recognised by the others');
    assert.deepEqual(trained[1], ['flag', 'status', 'mute', 'speak', 'recent']);
    // Listening starts by itself; the track loops, and its "flag"s flag frames.
    await app.page.waitForFunction(() => MU.listener.on && MU.hud.listening);
    await app.page.waitForFunction(() => /EXPORT 0[1-9]/.test(document.querySelector('#export').textContent), null, { timeout: 60000 });
    assert.equal(await app.page.evaluate(() => RECS.length), 0, 'no server recogniser');
    // Shift+K forgets the training.
    await app.page.keyboard.press('L');
    await app.page.keyboard.press('K');
    assert.equal(await app.page.evaluate(() => localStorage.getItem('mu-kws')), null);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('voice spotter: a training saved before "recent" existed is kept; only "recent" is asked for, then it answers', async () => {
  const { Spotter } = await import('../js/kws.js');
  const t = {};
  for (const c of ['flag', 'status', 'mute', 'speak']) t[c] = await Promise.all([1, 2, 3].map((i) => utterance(`${c}-train${i}`)));
  const old = JSON.stringify(new Spotter(t).toJSON());
  const app = await openApp({
    dets: [CAR],
    query: 'voice',
    audio: trainingTrack(['recent']),
    init: [stubSpeech.toString(), 'stubSpeech({ recognition: "cloud-only" })', `localStorage.setItem('mu-kws', ${JSON.stringify(old)})`].join(';'),
  });
  try {
    await app.engage();
    await app.page.evaluate(() => { window.PROMPTS = []; new MutationObserver(() => PROMPTS.push(document.querySelector('#toast').textContent)).observe(document.querySelector('#toast'), { childList: true, characterData: true, subtree: true }); });
    await app.page.keyboard.press('l'); // start listening: the saved training lacks "recent"
    await app.page.waitForFunction(() => document.querySelector('#toast').textContent.startsWith('VOICE TRAINED'), null, { timeout: 60000 });
    const r = await app.page.evaluate(() => ({ prompts: PROMPTS.filter((p) => p.startsWith('SAY')), saved: JSON.parse(localStorage.getItem('mu-kws')) }));
    assert.deepEqual([...new Set(r.prompts)], ['SAY "RECENT" // 1 OF 3', 'SAY "RECENT" // 2 OF 3', 'SAY "RECENT" // 3 OF 3'], 'only the new word');
    assert.deepEqual(Object.keys(r.saved), ['flag', 'status', 'mute', 'speak', 'recent']);
    assert.deepEqual(r.saved.flag, JSON.parse(old).flag, 'the old training is kept as it was');
    // The track loops "recent": the unit answers with what it saw last.
    await app.page.waitForFunction(() => MU.listener.on);
    await app.page.waitForFunction(() => SPOKEN.some((u) => /^Last seen: (\w+ )?car, /.test(u.text)), null, { timeout: 60000 });
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('?rig=ear, never trained: training starts by itself and its prompts are spoken, each sample taken only after the prompt', async () => {
  const stamp = () => {
    const speak = speechSynthesis.speak;
    speechSynthesis.speak = (u) => { speak.call(speechSynthesis, u); SPOKEN[SPOKEN.length - 1].at = performance.now(); };
  };
  const app = await openApp({
    query: 'rig=ear',
    audio: trainingTrack(),
    init: [stubSpeech.toString(), 'stubSpeech({ recognition: "cloud-only" })', `(${stamp})()`].join(';'),
  });
  try {
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'Say status, 1 of 3'), null, { timeout: 60000 });
    const said = await app.page.evaluate(() => SPOKEN.filter((u) => u.text.startsWith('Say ')));
    assert.deepEqual(said.slice(0, 4).map((u) => u.text), ['Say flag, 1 of 3', 'Say flag, 2 of 3', 'Say flag, 3 of 3', 'Say status, 1 of 3']);
    // The stub never fires onend, so a prompt this long counts as 3.1 s (the
    // fallback estimate), then 0.7 s of quiet, before a sample can be taken.
    // Without that wait the track's next word comes ~2.4 s later.
    for (let i = 1; i < 4; i++) assert.ok(said[i].at - said[i - 1].at > 3500, `prompt ${i}: ${Math.round(said[i].at - said[i - 1].at)} ms after the last`);
    assert.match(await app.page.textContent('#toast'), /^SAY "(FLAG|STATUS)" \/\/ \d OF 3$/);
    await app.page.keyboard.press('Escape');
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

// A short tone as a 16-bit mono WAV, standing in for a recorded clip.
function wav(seconds, hz = 440) {
  const rate = 22050;
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * hz * i) / rate)), 44 + i * 2);
  return b;
}

test('?voicepack: recorded clips say the fixed lines, leaning toward the car; other lines keep the device voice; the recorder lists every line', async () => {
  const { packPhrases, packKey, callout } = await import('../js/voice.js');
  const lines = packPhrases();
  // Every callout and approach warning the app can make has a line.
  for (const short of ['CAR', 'BUS', 'EMS', 'BIKE', 'PED']) {
    for (const x of [0.05, 0.45, 0.85]) {
      const c = callout({ kind: short === 'PED' ? 'ped' : 'veh', short, box: [x, 0.4, 0.1, 0.1] });
      assert.ok(lines.includes(c.text), c.text);
      if (short !== 'PED') assert.ok(lines.includes(c.text.replace(', ', ' approaching, ')), `${c.text} approaching`);
    }
  }
  assert.ok(!lines.some((l) => /pedestrian approaching/.test(l)), 'approach warnings are for vehicles only');
  assert.equal(new Set(lines.map(packKey)).size, lines.length, 'no two lines share a clip');
  // The recorder's dry run lists the same lines and sends nothing.
  const dry = require('node:child_process').execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'make_voicepack.mjs'), '--dry-run']).toString();
  assert.match(dry, new RegExp(`^${lines.length} lines`, 'm'));
  assert.match(dry, /^car-left\.(mp3|wav)\tcar, left$/m); // wav when NIM has no ffmpeg to compress it

  const pack = { name: 'Test Butler', clips: { 'car, left': 'car-left.wav', 'Camera on': 'camera-on.wav' } };
  const routes = [['**/voice/**', (route) => {
    const url = route.request().url();
    if (!url.includes('/voice/test/')) return route.fulfill({ status: 404, body: '' });
    if (url.endsWith('manifest.json')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(pack) });
    return route.fulfill({ contentType: 'audio/wav', body: wav(0.3) });
  }]];
  const app = await openApp({ dets: [CAR], query: 'voice&voicepack=test', init: stubSpeech, routes });
  try {
    await app.page.waitForFunction(() => /VOICE PACK \/\/ TEST BUTLER \/\/ 2 CLIPS/.test(document.querySelector('#boot-log').textContent));
    await app.engage();
    await app.page.waitForFunction(() => MU.voice.lastClip?.text === 'car left');
    const r = await app.page.evaluate(() => ({ clip: MU.voice.lastClip, spoken: SPOKEN.map((u) => u.text) }));
    // The car is left of centre: the voice leans into the left ear.
    assert.ok(r.clip.pan < -0.3, `pan ${r.clip.pan}`);
    assert.ok(!r.spoken.includes('car, left'), 'not also said by the device voice');
    assert.ok(r.spoken.includes('Mobile unit online'), 'a line the pack lacks uses the device voice');
    // A pack that isn't there: says so, and the device voice says everything.
    await app.page.goto(app.page.url().replace('voicepack=test', 'voicepack=gone'));
    await app.page.waitForFunction(() => /VOICE PACK \/\/ GONE NOT LOADED.*DEVICE VOICE/.test(document.querySelector('#boot-log').textContent));
    await app.engage();
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === 'car, left'));
    assert.equal(await app.page.evaluate(() => MU.voice.lastClip), undefined);
    assert.deepEqual(app.errors.filter((e) => !/404/.test(e)), []);
  } finally {
    await app.close();
  }
});
