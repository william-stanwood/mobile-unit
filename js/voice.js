import { Spotter, openMic, features, KWS_COMMANDS, KWS_REPEATS } from './kws.js';

// Voice: spoken callouts and spoken commands, both kept on the device.
//
// Callouts use only voices the browser marks localService (synthesised on the
// device). If there is none, the unit stays silent rather than use a network
// voice that would send the text away.
//
// Commands use the Web Speech API only with processLocally = true, after the
// browser confirms on-device recognition for the language. Browsers without it
// (in Dec 2026: Chrome on Android, Safari on iOS) would stream the microphone
// to a server, so there the unit never uses it; it uses the trained spotter in
// kws.js instead, which runs in the page.

const SPOKEN = {
  CAR: 'car', TAXI: 'taxi', LIMO: 'limo', VAN: 'van', TRUCK: 'truck', BUS: 'bus',
  EMS: 'emergency vehicle', MOTO: 'motorcycle', BIKE: 'bicycle', CART: 'golf cart',
  PLOW: 'snowplow', TRAIN: 'train', VEH: 'vehicle', PED: 'pedestrian',
};

// "car, left" for a newly confirmed track, by where it sits in the camera's view.
export function callout(t) {
  if (t.kind !== 'veh' && t.kind !== 'ped') return null;
  const what = SPOKEN[t.short] || String(t.cls || t.short).toLowerCase();
  const x = t.box[0] + t.box[2] / 2;
  const where = x < 0.35 ? 'left' : x > 0.65 ? 'right' : 'ahead';
  // pan: -1 (left ear) .. 1 (right ear), for the cue tone (Cue below).
  const pan = Math.round(Math.max(-1, Math.min(1, (x - 0.5) * 2.5)) * 100) / 100;
  return { text: `${what}, ${where}`, key: `${t.kind}:${where}`, pan, kind: t.kind };
}

// ?cue: a short tone just before a callout, panned to where the thing is, so
// on glasses with a speaker at each ear (?rig=ear) you hear which side before
// the words. Lower for vehicles, higher for pedestrians. Web Audio, made on
// the device; nothing is recorded.
export class Cue {
  constructor() {
    this.ctx = null;
  }

  // Create the audio context from a tap (phones only allow sound after one).
  prime() {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return false;
    this.ctx ??= new AC();
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return true;
  }

  play(pan, kind = 'veh') {
    if (!this.prime()) return false;
    const c = this.ctx;
    const t = c.currentTime;
    const osc = c.createOscillator();
    osc.frequency.value = kind === 'ped' ? 990 : 660;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    const p = c.createStereoPanner();
    p.pan.value = pan;
    osc.connect(g).connect(p).connect(c.destination);
    osc.start(t);
    osc.stop(t + 0.1);
    return true;
  }
}

// The answer to "status": counts, then the nearest vehicle or pedestrian with
// its bearing from the camera's axis (to 5 degrees) and which way it moves.
// tracks: confirmed tracks; plates: how many plates are masked right now;
// hfov: the camera's horizontal field of view in degrees.
export function report(tracks, plates, hfov) {
  const n = (k) => tracks.filter((t) => t.kind === k).length;
  const say = (count, word) => (count ? `${count} ${word}${count > 1 ? 's' : ''}` : null);
  const counts = [say(n('veh'), 'vehicle'), say(n('ped'), 'pedestrian'), plates ? `${say(plates, 'plate')} masked` : null].filter(Boolean).join(', ');
  const near = tracks.filter((t) => t.kind === 'veh' || t.kind === 'ped').sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3])[0];
  if (!near) return counts || 'All clear';
  const what = SPOKEN[near.short] || String(near.cls || near.short).toLowerCase();
  const b = (near.box[0] + near.box[2] / 2 - 0.5) * hfov;
  const deg = Math.round(Math.abs(b) / 5) * 5;
  const where = deg === 0 ? 'dead ahead' : `${deg} degrees ${b < 0 ? 'left' : 'right'}`;
  const motion = near.moving ? `, moving ${near.vx >= 0 ? 'right' : 'left'}` : '';
  return `${counts}. Nearest: ${what}, ${where}${motion}`;
}

