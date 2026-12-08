// Voice: callouts only through on-device voices, commands only through
// on-device recognition. The browser speech APIs are stubbed so the test can
// see exactly what would be said and whether the microphone would be used.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('./helpers');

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
  assert.deepEqual(callout({ kind: 'veh', short: 'CAR', box: [0.05, 0.4, 0.2, 0.1] }), { text: 'car, left', key: 'veh:left' });
  assert.deepEqual(callout({ kind: 'ped', short: 'PED', box: [0.4, 0.4, 0.1, 0.3] }), { text: 'pedestrian, ahead', key: 'ped:ahead' });
  assert.equal(callout({ kind: 'bio', short: 'TREE', box: [0, 0, 1, 1] }), null);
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
    await app.page.waitForFunction(() => SPOKEN.some((u) => u.text === '1 vehicle'));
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

test('voice: no on-device voice means silence; server-only recognition is never started', async () => {
  const app = await openApp({ init: [stubSpeech.toString(), 'stubSpeech({ localVoice: false, recognition: "cloud-only" })'].join(';') });
  try {
    await app.engage();
    await app.page.keyboard.press('v');
    await app.page.waitForFunction(() => document.querySelector('#toast').textContent.includes('NO ON-DEVICE VOICE'));
    await app.page.keyboard.press('l');
    await app.page.waitForFunction(() => document.querySelector('#toast').textContent.includes('NEED ON-DEVICE SPEECH'));
    assert.deepEqual(await app.page.evaluate(() => [SPOKEN.length, RECS.length, MU.voice.on]), [0, 0, false]);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});
