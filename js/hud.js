// Canvas overlay: corner brackets, label cards, markers and the centre reticle.

import { padBox } from './plates.js';

const MONO = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

const THEMES = {
  white: {
    fill: 'rgba(12,12,14,0.82)', line: 'rgba(255,255,255,0.55)', title: '#ffffff',
    key: '#8d8d8d', val: '#e6e6e6', mark: 'rgba(255,255,255,0.9)',
  },
  green: {
    fill: 'rgba(14,34,20,0.58)', line: 'rgba(120,225,150,0.55)', title: '#94e6aa',
    key: '#6fae80', val: '#cdeed6', mark: 'rgba(120,225,150,0.9)',
  },
  sky: {
    fill: 'rgba(14,20,30,0.58)', line: 'rgba(175,205,235,0.55)', title: '#d2e6ff',
    key: '#86a0bb', val: '#dfeaf6', mark: 'rgba(175,205,235,0.9)',
  },
  red: {
    fill: 'rgba(22,6,6,0.86)', line: 'rgba(255,62,50,0.9)', title: '#ff4b3e',
    key: '#b4716b', val: '#f3dad7', mark: '#ff3b30',
  },
};

// Holographic style: an original cyan/ice palette. Same four roles as above:
// white = neutral objects, green = nature, sky = sky cues, red = host / operator
// (amber here, so it still stands out against the cyan).
const HOLO = {
  white: {
    fill: 'rgba(2,22,32,0.62)', line: 'rgba(90,220,255,0.75)', title: '#bff4ff',
    key: '#5fb5cc', val: '#e2fbff', mark: 'rgba(110,228,255,0.95)',
  },
  green: {
    fill: 'rgba(2,28,26,0.55)', line: 'rgba(90,255,205,0.6)', title: '#9effdc',
    key: '#56b89a', val: '#dcfff3', mark: 'rgba(110,255,210,0.9)',
  },
  sky: {
    fill: 'rgba(4,16,34,0.55)', line: 'rgba(150,190,255,0.6)', title: '#cfe0ff',
    key: '#7c97c4', val: '#e6eeff', mark: 'rgba(160,200,255,0.9)',
  },
  red: {
    fill: 'rgba(30,18,2,0.66)', line: 'rgba(255,190,80,0.85)', title: '#ffcc66',
    key: '#c7955a', val: '#fff0d6', mark: '#ffbe50',
  },
};
// Visor style: made for glasses, where black is see-through and anything lit
// floats over the world. No boxes or fills at all: thin glowing lines, rings
// and floating type. Alerts (host, operator, a car closing in) turn orange.
const VISOR = {
  white: {
    fill: 'rgba(0,0,0,0)', line: 'rgba(140,235,255,0.7)', title: '#dffbff',
    key: '#74c8de', val: '#f0fdff', mark: 'rgba(150,240,255,0.95)',
  },
  green: {
    fill: 'rgba(0,0,0,0)', line: 'rgba(120,255,210,0.6)', title: '#b4ffe6',
    key: '#5cc4a2', val: '#e6fff6', mark: 'rgba(130,255,215,0.9)',
  },
  sky: {
    fill: 'rgba(0,0,0,0)', line: 'rgba(160,200,255,0.6)', title: '#dbe7ff',
    key: '#86a2d0', val: '#eef3ff', mark: 'rgba(170,205,255,0.9)',
  },
  red: {
    fill: 'rgba(0,0,0,0)', line: 'rgba(255,150,60,0.9)', title: '#ffb066',
    key: '#d99055', val: '#fff1e2', mark: '#ff9a3c',
  },
};
const STYLES = {
  unit: { themes: THEMES, accent: '#ff3b30' },
  holo: { themes: HOLO, accent: '#4fd8ff' },
  visor: { themes: VISOR, accent: '#8ff0ff' },
};
const VISOR_POWER_MS = 1400; // the rings draw themselves in when the camera starts
const TAU = Math.PI * 2;
const PAD = 6;
const TITLE_H = 13;
const LINE_H = 11;
const KEY_W = 8; // characters
const TYPE_RATE = 0.16; // characters per millisecond for the typewriter reveal