// ?voicepack=NAME: recorded clips instead of the device's synthesised voice
// for every fixed phrase (callouts, approach warnings, camera and power
// lines). The clips are made once, ahead of time, with
// tools/make_voicepack.mjs (ElevenLabs text to speech) and kept in
// voice/NAME/ beside the app. Playing them sends nothing anywhere: they are
// files on the device, like the app's own code. Anything not in the pack (the
// time, a status report) still uses the on-device voice.

// The pack's lookup key for a line: lower case, words only.
export const packKey = (text) => String(text).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// Every line a pack records: the fixed lines, then each callout and each
// approach warning (main.js approachCheck) for each thing and side.
export const PACK_LINES = [
  'Mobile unit online', 'Voice on', 'Camera on', 'Camera off', 'Camera stalled',
  'Camera covered', 'Camera clear', 'Power low', 'Detector in slow mode',
  'Left ear', 'Right ear', 'Voice trained', 'All clear',
];
export function packPhrases() {
  const out = [...PACK_LINES];
  for (const what of new Set(Object.values(SPOKEN))) {
    for (const where of ['left', 'right', 'ahead']) {
      out.push(`${what}, ${where}`);
      if (what !== 'pedestrian') out.push(`${what} approaching, ${where}`); // vehicles only
    }
  }
  return out;
}

// How far a clip leans toward the side of the thing it is about: part way,
// so the words stay clear in both ears.
const PACK_PAN = 0.6;

export class Voice {
  constructor(synth = globalThis.speechSynthesis) {
    this.synth = synth;
    this.on = false;
    this.last = new Map(); // key -> when it was last said
    this.pack = null; // {name, clips: Map(packKey -> AudioBuffer)}
    this.ac = null;
    this.src = null; // the clip playing
    this.busyUntil = 0;
  }

