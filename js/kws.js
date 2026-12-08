// Voice commands that run entirely in the page: you say each command a few
// times to train it, the page keeps a compact acoustic fingerprint of each
// recording (MFCC features, not audio), and new speech is matched against
// them with dynamic time warping. No model to download, no server, works in
// any browser that can open the microphone, including phone browsers that
// have no on-device speech recognition.
//
// It is speaker-dependent on purpose: it learns the wearer's way of saying a
// handful of words. It does not identify anyone; it only answers "which of
// these commands, or none".

// "recent" (what was that?) came later: a training saved before it is topped
// up with just that word (Listener.train, missingOnly).
export const KWS_COMMANDS = ['flag', 'status', 'mute', 'speak', 'recent'];
export const KWS_REPEATS = 3;

const HOP_MS = 10;
const WIN_MS = 25;
const N_MEL = 26;
const N_CEP = 12; // c1..c12; c0 (loudness) is left out
const F_LO = 100;
const F_HI = 4000;

// ---------------------------------------------------------------- features

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    const wr = Math.cos(a);
    const wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const p = i + k;
        const q = p + len / 2;
        const tr = re[q] * cr - im[q] * ci;
        const ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr;
        im[q] = im[p] - ti;
        re[p] += tr;
        im[p] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

const mel = (f) => 2595 * Math.log10(1 + f / 700);
const unmel = (m) => 700 * (10 ** (m / 2595) - 1);

const banks = new Map();
function setup(sr) {
  if (banks.has(sr)) return banks.get(sr);
  const win = Math.round((sr * WIN_MS) / 1000);
  let nfft = 1;
  while (nfft < win) nfft <<= 1;
  const hi = Math.min(F_HI, sr / 2);
  const pts = [];
  for (let i = 0; i < N_MEL + 2; i++) pts.push(unmel(mel(F_LO) + ((mel(hi) - mel(F_LO)) * i) / (N_MEL + 1)));
  const bin = pts.map((f) => (f * nfft) / sr);
  const filters = [];
  for (let m = 1; m <= N_MEL; m++) {
    const w = new Float32Array(nfft / 2 + 1);
    for (let k = 0; k <= nfft / 2; k++) {
      if (k > bin[m - 1] && k <= bin[m]) w[k] = (k - bin[m - 1]) / (bin[m] - bin[m - 1]);
      else if (k > bin[m] && k < bin[m + 1]) w[k] = (bin[m + 1] - k) / (bin[m + 1] - bin[m]);
    }
    filters.push(w);
  }
  const hamming = Float32Array.from({ length: win }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (win - 1)));
  const dct = [];
  for (let c = 1; c <= N_CEP; c++) dct.push(Float32Array.from({ length: N_MEL }, (_, m) => Math.cos((Math.PI * c * (m + 0.5)) / N_MEL)));
  const s = { win, hop: Math.round((sr * HOP_MS) / 1000), nfft, filters, hamming, dct };
  banks.set(sr, s);
  return s;
}

// MFCCs with deltas, normalised per utterance (mean 0, variance 1 per
// dimension) so the microphone and the room matter less. Returns frames of
// 2 * N_CEP numbers.
export function features(samples, sr) {
  const { win, hop, nfft, filters, hamming, dct } = setup(sr);
  const cep = [];
  const re = new Float32Array(nfft);
  const im = new Float32Array(nfft);
  const logmel = new Float32Array(N_MEL);
  for (let start = 0; start + win <= samples.length; start += hop) {
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < win; i++) {
      const prev = start + i > 0 ? samples[start + i - 1] : 0;
      re[i] = (samples[start + i] - 0.97 * prev) * hamming[i];
    }
    fft(re, im);
    for (let m = 0; m < N_MEL; m++) {
      let e = 0;
      const w = filters[m];
      for (let k = 0; k <= nfft / 2; k++) if (w[k]) e += w[k] * (re[k] * re[k] + im[k] * im[k]);
      logmel[m] = Math.log(e + 1e-10);
    }
    cep.push(dct.map((d) => d.reduce((a, v, m) => a + v * logmel[m], 0)));
  }
  const n = cep.length;
  const out = cep.map((c, t) => {
    const d = new Array(N_CEP);
    for (let k = 0; k < N_CEP; k++) {
      const a = cep[Math.min(n - 1, t + 1)][k] - cep[Math.max(0, t - 1)][k];
      const b = cep[Math.min(n - 1, t + 2)][k] - cep[Math.max(0, t - 2)][k];
      d[k] = (a + 2 * b) / 10;
    }
    return [...c, ...d];
  });
  const dims = 2 * N_CEP;
  for (let k = 0; k < dims; k++) {
    let mu = 0;
    for (const f of out) mu += f[k];
    mu /= n || 1;
    let v = 0;
    for (const f of out) v += (f[k] - mu) ** 2;
    const sd = Math.sqrt(v / (n || 1)) || 1;
    for (const f of out) f[k] = (f[k] - mu) / sd;
  }
  return out.map((f) => Float32Array.from(f));
}

