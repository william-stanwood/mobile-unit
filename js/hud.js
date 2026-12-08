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

const RED = '#ff3b30';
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
    this.glass = false; // glasses mode: brighter keys, no dark card fills
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const r = this.c.getBoundingClientRect();
    // Everything is drawn in logical units; scale > 1 makes it all bigger.
    this.W = r.width / this.scale;
    this.H = r.height / this.scale;
    this.c.width = Math.round(r.width * dpr);
    this.c.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr * this.scale, 0, 0, dpr * this.scale, 0, 0);
    this.ctx.font = `8px ${MONO}`;
    this.cw = this.ctx.measureText('M').width;
    this.ctx.font = `bold 9px ${MONO}`;
    this.cwTitle = this.ctx.measureText('M').width;
  }

  // Area not covered by the top bar / bottom panel, in CSS px.
  setSafe(top, bottom) {
    this.safeTop = top / this.scale;
    this.safeBottom = bottom / this.scale;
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
    return (nx, ny) => [ox + nx * dw, oy + ny * dh];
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
    ctx.clearRect(0, 0, this.W, this.H);
    const map = this.mapper();
    const cards = [];
    const k = 1 - Math.exp(-dt * 14);

    for (const t of st.tracks) {
      for (let i = 0; i < 4; i++) t.disp[i] += (t.box[i] - t.disp[i]) * k;
      const [x0, y0] = map(t.disp[0], t.disp[1]);
      const [x1, y1] = map(t.disp[0] + t.disp[2], t.disp[1] + t.disp[3]);
      const grace = Math.max(250, (st.interval || 66) * 1.5);
      const alpha = clamp(1 - (now - t.seen - grace) / 600, 0, 1);
      if (alpha <= 0) continue;
      const card = describeTrack(t, st.host, now);
      const th = THEMES[card.theme];
      ctx.globalAlpha = alpha;
      this.brackets(x0, y0, x1, y1, th.mark, t.id == null);
      if (card.theme === 'red') this.reticle((x0 + x1) / 2, (y0 + y1) / 2, RED);
      else this.plus((x0 + x1) / 2, (y0 + y1) / 2, RED);
      if (t.id != null || t.hits >= 2) cards.push({ ...card, alpha, mode: 'box', ax: x0, ay: y0, bx: x1, by: y1 });
    }

    // Plate masks: solid, drawn under the cards, never anything inside them.
    for (const p of st.plates || []) {
      for (let i = 0; i < 4; i++) p.disp[i] += (p.box[i] - p.disp[i]) * k;
      const [bx, by, bw, bh] = padBox(p.disp);
      const [x0, y0] = map(bx, by);
      const [x1, y1] = map(bx + bw, by + bh);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000';
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.strokeStyle = RED;
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1);
      if (x1 - x0 > 40 && y1 - y0 > 9) {
        ctx.fillStyle = RED;
        ctx.font = `bold 8px ${MONO}`;
        ctx.textBaseline = 'middle';
        ctx.fillText('MASKED', x0 + 4, (y0 + y1) / 2);
      }
    }

    for (const cue of st.cues) {
      if (cue.alpha <= 0) continue;
      const [px, py] = map(cue.x, cue.y);
      ctx.globalAlpha = cue.alpha;
      if (cue.marker === 'reticle') this.reticle(px, py, THEMES[cue.theme].mark);
      else this.diamond(px, py, THEMES[cue.theme].mark);
      cards.push({ ...cue, mode: cue.leader ? 'leader' : 'point', ax: px, ay: py });
    }

    // Cards anchored to the centre reticle (cabin scan).
    const cx = this.W / 2;
    const cy = (this.safeTop + this.H - this.safeBottom) / 2;
    for (const hc of st.centre) cards.push({ ...hc, mode: 'leader', ax: cx, ay: cy });

    this.layout(cards);
    for (const c of cards) this.card(c, now);

    ctx.globalAlpha = 1;
    this.crosshair(cx, cy);
  }

  layout(cards) {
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
    // Push overlapping cards downward, top to bottom.
    cards.sort((a, b) => a.y - b.y);
    for (let i = 1; i < cards.length; i++) {
      const c = cards[i];
      for (let j = 0; j < i; j++) {
        const o = cards[j];
        if (c.x < o.x + o.w && o.x < c.x + c.w && c.y < o.y + o.h && o.y < c.y + c.h) {
          c.y = o.y + o.h + 3;
        }
      }
    }
  }

  card(c, now) {
    const ctx = this.ctx;
    const th = THEMES[c.theme];
    ctx.globalAlpha = c.alpha ?? 1;

    if (c.mode === 'leader') {
      ctx.strokeStyle = th.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(c.ax, c.ay);
      ctx.lineTo(c.x, c.y + c.h);
      ctx.stroke();
    }

    ctx.fillStyle = this.glass ? '#000' : th.fill; // black is see-through on a reflector
    ctx.fillRect(c.x, c.y, c.w, c.h);
    ctx.strokeStyle = th.line;
    ctx.lineWidth = 0.75;
    ctx.strokeRect(c.x + 0.5, c.y + 0.5, c.w - 1, c.h - 1);
    if (c.theme === 'red') {
      ctx.fillStyle = RED;
      ctx.fillRect(c.x, c.y - 1, 16, 2);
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
    ctx.fillText(title, c.x + PAD, c.y + PAD);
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

  crosshair(x, y) {
    const ctx = this.ctx;
    ctx.globalAlpha = 0.95;
    this.reticle(x, y, RED);
    ctx.fillStyle = RED;
    ctx.fillRect(x - 1, y - 1, 2, 2);
  }
}

// What a tracked object's label card says.
function describeTrack(t, host, now) {
  const level = t.score > 0.75 ? 'HIGH' : t.score > 0.55 ? 'MED' : 'LOW';
  const status = t.moving ? `MOVING ${t.vx >= 0 ? '→' : '←'}` : 'PARKED';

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
        theme: 'white',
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