  // Load voice/NAME/manifest.json and decode its clips. Resolves to how many.
  async loadPack(base) {
    const res = await fetch(`${base}manifest.json`);
    if (!res.ok) throw new Error(`no ${base}manifest.json`);
    const m = await res.json();
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) throw new Error('no Web Audio');
    this.ac ??= new AC();
    const clips = new Map();
    await Promise.all(Object.entries(m.clips || {}).map(async ([text, file]) => {
      const r = await fetch(base + file);
      if (r.ok) clips.set(packKey(text), await this.ac.decodeAudioData(await r.arrayBuffer()));
    }));
    if (!clips.size) throw new Error('no clips');
    this.pack = { name: m.name || 'voice pack', clips };
    return clips.size;
  }

  // Phones only play sound after a tap: call this from one.
  prime() {
    if (this.ac?.state === 'suspended') this.ac.resume().catch(() => {});
  }

  has(text) {
    return !!this.pack?.clips.has(packKey(text));
  }

  // What the voice is called, for the VOICE ON toast.
  get name() {
    return this.pack ? this.pack.name : this.voice?.name || 'none';
  }

  get speaking() {
    return !!this.synth?.speaking || performance.now() < this.busyUntil;
  }

  // Play the pack's clip for this line, leaning toward pan (-1 left .. 1
  // right). Returns its length in ms, 0 if the pack has none.
  clip(text, pan = 0) {
    const buf = this.pack?.clips.get(packKey(text));
    if (!buf) return 0;
    this.prime();
    this.stopClip();
    const s = this.ac.createBufferSource();
    s.buffer = buf;
    const p = this.ac.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan * PACK_PAN));
    s.connect(p).connect(this.ac.destination);
    s.onended = () => {
      if (this.src === s) this.src = null;
    };
    s.start();
    this.src = s;
    this.busyUntil = performance.now() + buf.duration * 1000;
    this.lastClip = { text: packKey(text), pan: p.pan.value }; // for tests
    return buf.duration * 1000;
  }

  stopClip() {
    try {
      this.src?.stop();
    } catch {
      // already ended
    }
    this.src = null;
    this.busyUntil = 0;
  }

  // The first on-device voice, in the page's language if there is one.
  get voice() {
    const local = (this.synth?.getVoices() || []).filter((v) => v.localService);
    const lang = (document.documentElement.lang || navigator.language || 'en').slice(0, 2);
    return local.find((v) => v.lang?.startsWith(lang) && v.default) || local.find((v) => v.lang?.startsWith(lang)) || local[0] || null;
  }

  // Say it now or not at all: a callout is only useful while it is current.
  // gap: don't repeat the same key within this many ms. force: say it even if
  // callouts are off or something else is being said (replies to the user).
  // Speak and resolve once it has finished (onend, or a time estimate if the
  // browser never fires it). Waits for anything already being said. For the
  // voice-training prompts, which must not be recorded as the sample.
  async speakAndWait(text, maxMs = 6000) {
    if (this.has(text)) {
      for (let i = 0; i < 40 && this.speaking; i++) await new Promise((r) => setTimeout(r, 150));
      const ms = this.clip(text);
      await new Promise((r) => setTimeout(r, Math.min(maxMs, ms + 50)));
      return true;
    }
    const voice = this.voice;
    if (!this.synth || !voice) return false;
    for (let i = 0; i < 40 && this.speaking; i++) await new Promise((r) => setTimeout(r, 150));
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = 1.1;
      let timer = null;
      const done = () => {
        clearTimeout(timer);
        resolve(true);
      };
      timer = setTimeout(done, Math.min(maxMs, 1500 + 100 * text.length)); // only if onend never comes
      u.onend = done;
      u.onerror = done;
      this.synth.speak(u);
    });
  }

  // pan: where the thing is (-1 left .. 1 right); only a recorded clip can
  // lean that way, the browser's voice can't.
  say(text, { key = text, gap = 8000, force = false, pan = 0 } = {}) {
    if (!this.on && !force) return false;
    const recorded = this.has(text);
    const voice = recorded ? null : this.synth && this.voice;
    if (!recorded && !voice) return false;
    const now = performance.now();
    if (!force && (this.speaking || now - (this.last.get(key) ?? -Infinity) < gap)) return false;
    if (force) {
      this.synth?.cancel();
      this.stopClip();
    }
    this.last.set(key, now);
    if (recorded) return this.clip(text, pan) > 0;
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 1.1;
    this.synth.speak(u);
    return true;
  }
}