// Average distance along the best time alignment of two feature sequences.
export function dtw(a, b) {
  const n = a.length;
  const m = b.length;
  if (!n || !m) return Infinity;
  const band = Math.max(Math.abs(n - m), Math.ceil(0.4 * Math.max(n, m)));
  const dims = a[0].length;
  let prev = new Float64Array(m + 1).fill(Infinity);
  let cur = new Float64Array(m + 1);
  prev[0] = 0;
  for (let i = 1; i <= n; i++) {
    cur.fill(Infinity);
    const j0 = Math.max(1, Math.round((i * m) / n) - band);
    const j1 = Math.min(m, Math.round((i * m) / n) + band);
    for (let j = j0; j <= j1; j++) {
      let d = 0;
      const x = a[i - 1];
      const y = b[j - 1];
      for (let k = 0; k < dims; k++) d += (x[k] - y[k]) ** 2;
      d = Math.sqrt(d);
      cur[j] = d + Math.min(prev[j], cur[j - 1], prev[j - 1]);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[m] / (n + m);
}

// ---------------------------------------------------------------- matching

export class Spotter {
  // templates: { flag: [features, ...], status: [...], ... }
  constructor(templates = {}, { maxCost = 3.0, minRatio = 1.22 } = {}) {
    this.templates = templates;
    this.maxCost = maxCost;
    this.minRatio = minRatio;
  }

  get trained() {
    return KWS_COMMANDS.every((c) => (this.templates[c] || []).length >= 1);
  }

  // { cmd, cost, ratio } for the best command, cmd null if nothing is close
  // enough or two commands are too alike to tell apart.
  match(feat) {
    const best = Object.entries(this.templates)
      .map(([cmd, ts]) => ({ cmd, cost: Math.min(...ts.map((t) => dtw(feat, t))) }))
      .sort((x, y) => x.cost - y.cost);
    if (!best.length) return { cmd: null, cost: Infinity, ratio: 0 };
    const ratio = best[1] ? best[1].cost / best[0].cost : Infinity;
    const ok = best[0].cost <= this.maxCost && ratio >= this.minRatio;
    return { cmd: ok ? best[0].cmd : null, cost: best[0].cost, ratio };
  }

  // Leave-one-out: how many recordings are matched to their own command by
  // the rest. { ok, of }.
  selfCheck() {
    let ok = 0;
    let of = 0;
    for (const [cmd, ts] of Object.entries(this.templates)) {
      ts.forEach((f, i) => {
        const rest = Object.fromEntries(Object.entries(this.templates).map(([c, x]) => [c, c === cmd ? x.filter((_, j) => j !== i) : x]));
        of++;
        if (new Spotter(rest, this).match(f).cmd === cmd) ok++;
      });
    }
    return { ok, of };
  }

  toJSON() {
    const round = (f) => Array.from(f, (v) => Math.round(v * 100) / 100);
    return Object.fromEntries(Object.entries(this.templates).map(([c, ts]) => [c, ts.map((t) => t.map(round))]));
  }

  static fromJSON(o) {
    const t = {};
    for (const [c, ts] of Object.entries(o || {})) t[c] = ts.map((s) => s.map((f) => Float32Array.from(f)));
    return new Spotter(t);
  }
}

// ---------------------------------------------------------------- segmenting

// Cuts a stream of samples into utterances: speech starts when the level is
// well above the background for a few hops and ends after a short silence.
export class Segmenter {
  constructor(sr, onUtterance) {
    this.sr = sr;
    this.hop = Math.round((sr * HOP_MS) / 1000);
    this.on = onUtterance;
    this.buf = []; // recent hops (pre-roll and the current utterance)
    this.pending = new Float32Array(0);
    this.floor = null;
    this.seen = 0;
    this.loud = 0;
    this.quiet = 0;
    this.inSpeech = false;
    this.level = null;
  }

  push(chunk) {
    const all = new Float32Array(this.pending.length + chunk.length);
    all.set(this.pending);
    all.set(chunk, this.pending.length);
    let i = 0;
    for (; i + this.hop <= all.length; i += this.hop) this.step(all.slice(i, i + this.hop));
    this.pending = all.slice(i);
  }

  step(h) {
    let e = 0;
    for (const v of h) e += v * v;
    const raw = 10 * Math.log10(e / h.length + 1e-12);
    // Smoothed level, so noise that flickers hop to hop doesn't look like speech.
    const db = (this.level = this.level == null ? raw : this.level * 0.6 + raw * 0.4);
    this.seen++;
    if (this.floor == null) this.floor = db;
    if (!this.inSpeech) {
      // Track the background: fall quickly, rise slowly.
      this.floor += (db - this.floor) * (db < this.floor ? 0.2 : 0.01);
      this.buf.push(h);
      if (this.buf.length > 15) this.buf.shift(); // 150 ms pre-roll
      this.loud = db > this.floor + 12 && this.seen > 20 ? this.loud + 1 : 0;
      if (this.loud >= 3) {
        this.inSpeech = true;
        this.quiet = 0;
      }
      return;
    }
    this.buf.push(h);
    this.quiet = db < this.floor + 6 ? this.quiet + 1 : 0;
    const len = this.buf.length * HOP_MS;
    if (this.quiet >= 30 || len > 2000) {
      const hops = this.buf.slice(0, this.buf.length - Math.max(0, this.quiet - 8));
      this.buf = [];
      this.inSpeech = false;
      this.loud = 0;
      const ms = hops.length * HOP_MS;
      if (ms >= 250 && ms <= 2000) {
        const out = new Float32Array(hops.length * this.hop);
        hops.forEach((x, k) => out.set(x, k * this.hop));
        this.on(out);
      }
    }
  }
}

// ---------------------------------------------------------------- microphone

const WORKLET = `registerProcessor('mu-tap', class extends AudioWorkletProcessor {
  process(inputs) { const c = inputs[0] && inputs[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; }
});`;

// Opens the microphone and calls onUtterance(samples, sampleRate) for each
// thing said. Audio is processed here and dropped; nothing is recorded.
export async function openMic(onUtterance) {
  // The audio context is made first, while the tap that asked for it still
  // counts as a user gesture (iOS keeps it suspended otherwise).
  const ctx = new AudioContext();
  const resumed = ctx.resume().catch(() => {});
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const src = ctx.createMediaStreamSource(stream);
    const tap = new AudioWorkletNode(ctx, 'mu-tap');
    const seg = new Segmenter(ctx.sampleRate, (s) => onUtterance(s, ctx.sampleRate));
    tap.port.onmessage = (e) => seg.push(e.data);
    src.connect(tap);
    tap.connect(ctx.destination); // pulls the worklet; it writes nothing, so this is silent
    // Don't hang if the browser never resumes it; try once more, then go on.
    await Promise.race([resumed, new Promise((r) => setTimeout(r, 500))]);
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return {
      sampleRate: ctx.sampleRate,
      close() {
        tap.port.onmessage = null;
        stream.getTracks().forEach((t) => t.stop());
        ctx.close();
      },
    };
  } catch (e) {
    // Never leave the microphone open after a failure.
    stream?.getTracks().forEach((t) => t.stop());
    ctx.close().catch(() => {});
    throw e;
  }
}