const pad3 = (n) => String(n).padStart(3, '0');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Hud {
  constructor(canvas, video) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.video = video;
    this.safeTop = 0;
    this.safeBottom = 0;
    this.scale = 1;
    // Glasses-mode registration: how the camera's picture maps onto what your
    // eye sees through the reflector. zoom about the screen centre, then shift
    // by dx, dy (fractions of the screen). See calibrate keys in main.js.
    this.calib = { zoom: 1, dx: 0, dy: 0 };
    this.calibrating = false;
    this.calibTouch = false; // started by touch: show touch instructions
    this.listening = false; // draws the MIC light
    this.glass = false; // glasses mode: brighter keys, no dark card fills
    // Panel layout (?panel): a bearing strip and a list instead of boxes on
    // things. For a camera that doesn't turn with your eyes (Phase 1: phone on
    // the chest), where world-anchored boxes wouldn't line up anyway.
    this.panel = false;
    this.rect = null; // glasses mode: {x?, y?, w, h} patch to draw in (see config hudrect)
    this.R = { x: 0, y: 0, w: 0, h: 0 }; // that patch in CSS px, or the whole screen
    this.setStyle('unit');
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const r = this.c.getBoundingClientRect();
    this.R = this.patch(r.width, r.height);
    // Everything is drawn in logical units; scale > 1 makes it all bigger.
    this.W = this.R.w / this.scale;
    this.H = this.R.h / this.scale;
    this.c.width = Math.round(r.width * dpr);
    this.c.height = Math.round(r.height * dpr);
    this.dpr = dpr;
    this.ctx.setTransform(dpr * this.scale, 0, 0, dpr * this.scale, this.R.x * dpr, this.R.y * dpr);
    this.ctx.font = `8px ${MONO}`;
    this.cw = this.ctx.measureText('M').width;
    this.ctx.font = `bold 9px ${MONO}`;
    this.cwTitle = this.ctx.measureText('M').width;
  }

  // The rectangle the HUD draws in, in CSS px: the whole screen, or in glasses
  // mode the patch given by hudrect (fractions if <= 1, else px; no x, y = centred).
  patch(sw, sh) {
    const q = this.glass && this.rect;
    if (!q) return { x: 0, y: 0, w: sw, h: sh };
    const px = (v, full) => (v <= 1 ? v * full : v);
    const w = Math.min(px(q.w, sw), sw);
    const h = Math.min(px(q.h, sh), sh);
    const x = q.cx != null ? clamp(q.cx - w / 2, 0, sw - w) : q.x == null ? (sw - w) / 2 : Math.min(px(q.x, sw), sw - w);
    const y = q.cy != null ? clamp(q.cy - h / 2, 0, sh - h) : q.y == null ? (sh - h) / 2 : Math.min(px(q.y, sh), sh - h);
    return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
  }

  // Area not covered by the top bar / bottom panel, in CSS px.
  setSafe(top, bottom) {
    // Inside a lens patch the bars are hidden, so the whole patch is free.
    const patch = this.glass && this.rect;
    this.safeTop = patch ? 0 : top / this.scale;
    this.safeBottom = patch ? 0 : bottom / this.scale;
  }

  // 'unit': the red/black surveillance look. 'holo': cyan holographic.
  // 'visor': no boxes, rings and floating type (the glasses default).
  setStyle(name) {
    this.style = STYLES[name] ? name : 'unit';
    this.t0 = null; // visor power-up starts again
    this.T = STYLES[this.style].themes;
    this.accent = STYLES[this.style].accent;
  }

  setGlasses(on, scale) {
    this.glass = on;
    this.scale = on ? scale : 1;
    this.resize();
  }

  // Normalised video coords -> screen coords, matching object-fit: cover.
  mapper() {
    const vw = this.video.videoWidth || 9;
    const vh = this.video.videoHeight || 16;
    const s = Math.max(this.W / vw, this.H / vh);
    const dw = vw * s;
    const dh = vh * s;
    const ox = (this.W - dw) / 2;
    const oy = (this.H - dh) / 2;
    if (!this.glass) return (nx, ny) => [ox + nx * dw, oy + ny * dh];
    const { zoom, dx, dy } = this.calib;
    const cx = this.W / 2;
    const cy = this.H / 2;
    return (nx, ny) => [cx + (ox + nx * dw - cx) * zoom + dx * this.W, cy + (oy + ny * dh - cy) * zoom + dy * this.H];
  }

  // The on-screen part of the video, in normalised video coords.
  visibleRegion() {
    const vw = this.video.videoWidth || 9;
    const vh = this.video.videoHeight || 16;
    const s = Math.max(this.W / vw, this.H / vh);
    const dw = vw * s;
    const dh = vh * s;
    const ox = (this.W - dw) / 2;
    const oy = (this.H - dh) / 2;
    return {
      x0: clamp(-ox / dw, 0, 1),
      x1: clamp((this.W - ox) / dw, 0, 1),
      y0: clamp((this.safeTop - oy) / dh, 0, 1),
      y1: clamp((this.H - this.safeBottom - oy) / dh, 0, 1),
    };
  }

  draw(st, now, dt) {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.c.width, this.c.height);
    ctx.restore();
    if (this.glass && this.patchGrid) return this.grid();
    const clip = this.glass && this.rect;
    if (clip) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, this.W, this.H);
      ctx.clip();
    }
    const map = this.mapper();
    const cards = [];
    const list = []; // panel layout entries
    const k = 1 - Math.exp(-dt * 14);

    for (const t of st.tracks) {
      for (let i = 0; i < 4; i++) t.disp[i] += (t.box[i] - t.disp[i]) * k;
      const [rx, ry] = st.reproject ? st.reproject(t.rot) : [0, 0];
      const [x0, y0] = map(t.disp[0] + rx, t.disp[1] + ry);
      const [x1, y1] = map(t.disp[0] + rx + t.disp[2], t.disp[1] + ry + t.disp[3]);
      t.screen = [x0, y0, x1, y1];
      const grace = Math.max(250, (st.interval || 66) * 1.5);
      const alpha = clamp(1 - (now - t.seen - grace) / 600, 0, 1);
      if (alpha <= 0) continue;
      const card = describeTrack(t, st.host, now);
      const th = this.T[card.theme];
      if (this.panel) {
        if (t.id != null || t.hits >= 2) {
          const nx = t.disp[0] + rx + t.disp[2] / 2;
          list.push({ theme: card.theme, title: card.title, extra: panelExtra(t, card), nx, alpha, size: t.disp[2] * t.disp[3], moving: t.moving, vx: t.vx });
        }
        continue;
      }
      ctx.globalAlpha = alpha;
      if (this.style === 'visor') {
        this.visorTarget(x0, y0, x1, y1, th.mark, t, now);
      } else if (this.style === 'holo') {
        this.holoTarget(x0, y0, x1, y1, th.mark, t.id == null, now, t.born);
      } else {
        this.brackets(x0, y0, x1, y1, th.mark, t.id == null);
        if (card.theme === 'red') this.reticle((x0 + x1) / 2, (y0 + y1) / 2, this.accent);
        else this.plus((x0 + x1) / 2, (y0 + y1) / 2, this.accent);
      }
      if (t.id != null || t.hits >= 2) cards.push({ ...card, alpha, mode: 'box', ax: x0, ay: y0, bx: x1, by: y1 });
    }

    // Plate masks: solid, drawn under the cards, never anything inside them.
    for (const p of st.plates || []) {
      for (let i = 0; i < 4; i++) p.disp[i] += (p.box[i] - p.disp[i]) * k;
      // Masks follow head turns too, so a plate can't slide out from under one.
      // Fail-safe: the mask covers both where the plate was detected and
      // where the gyro says it is now, so a wrongly mapped gyro (or one that
      // drifts) can only make the mask bigger, never move it off the plate.
      const [rx, ry] = st.reproject ? st.reproject(p.rot) : [0, 0];
      const [bx, by, bw, bh] = padBox(p.disp);
      const [x0, y0] = map(bx + Math.min(0, rx), by + Math.min(0, ry));
      const [x1, y1] = map(bx + bw + Math.max(0, rx), by + bh + Math.max(0, ry));
      p.screen = [x0, y0, x1, y1];
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000';
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.strokeStyle = this.accent;
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1);
      if (x1 - x0 > 40 && y1 - y0 > 9) {
        ctx.fillStyle = this.accent;
        ctx.font = `bold 8px ${MONO}`;
        ctx.textBaseline = 'middle';
        ctx.fillText('MASKED', x0 + 4, (y0 + y1) / 2);
      }
    }

    for (const cue of st.cues) {
      if (cue.alpha <= 0) continue;
      if (this.panel) {
        list.push({ theme: cue.theme, title: cue.title, extra: '', nx: cue.x, alpha: cue.alpha, size: -1, cue: true });
        continue;
      }
      const [px, py] = map(cue.x, cue.y);
      ctx.globalAlpha = cue.alpha;
      if (cue.marker === 'reticle') this.reticle(px, py, this.T[cue.theme].mark);
      else this.diamond(px, py, this.T[cue.theme].mark);
      cards.push({ ...cue, mode: cue.leader ? 'leader' : 'point', ax: px, ay: py });
    }

    // Cards anchored to the centre reticle (cabin scan).
    const cx = this.W / 2;
    const cy = (this.safeTop + this.H - this.safeBottom) / 2;
    for (const hc of st.centre) cards.push({ ...hc, mode: 'leader', ax: cx, ay: cy });

    // Keep cards off the centre core and its DET readout (holo look), which
    // matters most in a small lens patch where everything is close together.
    this.t0 ??= now;
    const avoid = this.panel
      ? [this.panelList(list, st.fov, now)]
      : this.style === 'holo' ? [{ x: cx - 75, y: cy - 40, w: 115, h: 80 }]
      : this.style === 'visor' ? this.visorKeepClear(cx, cy) : [];
    this.layout(cards, avoid);
    this.lastCards = cards; // for tests
    for (const c of cards) this.card(c, now);

    ctx.globalAlpha = 1;
    if (this.calibrating) this.calibFrame(map);
    if (this.panel) {
      // No core in the panel layout: the list needs the room. A small centre
      // mark still shows where the camera points.
      ctx.globalAlpha = 0.7;
      if (this.style === 'visor') this.visorPip(cx, cy, now);
      else this.plus(cx, cy, this.accent);
      ctx.globalAlpha = 1;
    } else if (this.style === 'visor') this.visorFrame(cx, cy, now, st);
    else if (this.style === 'holo') this.core(cx, cy, now, st.gauges);
    else this.crosshair(cx, cy);
    if (this.listening) {
      // Listening light: on whenever the microphone is in use.
      ctx.globalAlpha = 0.6 + 0.4 * Math.sin(now / 300);
      ctx.fillStyle = this.accent;
      ctx.font = `bold 8px ${MONO}`;
      ctx.textBaseline = 'bottom';
      ctx.fillText('\u25CF MIC // ON-DEVICE', 6, this.H - this.safeBottom - 6);
      if (this.style === 'visor') {
        // A small voice meter beside it: five bars breathing.
        const bx = 6 + 18 * this.cw;
        for (let i = 0; i < 5; i++) {
          const h = 3 + 5 * Math.abs(Math.sin(now / 180 + i * 1.3));
          ctx.fillRect(bx + i * 4, this.H - this.safeBottom - 9 - h / 2, 2, h);
        }
      }
      ctx.globalAlpha = 1;
    }
    if (clip) ctx.restore();
  }

  // Panel layout: a strip across the top showing the camera's view left to
  // right with a mark for each thing, then one line per thing: bearing from
  // the camera's axis, title, status. Biggest (nearest) first; host and
  // operator last. Returns the rectangle it used, for the card layout to avoid.
  panelList(list, fov, now) {
    const ctx = this.ctx;
    const hfov = (fov && fov[0]) || 65;
    const x0 = 6;
    const x1 = this.W - 6;
    const top = this.safeTop + 4;
    const sy = top + 7; // strip baseline
    const line = this.T.white.line;
    const visor = this.style === 'visor';
    // Visor: the strip bends down at its ends, like the rim of a helmet.
    const sag = visor ? (x) => 5 * ((x - (x0 + x1) / 2) / ((x1 - x0) / 2)) ** 2 : () => 0;
    ctx.globalAlpha = 1;
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    if (visor) {
      ctx.shadowColor = this.accent;
      ctx.shadowBlur = 6;
    }
    ctx.beginPath();
    ctx.moveTo(x0, sy + 0.5 + sag(x0));
    for (let i = 1; i <= 24; i++) {
      const x = x0 + (i / 24) * (x1 - x0);
      ctx.lineTo(x, sy + 0.5 + sag(x));
    }
    for (const f of [0, 0.25, 0.5, 0.75, 1]) {
      const x = Math.round(x0 + f * (x1 - x0)) + 0.5;
      const h = f === 0.5 ? 6 : 3;
      ctx.moveTo(x, sy - h + sag(x));
      ctx.lineTo(x, sy + h + sag(x));
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    const marks = [];
    for (const e of list) {
      const x = x0 + clamp(e.nx, 0, 1) * (x1 - x0);
      const y = sy + sag(x);
      const th = this.T[e.theme];
      ctx.globalAlpha = e.alpha;
      ctx.fillStyle = th.mark;
      ctx.beginPath();
      if (e.cue) {
        ctx.moveTo(x, y - 4); ctx.lineTo(x + 3, y); ctx.lineTo(x, y + 4); ctx.lineTo(x - 3, y);
      } else {
        ctx.moveTo(x - 3, y - 6); ctx.lineTo(x + 3, y - 6); ctx.lineTo(x, y - 1);
      }
      ctx.fill();
      if (e.moving) {
        const d = e.vx >= 0 ? 1 : -1;
        ctx.fillRect(Math.min(x, x + d * 6), y + 2, 6, 1);
      }
      marks.push(Math.round(x));
    }

    list.sort((a, b) => (a.theme === 'red') - (b.theme === 'red') || b.size - a.size);
    const ly = sy + (visor ? 15 : 10);
    const maxRows = Math.max(1, Math.floor((this.H - this.safeBottom - 16 - ly) / (LINE_H + 1)));
    const chars = Math.max(8, Math.floor((x1 - x0 - 8) / this.cw));
    const rows = list.length > maxRows ? list.slice(0, maxRows - 1) : list;
    const out = rows.map((e) => {
      const b = (e.nx - 0.5) * hfov;
      const bearing = Math.abs(b) < 2 ? 'AHEAD' : `${Math.round(Math.abs(b))}°${b < 0 ? 'L' : 'R'}`;
      const text = `${bearing.padStart(5)} ${e.title}${e.extra ? ` · ${e.extra}` : ''}`;
      return { theme: e.theme, alpha: e.alpha, bearing: b, text: text.length > chars ? `${text.slice(0, chars - 1)}…` : text };
    });
    if (rows.length < list.length) out.push({ theme: 'white', alpha: 1, bearing: null, text: `  +${list.length - rows.length} MORE` });
    const h = out.length * (LINE_H + 1) + 6;
    const w = Math.ceil(Math.max(0, ...out.map((r) => r.text.length)) * this.cw + 10);
    if (out.length && !this.glass) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = this.T.white.fill;
      ctx.fillRect(x0, ly - 3, w, h);
    }
    ctx.font = `8px ${MONO}`;
    ctx.textBaseline = 'top';
    out.forEach((r, i) => {
      ctx.globalAlpha = r.alpha;
      ctx.fillStyle = r.theme === 'white' ? this.T.white.val : this.T[r.theme].title;
      if (visor) {
        ctx.shadowColor = this.T[r.theme].mark;
        ctx.shadowBlur = 5;
      }
      ctx.fillText(r.text, x0 + 4, ly + i * (LINE_H + 1));
    });
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
    this.lastPanel = { rows: out, marks }; // for tests
    return { x: x0, y: top - 4, w: Math.max(w, x1 - x0), h: ly - top + 4 + h };
  }

  layout(cards, avoid = []) {
    const top = this.safeTop + 4;
    const bot = this.H - this.safeBottom - 4;
    for (const c of cards) {
      const chars = Math.max(c.title.length * (this.cwTitle / this.cw), ...c.rows.map((r) => KEY_W + r[1].length));
      c.w = Math.ceil(PAD * 2 + chars * this.cw);
      c.h = PAD * 2 + TITLE_H + c.rows.length * LINE_H;
      if (c.mode === 'box') {
        c.x = c.ax;
        c.y = c.ay - c.h - 4;
        if (c.y < top) c.y = c.by + 4;
      } else if (c.mode === 'leader') {
        c.x = c.ax + 22;
        c.y = c.ay - c.h - 22;
      } else {
        c.x = c.ax + 8;
        c.y = c.ay - c.h - 8;
      }
      c.x = clamp(c.x, 4, this.W - c.w - 4);
      c.y = clamp(c.y, top, Math.max(top, bot - c.h));
    }
    // Place cards top to bottom. A card that overlaps one already placed
    // moves to the nearest free spot above or below it that stays on screen;
    // if there's none (a small lens patch), it shrinks to its title line and
    // tries again; failing that it keeps its place and overlaps.
    cards.sort((a, b) => a.y - b.y);
    const placed = [...avoid];
    const hits = (c, x, y) => placed.some((o) => x < o.x + o.w && o.x < x + c.w && y < o.y + o.h && o.y < y + c.h);
    const free = (c) => {
      if (!hits(c, c.x, c.y)) return true;
      const spots = placed
        .flatMap((o) => [[c.x, o.y + o.h + 3], [c.x, o.y - c.h - 3], [o.x + o.w + 3, c.y], [o.x - c.w - 3, c.y]])
        .filter(([x, y]) => x >= 4 && x + c.w <= this.W - 4 && y >= top && y + c.h <= bot && !hits(c, x, y));
      if (!spots.length) return false;
      const d = ([x, y]) => Math.hypot(x - c.x, y - c.y);
      [c.x, c.y] = spots.reduce((a, p) => (d(p) < d(a) ? p : a));
      return true;
    };
    for (const c of cards) {
      if (!free(c) && c.rows.length) {
        const keep = { rows: c.rows, w: c.w, h: c.h };
        c.rows = [];
        c.w = Math.ceil(PAD * 2 + c.title.length * this.cwTitle);
        c.h = PAD * 2 + TITLE_H;
        if (!free(c)) Object.assign(c, keep);
      }
      placed.push(c);
    }
  }

  card(c, now) {
    const ctx = this.ctx;
    const th = this.T[c.theme];
    const holo = this.style === 'holo';
    const visor = this.style === 'visor';
    ctx.globalAlpha = c.alpha ?? 1;

    if (visor) {
      this.visorCallout(c, th, now);
    } else if (c.mode === 'leader') {
      ctx.strokeStyle = th.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(c.ax, c.ay);
      ctx.lineTo(c.x, c.y + c.h);
      ctx.stroke();
    }

    if (visor) {
      // drawn above: no panel
    } else if (holo) {
      this.holoPanel(c, th);
    } else {
      ctx.fillStyle = this.glass ? '#000' : th.fill; // black is see-through on a reflector
      ctx.fillRect(c.x, c.y, c.w, c.h);
      ctx.strokeStyle = th.line;
      ctx.lineWidth = 0.75;
      ctx.strokeRect(c.x + 0.5, c.y + 0.5, c.w - 1, c.h - 1);
      if (c.theme === 'red') {
        ctx.fillStyle = this.accent;
        ctx.fillRect(c.x, c.y - 1, 16, 2);
      }
    }

    // Typewriter reveal: a fixed budget of characters since the card appeared.
    let budget = c.born != null ? Math.max(0, Math.floor((now - c.born) * TYPE_RATE)) : Infinity;
    let cursor = null;
    const take = (s) => {
      if (budget >= s.length) {
        budget -= s.length;
        return s;
      }
      const part = s.slice(0, Math.max(0, budget));
      budget = 0;
      return part;
    };

    ctx.textBaseline = 'top';
    ctx.font = `bold 9px ${MONO}`;
    ctx.fillStyle = th.title;
    const title = take(c.title);
    // Visor type floats on nothing: over a phone's video a dark halo keeps it
    // readable; on glasses (black is see-through) a glow in its own colour.
    const glow = (colour) => {
      if (!visor) return;
      ctx.shadowColor = this.glass ? colour : 'rgba(0,0,0,0.9)';
      ctx.shadowBlur = this.glass ? 5 : 3;
    };
    if (holo) {
      ctx.shadowColor = th.mark;
      ctx.shadowBlur = 6;
    }
    glow(th.mark);
    ctx.fillText(title, c.x + PAD, c.y + PAD);
    if (!visor) ctx.shadowBlur = 0;
    if (title.length < c.title.length) cursor = [c.x + PAD + title.length * this.cwTitle, c.y + PAD];

    ctx.font = `8px ${MONO}`;
    c.rows.forEach(([key, val], i) => {
      if (cursor || budget <= 0) return;
      const y = c.y + PAD + TITLE_H + i * LINE_H;
      const k = take(key);
      ctx.fillStyle = this.glass ? th.mark : th.key;
      ctx.fillText(k, c.x + PAD, y);
      if (k.length < key.length) {
        cursor = [c.x + PAD + k.length * this.cw, y];
        return;
      }
      const v = take(val);
      ctx.fillStyle = th.val;
      ctx.fillText(v, c.x + PAD + KEY_W * this.cw, y);
      if (v.length < val.length) cursor = [c.x + PAD + (KEY_W + v.length) * this.cw, y];
    });
    ctx.shadowBlur = 0;
    if (cursor && Math.floor(now / 120) % 2) {
      ctx.fillStyle = th.val;
      ctx.fillRect(cursor[0], cursor[1], this.cw * 0.8, 8);
    }
  }

  brackets(x0, y0, x1, y1, colour, pending) {
    const ctx = this.ctx;
    const L = clamp(Math.min(x1 - x0, y1 - y0) * 0.18, 6, 22);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(x0, y0 + L); ctx.lineTo(x0, y0); ctx.lineTo(x0 + L, y0);
    ctx.moveTo(x1 - L, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + L);
    ctx.moveTo(x1, y1 - L); ctx.lineTo(x1, y1); ctx.lineTo(x1 - L, y1);
    ctx.moveTo(x0 + L, y1); ctx.lineTo(x0, y1); ctx.lineTo(x0, y1 - L);
    ctx.stroke();
    if (pending) {
      const a = ctx.globalAlpha;
      ctx.globalAlpha = a * 0.3;
      ctx.setLineDash([2, 4]);
      ctx.lineWidth = 0.75;
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      ctx.setLineDash([]);
      ctx.globalAlpha = a;
    }
  }

  plus(x, y, colour) {
    const ctx = this.ctx;
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y);
    ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6);
    ctx.stroke();
  }

  reticle(x, y, colour) {
    const ctx = this.ctx;
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.moveTo(x - 11, y); ctx.lineTo(x - 3, y);
    ctx.moveTo(x + 3, y); ctx.lineTo(x + 11, y);
    ctx.moveTo(x, y - 11); ctx.lineTo(x, y - 3);
    ctx.moveTo(x, y + 3); ctx.lineTo(x, y + 11);
    ctx.stroke();
  }

  diamond(x, y, colour) {
    const ctx = this.ctx;
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y - 4); ctx.lineTo(x + 4, y); ctx.lineTo(x, y + 4); ctx.lineTo(x - 4, y);
    ctx.closePath();
    ctx.stroke();
  }

  // Calibration overlay: the camera's full picture as a frame with a grid, so
  // you can line it up with the real world, plus the key help.
  calibFrame(map) {
    const ctx = this.ctx;
    const [x0, y0] = map(0, 0);
    const [x1, y1] = map(1, 1);
    ctx.save();
    ctx.strokeStyle = this.accent;
    ctx.fillStyle = this.accent;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.9;
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    for (let i = 1; i < 4; i++) {
      const x = x0 + ((x1 - x0) * i) / 4;
      const y = y0 + ((y1 - y0) * i) / 4;
      ctx.moveTo(x, y0); ctx.lineTo(x, y1);
      ctx.moveTo(x0, y); ctx.lineTo(x1, y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.font = `bold 9px ${MONO}`;
    ctx.textBaseline = 'top';
    const { zoom, dx, dy } = this.calib;
    const narrow = this.W < 260;
    const t = this.calibTouch;
    const lines = narrow
      ? ['CALIBRATE', t ? 'DRAG MOVE' : 'ARROWS MOVE', t ? 'PINCH SIZE' : '+/- SIZE', t ? 'DBL-TAP DONE' : '0 RESET  C DONE', `Z ${zoom.toFixed(2)}`, `X ${dx.toFixed(2)} Y ${dy.toFixed(2)}`]
      : [
          'CALIBRATE // LINE THE GRID UP WITH THE WORLD',
          t ? 'DRAG MOVE  PINCH SIZE  DOUBLE-TAP DONE' : 'ARROWS MOVE  +/- SIZE  0 RESET  C DONE',
          `ZOOM ${zoom.toFixed(2)}  DX ${dx.toFixed(2)}  DY ${dy.toFixed(2)}`,
        ];
    lines.forEach((l, i) => ctx.fillText(l, narrow ? 4 : 8, this.safeTop + (narrow ? 4 : 8) + i * 12));
    // In a lens patch, outline the patch itself so you can centre the lens on it.
    if (this.rect) {
      ctx.globalAlpha = 0.9;
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(0.5, 0.5, this.W - 1, this.H - 1);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // Finding the lens patch: cells over the whole screen, each labelled with
  // its centre in CSS px. The one in the middle of the lens view is ?hudat=.
  grid() {
    const ctx = this.ctx;
    const dpr = this.dpr;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = this.c.getBoundingClientRect();
    const step = 40;
    ctx.strokeStyle = this.accent;
    ctx.fillStyle = this.accent;
    ctx.lineWidth = 1;
    ctx.font = `bold 9px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let y = 0; y < r.height; y += step) {
      for (let x = 0; x < r.width; x += step) {
        ctx.globalAlpha = 0.35;
        ctx.strokeRect(x + 0.5, y + 0.5, step - 1, step - 1);
        ctx.globalAlpha = 1;
        const cx = x + step / 2;
        const cy = y + step / 2;
        ctx.fillText(String(cx), cx, cy - 6);
        ctx.fillText(String(cy), cx, cy + 6);
      }
    }
    ctx.restore();
  }

  // ---- holographic style ----

  // Card with chamfered corners, a soft glow and a rule under the title.
  holoPanel(c, th) {
    const ctx = this.ctx;
    const k = 6;
    const { x, y, w, h } = c;
    ctx.beginPath();
    ctx.moveTo(x + k, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h - k);
    ctx.lineTo(x + w - k, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x, y + k);
    ctx.closePath();
    ctx.fillStyle = this.glass ? '#000' : th.fill;
    ctx.fill();
    ctx.strokeStyle = th.line;
    ctx.lineWidth = 1;
    ctx.shadowColor = th.mark;
    ctx.shadowBlur = 8;
    ctx.stroke();
    ctx.shadowBlur = 0;
    // Title rule and a bright tab on the cut corner.
    ctx.globalAlpha *= 0.6;
    ctx.beginPath();
    ctx.moveTo(x + PAD, y + PAD + TITLE_H - 2.5);
    ctx.lineTo(x + w - PAD, y + PAD + TITLE_H - 2.5);
    ctx.stroke();
    ctx.globalAlpha /= 0.6;
    ctx.fillStyle = th.mark;
    ctx.fillRect(x + k + 2, y - 1.5, 18, 2);
    ctx.fillRect(x + w - k - 8, y + h - 0.5, 6, 2);
  }

  // Target marker: rounded corners plus a segmented ring that turns.
  // Pending targets spin faster with a dashed ring.
  holoTarget(x0, y0, x1, y1, colour, pending, now, seed = 0) {
    const ctx = this.ctx;
    const w = x1 - x0;
    const h = y1 - y0;
    const r = clamp(Math.min(w, h) * 0.12, 4, 14);
    const L = clamp(Math.min(w, h) * 0.2, 8, 26);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.25;
    ctx.shadowColor = colour;
    ctx.shadowBlur = 6;
    ctx.beginPath();
    // Each corner: a short line, a quarter arc, a short line.
    ctx.moveTo(x0, y0 + L); ctx.arcTo(x0, y0, x0 + L, y0, r); ctx.lineTo(x0 + L, y0);
    ctx.moveTo(x1 - L, y0); ctx.arcTo(x1, y0, x1, y0 + L, r); ctx.lineTo(x1, y0 + L);
    ctx.moveTo(x1, y1 - L); ctx.arcTo(x1, y1, x1 - L, y1, r); ctx.lineTo(x1 - L, y1);
    ctx.moveTo(x0 + L, y1); ctx.arcTo(x0, y1, x0, y1 - L, r); ctx.lineTo(x0, y1 - L);
    ctx.stroke();
    ctx.shadowBlur = 0;

    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const R = clamp(Math.min(w, h) * 0.16, 7, 24);
    const spin = ((now - seed) / (pending ? 500 : 2600)) % TAU;
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) {
      const a = spin + (i * TAU) / 3;
      ctx.beginPath();
      ctx.arc(cx, cy, R, a, a + TAU / 6);
      ctx.stroke();
    }
    ctx.lineWidth = 0.75;
    const a0 = -spin * 0.6;
    ctx.globalAlpha *= 0.55;
    if (pending) ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.62, a0, a0 + TAU * 0.75);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha /= 0.55;
    ctx.fillStyle = colour;
    ctx.fillRect(cx - 1, cy - 1, 2, 2);
  }

  // Centre reticle: tick ring, two counter-rotating arc rings, and segmented
  // gauges either side (detector rate on the left, speed on the right).
  core(x, y, now, g = {}) {
    const ctx = this.ctx;
    const c = this.accent;
    ctx.strokeStyle = c;
    ctx.fillStyle = c;
    ctx.shadowColor = c;
    ctx.shadowBlur = 8;
    ctx.globalAlpha = 0.9;

    // Tick ring: 60 ticks, every fifth longer.
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * TAU;
      const r0 = i % 5 ? 33 : 30;
      ctx.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
      ctx.lineTo(x + Math.cos(a) * 35, y + Math.sin(a) * 35);
    }
    ctx.globalAlpha = 0.45;
    ctx.stroke();
    ctx.globalAlpha = 0.9;

    const t = now / 1000;
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      const a = t * 0.7 + (i * TAU) / 4;
      ctx.beginPath();
      ctx.arc(x, y, 24, a, a + TAU / 8);
      ctx.stroke();
    }
    ctx.lineWidth = 1;
    for (let i = 0; i < 2; i++) {
      const a = -t * 1.3 + i * Math.PI;
      ctx.beginPath();
      ctx.arc(x, y, 16, a, a + TAU * 0.3);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, TAU);
    ctx.stroke();

    // Segmented side gauges.
    const gauge = (side, frac, label, value) => {
      const n = 12;
      const lit = Math.round(clamp(frac, 0, 1) * n);
      const start = side < 0 ? Math.PI * 0.72 : Math.PI * 0.28;
      const span = Math.PI * 0.56;
      ctx.lineWidth = 3;
      for (let i = 0; i < n; i++) {
        const a = side < 0 ? start + (i / n) * span : start - (i / n) * span;
        const b = side < 0 ? a + span / n - 0.03 : a - span / n + 0.03;
        ctx.globalAlpha = i < lit ? 0.9 : 0.18;
        ctx.beginPath();
        ctx.arc(x, y, 46, Math.min(a, b), Math.max(a, b));
        ctx.stroke();
      }
      ctx.globalAlpha = 0.85;
      ctx.shadowBlur = 0;
      ctx.font = `8px ${MONO}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = side < 0 ? 'right' : 'left';
      ctx.fillText(label, x + side * 56, y - 6);
      ctx.font = `bold 9px ${MONO}`;
      ctx.fillText(value, x + side * 56, y + 6);
      ctx.textAlign = 'left';
      ctx.shadowBlur = 8;
    };
    if (g.det != null) gauge(-1, g.det / 30, 'DET', `${Math.round(g.det)} FPS`);
    if (g.speed != null) gauge(1, g.speed / 80, 'SPD', `${Math.round(g.speed)} ${g.speedUnit || ''}`.trim());
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  // ---- visor style ----

  // The places cards must not cover: the reticle, and the two gauges beside it.
  visorKeepClear(cx, cy) {
    const R = this.visorRadius();
    return [
      { x: cx - 30, y: cy - 30, w: 60, h: 60 },
      { x: cx - R - 64, y: cy - 16, w: 62, h: 32 },
      { x: cx + R + 2, y: cy - 16, w: 62, h: 32 },
    ];
  }

  visorRadius() {
    return clamp(Math.min(this.W, this.H - this.safeTop - this.safeBottom) * 0.3, 44, 120);
  }

  // How far the power-up has got, 0..1 (eased).
  visorPower(now) {
    const p = clamp((now - (this.t0 ?? now)) / VISOR_POWER_MS, 0, 1);
    return 1 - (1 - p) ** 3;
  }

  // An arc that draws itself in during the power-up.
  visorArc(x, y, r, a0, a1, p) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(x, y, r, a0, a0 + (a1 - a0) * p);
    ctx.stroke();
  }

  // The small centre mark: a pip and four slowly turning arc segments. Kept
  // tiny on purpose: the middle of your view is for the world.
  visorPip(x, y, now) {
    const ctx = this.ctx;
    const t = now / 1000;
    ctx.strokeStyle = this.accent;
    ctx.fillStyle = this.accent;
    ctx.shadowColor = this.accent;
    ctx.shadowBlur = 6;
    ctx.lineWidth = 1;
    for (let i = 0; i < 4; i++) {
      const a = t * 0.25 + (i * TAU) / 4 + 0.35;
      ctx.beginPath();
      ctx.arc(x, y, 12, a, a + 0.75);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, 1.6, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // Centre of the visor: the pip, a thin ring with a horizon either side, the
  // detector and speed as curved gauges on the ring, a heading tape on an arc
  // above, and a chevron just inside the ring pointing at each vehicle (orange and
  // pulsing when one is closing in). All of it draws itself in at the start.
  visorFrame(x, y, now, st) {
    const ctx = this.ctx;
    const c = this.accent;
    const p = this.visorPower(now);
    const R = this.visorRadius();
    const t = now / 1000;
    ctx.save();
    ctx.strokeStyle = c;
    ctx.fillStyle = c;
    ctx.shadowColor = c;
    ctx.shadowBlur = 8;
    ctx.globalAlpha = 0.9 * p;
    this.visorPip(x, y, now);
    ctx.shadowBlur = 8;

    // Power-up: one ring sweeps out from the centre and fades.
    if (p < 1) {
      ctx.globalAlpha = 0.8 * (1 - p);
      ctx.lineWidth = 1.5;
      this.visorArc(x, y, R * (0.3 + 1.2 * p), 0, TAU, 1);
    }

    // Thin outer ring in four quarters, gaps left and right for the gauges,
    // turning very slowly.
    ctx.globalAlpha = 0.35 * p;
    ctx.lineWidth = 0.75;
    for (const [a0, a1] of [[-1.25, -0.35], [0.35, 1.25], [Math.PI - 1.25, Math.PI - 0.35], [Math.PI + 0.35, Math.PI + 1.25]]) {
      this.visorArc(x, y, R + 8, a0 + t * 0.03, a1 + t * 0.03, p);
    }
    // Horizon: short lines either side of the ring.
    ctx.globalAlpha = 0.6 * p;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - 30, y); ctx.lineTo(x - 22, y);
    ctx.moveTo(x + 22, y); ctx.lineTo(x + 30, y);
    ctx.stroke();

    // Curved gauges on the ring: detector rate left, speed right.
    const g = st.gauges || {};
    const gauge = (side, frac, label, value) => {
      const n = 16;
      const lit = Math.round(clamp(frac, 0, 1) * n * p);
      const mid = side < 0 ? Math.PI : 0;
      const span = 0.9;
      ctx.lineWidth = 2.5;
      for (let i = 0; i < n; i++) {
        // Fills from the bottom up on both sides.
        const f = i / n;
        const a = side < 0 ? mid - span / 2 + (1 - f) * span : mid + span / 2 - (1 - f) * span;
        const a2 = side < 0 ? a - span / n + 0.02 : a + span / n - 0.02;
        ctx.globalAlpha = (i < lit ? 0.95 : 0.15) * p;
        ctx.beginPath();
        ctx.arc(x, y, R, Math.min(a, a2), Math.max(a, a2));
        ctx.stroke();
      }
      ctx.globalAlpha = 0.9 * p;
      ctx.shadowBlur = 4;
      ctx.textBaseline = 'middle';
      ctx.textAlign = side < 0 ? 'right' : 'left';
      ctx.font = `7px ${MONO}`;
      ctx.fillText(label, x + side * (R + 8), y - 7);
      ctx.font = `bold 9px ${MONO}`;
      ctx.fillText(value, x + side * (R + 8), y + 5);
      ctx.textAlign = 'left';
      ctx.shadowBlur = 8;
    };
    gauge(-1, (g.det ?? 0) / 30, 'DET', g.det != null ? `${Math.round(g.det)} FPS` : '--');
    gauge(1, (g.speed ?? 0) / 80, 'SPD', g.speed != null ? `${Math.round(g.speed)} ${g.speedUnit || ''}`.trim() : '--');

    // Heading tape on an arc above the ring: ticks every 5 degrees, a label
    // every 30; it slides as you turn. No compass: plain ticks and HDG --.
    const top = this.safeTop + 18;
    const Rt = Math.max(R * 2.2, (y - top) * 1.6);
    const cyT = top + Rt;
    const spanDeg = 50; // degrees of heading shown either side
    const spanA = Math.min(0.5, (this.W * 0.36) / Rt);
    const hdg = g.heading;
    ctx.globalAlpha = 0.5 * p;
    ctx.lineWidth = 0.75;
    this.visorArc(x, cyT, Rt, -Math.PI / 2 - spanA * p, -Math.PI / 2 + spanA * p, 1);
    ctx.beginPath();
    const base = hdg == null ? 0 : hdg;
    const labels = [];
    for (let d = Math.ceil((base - spanDeg) / 5) * 5; d <= base + spanDeg; d += 5) {
      const a = -Math.PI / 2 + ((d - base) / spanDeg) * spanA;
      if (Math.abs(a + Math.PI / 2) > spanA * p) continue;
      const len = d % 30 === 0 ? 6 : 3;
      ctx.moveTo(x + Math.cos(a) * Rt, cyT + Math.sin(a) * Rt);
      ctx.lineTo(x + Math.cos(a) * (Rt + len), cyT + Math.sin(a) * (Rt + len));
      if (hdg != null && d % 30 === 0) labels.push([a, d]);
    }
    ctx.stroke();
    ctx.globalAlpha = 0.85 * p;
    ctx.font = `7px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const names = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
    for (const [a, d] of labels) {
      const n = ((d % 360) + 360) % 360;
      ctx.fillText(names[n] ?? String(n), x + Math.cos(a) * (Rt + 8), cyT + Math.sin(a) * (Rt + 8));
    }
    // Pointer and readout at the middle.
    ctx.font = `bold 8px ${MONO}`;
    ctx.textBaseline = 'top';
    ctx.fillText(hdg == null ? 'HDG --' : `${String(Math.round(hdg) % 360).padStart(3, '0')}°`, x, top + 3);
    ctx.beginPath();
    ctx.moveTo(x - 3, top - 4); ctx.lineTo(x + 3, top - 4); ctx.lineTo(x, top);
    ctx.fill();
    ctx.textAlign = 'left';

    // Vehicle chevrons on the ring.
    const chevrons = [];
    for (const tr of st.tracks || []) {
      if (tr.kind !== 'veh' || tr.id == null || !tr.screen) continue;
      const [a0, b0, a1, b1] = tr.screen;
      const dx = (a0 + a1) / 2 - x;
      const dy = (b0 + b1) / 2 - y;
      if (Math.hypot(dx, dy) < R) continue; // inside the ring: the target ring is enough
      const a = Math.atan2(dy, dx);
      const hot = !!tr.approaching;
      const r = R - 9 + (hot ? 2 * Math.sin(now / 90) : 0); // inside the ring, clear of the gauge labels
      ctx.save();
      ctx.translate(x + Math.cos(a) * r, y + Math.sin(a) * r);
      ctx.rotate(a);
      ctx.fillStyle = hot ? this.T.red.mark : c;
      ctx.shadowColor = ctx.fillStyle;
      ctx.globalAlpha = (hot ? 0.95 : 0.6) * p;
      ctx.beginPath();
      ctx.moveTo(5, 0); ctx.lineTo(-2, -4); ctx.lineTo(0, 0); ctx.lineTo(-2, 4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      chevrons.push({ id: tr.id, angle: a, hot });
    }
    ctx.restore();
    this.lastVisor = { power: p, chevrons }; // for tests
  }

  // Target: four arc pieces of a ring around the thing, no box. While it is
  // being acquired the pieces spin in from a wider ring; a car closing in gets
  // a second ring that pulses outward.
  visorTarget(x0, y0, x1, y1, colour, t, now) {
    const ctx = this.ctx;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rx = Math.max(6, (x1 - x0) / 2);
    const ry = Math.max(6, (y1 - y0) / 2);
    const pending = t.id == null;
    const since = now - (pending ? t.born ?? now : t.confirmedAt ?? now);
    const lock = pending ? 0.35 + 0.25 * Math.sin(now / 160) : clamp(since / 350, 0, 1);
    const grow = pending ? 1.25 : 1.25 - 0.25 * lock; // closes in when it locks
    const spin = pending ? now / 300 : (1 - lock) * 2;
    ctx.strokeStyle = colour;
    ctx.fillStyle = colour;
    ctx.shadowColor = colour;
    ctx.shadowBlur = 7;
    ctx.lineWidth = pending ? 1 : 1.4;
    for (let i = 0; i < 4; i++) {
      const a = spin + Math.PI / 4 + (i * TAU) / 4 - 0.45;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * grow, ry * grow, 0, a, a + 0.9);
      ctx.stroke();
    }
    if (t.approaching) {
      const k = (now % 900) / 900;
      const a = ctx.globalAlpha;
      ctx.globalAlpha = a * (1 - k);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * (1.05 + 0.35 * k), ry * (1.05 + 0.35 * k), 0, 0, TAU);
      ctx.stroke();
      ctx.globalAlpha = a;
    }
    ctx.beginPath();
    ctx.arc(cx, cy, 1.5, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // A card with no panel: a thin spine down its left side, a rule under the
  // title that runs past the text, and a leader with an elbow back to what it
  // is about.
  visorCallout(c, th, now) {
    const ctx = this.ctx;
    const { x, y, w, h } = c;
    const ruleY = y + PAD + TITLE_H - 2.5;
    ctx.strokeStyle = th.line;
    ctx.fillStyle = th.mark;
    ctx.shadowColor = this.glass ? th.mark : 'rgba(0,0,0,0.9)';
    ctx.shadowBlur = this.glass ? 6 : 3;
    ctx.lineWidth = 1;
    // Rule grows across when the card appears.
    const grow = c.born != null ? clamp((now - c.born) / 250, 0, 1) : 1;
    ctx.beginPath();
    ctx.moveTo(x + 1, ruleY);
    ctx.lineTo(x + 1 + (w - 1) * grow, ruleY);
    ctx.moveTo(x + 1, y + 2);
    ctx.lineTo(x + 1, y + h - 2);
    ctx.stroke();
    ctx.fillRect(x, y + 1, 2, 5); // bright tick at the top of the spine
    ctx.fillRect(x + w - 6, ruleY - 1, 6, 2); // and at the end of the rule
    // Leader. On a box: from its corner to the near end of the spine. On a
    // point: a line with an elbow to the near end of the rule.
    ctx.globalAlpha *= 0.8;
    ctx.beginPath();
    if (c.mode === 'box') {
      const sy = Math.abs(c.ay - y) < Math.abs(c.ay - (y + h)) ? y + 2 : y + h - 2;
      ctx.moveTo(c.ax, c.ay);
      ctx.lineTo(x + 1, sy);
    } else {
      const ex = Math.abs(c.ax - x) < Math.abs(c.ax - (x + w)) ? x + 1 : x + w;
      ctx.moveTo(c.ax, c.ay);
      ctx.lineTo(ex + (c.ax < ex ? -8 : 8), ruleY);
      ctx.lineTo(ex, ruleY);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c.ax, c.ay, 1.5, 0, TAU);
    ctx.fill();
    ctx.globalAlpha /= 0.8;
    ctx.shadowBlur = 0;
  }

  crosshair(x, y) {
    const ctx = this.ctx;
    ctx.globalAlpha = 0.95;
    this.reticle(x, y, this.accent);
    ctx.fillStyle = this.accent;
    ctx.fillRect(x - 1, y - 1, 2, 2);
  }
}

// The one status word a panel-layout line adds after the title.
function panelExtra(t, card) {
  if (t.id == null) return card.rows[0]?.[1] || '';
  if (t.kind === 'veh') return `${t.approaching ? 'APPROACHING' : t.moving ? `MOVING ${t.vx >= 0 ? '→' : '←'}` : 'PARKED'} · PLATE MASKED`;
  if (t.kind === 'ped') return t.moving ? 'WALKING' : 'STATIONARY';
  return '';
}

// What a tracked object's label card says.
function describeTrack(t, host, now) {
  const level = t.score > 0.75 ? 'HIGH' : t.score > 0.55 ? 'MED' : 'LOW';
  // ?approach (main.js approachCheck) marks a vehicle closing fast.
  const status = t.approaching ? 'APPROACHING' : t.moving ? `MOVING ${t.vx >= 0 ? '→' : '←'}` : 'PARKED';

  if (t.id == null) {
    const n = 6;
    const filled = Math.min(n, Math.round((t.hits / 5) * n));
    return {
      theme: t.kind === 'host' || t.kind === 'op' ? 'red' : t.kind === 'bio' ? 'green' : 'white',
      title: `${t.short} // ACQUIRING`,
      rows: [['LOCK', '▮'.repeat(filled) + '▯'.repeat(n - filled)]],
      born: t.born,
    };
  }

  switch (t.kind) {
    case 'veh':
      return {
        theme: t.approaching ? 'red' : 'white',
        title: `VEH ${pad3(t.id)} // ${t.short}`,
        rows: [
          ['MAKE', 'UNRESOLVED'],
          ['COLOR', t.colour || 'SAMPLING'],
          ['CLASS', t.cls],
          ['STATUS', status],
          ['ID', `${level} // ${t.score.toFixed(2)}`],
          ['PLATE', t.plateSeen && now - t.plateSeen < 2000 ? 'FOUND // MASKED' : '▮▮▮▮▮▮ MASKED'],
        ],
        born: t.confirmedAt,
      };
    case 'op':
      return {
        theme: 'red',
        title: 'HOST // OPERATOR',
        rows: [['CLASS', t.cls], ['STATE', t.moving ? 'ACTIVE' : 'STEADY'], ['ID', 'EXCLUDED']],
        born: t.confirmedAt,
      };
    case 'ped':
      return {
        theme: 'white',
        title: `PED ${pad3(t.id)} // PEDESTRIAN`,
        rows: [
          ['STATUS', t.moving ? 'WALKING' : 'STATIONARY'],
          ['FACE', 'NOT PROCESSED'],
          ['ID', `${level} // ${t.score.toFixed(2)}`],
        ],
        born: t.confirmedAt,
      };
    case 'bio':
      return {
        theme: 'green',
        title: `NATURE // ${t.short}`,
        rows: [['CLASS', t.cls], ['STATE', t.moving ? 'ACTIVE' : 'AT REST']],
        born: t.confirmedAt,
      };
    case 'host': {
      if (t.short === 'HANDSET') {
        return {
          theme: 'red',
          title: 'HOST // HANDSET',
          rows: [['LINK', 'NOT PAIRED']],
          born: t.confirmedAt,
        };
      }
      const f = host.features.find((x) => x.cue === 'display');
      return {
        theme: 'red',
        title: 'HOST // CENTER STACK',
        rows: [['DISPLAY', 'ACTIVE'], ['MATCH', f?.found ? 'CONFIRMED' : 'CHECKING']],
        born: t.confirmedAt,
      };
    }
    default:
      return {
        theme: 'white',
        title: `OBJ ${pad3(t.id)} // ${t.short}`,
        rows: [['CLASS', t.cls], ['STATE', 'FIXED']],
        born: t.confirmedAt,
      };
  }
}