// Short phrases, or anything starting with "unit", are commands. Longer talk
// nearby is ignored so a conversation doesn't flag frames.
const COMMANDS = [
  ['flag', /\b(flag|mark|tag)\b/],
  ['status', /\b(status|report|sitrep|what do you see)\b/],
  ['mute', /\b(quiet|mute|silence|shut up)\b/],
  ['unmute', /\b(unmute|speak|talk to me|voice on)\b/],
  ['glasses', /\b(glasses|hud)\b/],
  ['theme', /\b(theme|style)\b/],
  ['calibrate', /\bcalibrat/],
  ['stop', /\bstop listening\b/],
  // Quick answers, spoken. Only with the browser's on-device recognition:
  // the trained spotter knows just flag, status, mute, speak and recent.
  ['time', /\b(time|clock)\b/],
  ['battery', /\bbattery\b/],
  ['heading', /\b(heading|compass|which way|direction|how fast|speed)\b/],
  ['recent', /\b(recent|last seen|what was that|what did i (just )?pass(ed)?)\b/],
];
// The answer to "what did I pass?": the last few vehicles from RECENT READS,
// newest first. reads: [{track, at: Date}]; now: a Date.
// "Last seen: red car, 12 seconds ago; white truck, 2 minutes ago"
export function recentLine(reads, now = new Date(), max = 3) {
  if (!reads?.length) return 'Nothing seen yet';
  const ago = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${s} second${s === 1 ? '' : 's'} ago`;
    const m = Math.round(s / 60);
    return m < 60 ? `${m} minute${m === 1 ? '' : 's'} ago` : 'over an hour ago';
  };
  const items = reads.slice(0, max).map(({ track: t, at }) => {
    const what = SPOKEN[t.short] || String(t.cls || t.short).toLowerCase();
    const colour = t.colour && t.colour !== 'SAMPLING' ? `${t.colour.toLowerCase()} ` : '';
    return `${colour}${what}, ${ago(now - at)}`;
  });
  return `Last seen: ${items.join('; ')}`;
}

// "It's 7:42 AM"
export function timeLine(d = new Date()) {
  return `It's ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

// b: a BatteryManager (navigator.getBattery()), or null where there is none.
export function batteryLine(b) {
  if (!b) return 'Battery level not available';
  return `Battery ${Math.round(b.level * 100)} percent${b.charging ? ', charging' : ''}`;
}

const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
// "Heading northeast, 23 miles per hour". heading in degrees (0 = north),
// speed in m/s; either may be null.
export function headingLine(heading, speed, metric = false) {
  const parts = [heading == null ? 'Heading unknown' : `Heading ${POINTS[Math.round((((heading % 360) + 360) % 360) / 45) % 8]}`];
  if (speed != null) {
    const v = Math.round(speed * (metric ? 3.6 : 2.237));
    parts.push(v < 1 ? 'stationary' : `${v} ${metric ? 'kilometers' : 'miles'} per hour`);
  }
  return parts.join(', ');
}

export function parseCommand(text) {
  const t = text.toLowerCase().replace(/[^a-z ]/g, ' ').trim().replace(/\s+/g, ' ');
  const words = t.split(' ').filter(Boolean);
  if (!(words[0] === 'unit' || words.length <= 3)) return null;
  for (const [name, re] of COMMANDS) if (re.test(t)) return name;
  return null;
}

// Listens for commands two ways, both on the device:
// 1. the browser's own speech recognition, if it promises to run it locally
//    (desktop Chrome/Edge 139+, Firefox 160+);
// 2. otherwise the trained spotter in kws.js: you say each command three
//    times once, then it matches what you say against those.
// If neither is possible, start() returns 'untrained' and nothing listens.
// After a spoken prompt: a word ends after 300 ms of quiet (kws.js Segmenter),
// so wait a little longer before listening for the sample.
const PROMPT_SETTLE_MS = 700;

const SPOTTER_CMD = { flag: 'flag', status: 'status', mute: 'mute', speak: 'unmute', recent: 'recent' };

export class Listener {
  constructor(lang, onCommand, onState, store = globalThis.localStorage) {
    this.lang = lang;
    this.onCommand = onCommand;
    this.onState = onState;
    this.store = store;
    this.rec = null; // browser recogniser
    this.mic = null; // spotter's microphone
    this.on = false;
    this.busy = false; // starting or training: a second tap is ignored
    this.cancelTraining = null;
    let saved = null;
    try {
      saved = JSON.parse(store?.getItem('mu-kws') || 'null');
    } catch {}
    this.spotter = Spotter.fromJSON(saved);
  }

  // 'available', 'downloadable', 'downloading', 'unavailable', or 'unsupported'
  // when the browser can't promise on-device recognition at all.
  async status() {
    const R = globalThis.SpeechRecognition; // the prefixed webkit one never runs locally
    if (!R || typeof R.available !== 'function' || !('processLocally' in R.prototype)) return 'unsupported';
    try {
      return await R.available({ langs: [this.lang], processLocally: true });
    } catch {
      return 'unavailable';
    }
  }

  // Call from a key press or tap: installing a language pack or opening the
  // microphone needs one. Returns 'listening', 'untrained', 'downloading' or 'error'.
  async start() {
    if (this.on) return 'listening';
    if (this.busy) return 'busy';
    this.busy = true;
    try {
      return await this.begin();
    } finally {
      this.busy = false;
    }
  }

  async begin() {
    let s = await this.status();
    if (s === 'downloadable') {
      this.onState('installing');
      const ok = await globalThis.SpeechRecognition.install({ langs: [this.lang], processLocally: true }).catch(() => false);
      s = ok ? await this.status() : 'unavailable';
    }
    if (s === 'available') return this.startBrowser();
    if (s === 'downloading') return s;
    if (this.spotter.trained) return this.startSpotter();
    return 'untrained';
  }

  startBrowser() {
    const rec = new globalThis.SpeechRecognition();
    rec.processLocally = true;
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (!e.results[i].isFinal) continue;
        const heard = e.results[i][0].transcript;
        const cmd = parseCommand(heard);
        if (cmd) this.onCommand(cmd, heard);
      }
    };
    rec.onerror = (e) => {
      if (['not-allowed', 'service-not-allowed', 'language-not-supported'].includes(e.error)) {
        this.on = false;
        this.onState('error', e.error);
      }
    };
    // Recognition stops on its own after silence; keep it going while on.
    rec.onend = () => {
      if (!this.on) return;
      setTimeout(() => {
        if (!this.on || this.rec !== rec) return;
        try {
          rec.start();
        } catch {
          // already started, or the browser refused: stop cleanly rather than loop
          this.stop();
        }
      }, 250);
    };
    this.rec = rec;
    this.on = true;
    rec.start();
    this.onState('listening', 'browser');
    return 'listening';
  }

  async startSpotter() {
    try {
      this.mic = await openMic((x, sr) => {
        const m = this.spotter.match(features(x, sr));
        if (m.cmd) this.onCommand(SPOTTER_CMD[m.cmd], m.cmd);
      });
    } catch (e) {
      this.onState('error', e.name || 'mic');
      return 'error';
    }
    this.on = true;
    this.onState('listening', 'spotter');
    return 'listening';
  }

  // Record each command KWS_REPEATS times. prompt(cmd, n, of) shows what to
  // say. Resolves with how many recordings the others recognise (a quick
  // check that the commands sound different enough); rejects if cancelled.
  // missingOnly: keep the commands already trained and record only the ones
  // added since (a training saved before "recent" existed).
  // If prompt returns a promise (a spoken prompt), nothing is taken until it
  // has finished and the room has been quiet for a moment: the prompt coming
  // out of the speaker must not become the recording.
  async train(prompt, { missingOnly = false } = {}) {
    if (this.busy) throw new Error('busy');
    if (this.on) this.stop();
    this.busy = true;
    let take = null;
    let mic = null;
    const t = missingOnly ? { ...this.spotter.templates } : {};
    const todo = KWS_COMMANDS.filter((c) => !t[c]?.length);
    try {
      mic = await openMic((x, sr) => take?.(features(x, sr)));
      this.onState('training');
      for (const cmd of todo) {
        t[cmd] = [];
        for (let n = 1; n <= KWS_REPEATS; n++) {
          take = null;
          const said = prompt(cmd, n, KWS_REPEATS);
          if (said?.then) {
            await said;
            await new Promise((r) => setTimeout(r, PROMPT_SETTLE_MS));
          }
          t[cmd].push(
            await new Promise((resolve, reject) => {
              take = resolve;
              this.cancelTraining = () => reject(new Error('cancelled'));
            }),
          );
        }
      }
    } finally {
      take = null;
      this.cancelTraining = null;
      this.busy = false;
      mic?.close();
    }
    this.spotter = new Spotter(t);
    this.store?.setItem('mu-kws', JSON.stringify(this.spotter.toJSON()));
    return this.spotter.selfCheck();
  }

  // Commands a saved training lacks (empty if none is saved, or it's complete).
  get missing() {
    const have = Object.keys(this.spotter.templates).filter((c) => this.spotter.templates[c]?.length);
    return have.length ? KWS_COMMANDS.filter((c) => !have.includes(c)) : [];
  }

  forget() {
    this.store?.removeItem('mu-kws');
    this.spotter = new Spotter();
  }

  stop() {
    this.on = false;
    this.rec?.stop();
    this.rec = null;
    this.mic?.close();
    this.mic = null;
    this.onState('off');
  }
}
