// Voice: spoken callouts and spoken commands, both kept on the device.
//
// Callouts use only voices the browser marks localService (synthesised on the
// device). If there is none, the unit stays silent rather than use a network
// voice that would send the text away.
//
// Commands use the Web Speech API only with processLocally = true, after the
// browser confirms on-device recognition for the language. Browsers without it
// (in Dec 2026: Chrome on Android, Safari on iOS) would stream the microphone
// to a server, so there the unit says so and does not listen at all.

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
  return { text: `${what}, ${where}`, key: `${t.kind}:${where}` };
}

export class Voice {
  constructor(synth = globalThis.speechSynthesis) {
    this.synth = synth;
    this.on = false;
    this.last = new Map(); // key -> when it was last said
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
  say(text, { key = text, gap = 8000, force = false } = {}) {
    if (!this.synth || (!this.on && !force)) return false;
    const voice = this.voice;
    if (!voice) return false;
    const now = performance.now();
    if (!force && (this.synth.speaking || now - (this.last.get(key) ?? -Infinity) < gap)) return false;
    if (force) this.synth.cancel();
    this.last.set(key, now);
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
];
export function parseCommand(text) {
  const t = text.toLowerCase().replace(/[^a-z ]/g, ' ').trim().replace(/\s+/g, ' ');
  const words = t.split(' ').filter(Boolean);
  if (!(words[0] === 'unit' || words.length <= 3)) return null;
  for (const [name, re] of COMMANDS) if (re.test(t)) return name;
  return null;
}

export class Listener {
  constructor(lang, onCommand, onState) {
    this.lang = lang;
    this.onCommand = onCommand;
    this.onState = onState;
    this.rec = null;
    this.on = false;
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

  // Call from a key press or tap: installing the language pack needs one.
  async start() {
    let s = await this.status();
    if (s === 'downloadable') {
      this.onState('installing');
      const ok = await globalThis.SpeechRecognition.install({ langs: [this.lang], processLocally: true }).catch(() => false);
      s = ok ? await this.status() : 'unavailable';
    }
    if (s !== 'available') return s;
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
      if (this.on) setTimeout(() => this.on && this.rec === rec && rec.start(), 250);
    };
    this.rec = rec;
    this.on = true;
    rec.start();
    this.onState('listening');
    return 'listening';
  }

  stop() {
    this.on = false;
    this.rec?.stop();
    this.rec = null;
    this.onState('off');
  }
}
