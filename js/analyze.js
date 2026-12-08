// Pixel work on a small copy of the frame: dominant colours and scene cues
// (sky, grass, trees, "inside the car"). Cheap heuristics, not ML.

import { drawVideo } from './camera.js';

export class Frame {
  constructor(width, flip = '') {
    this.w = width;
    this.flip = flip; // camera mirror to undo (?camflip)
    this.h = 0;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.data = null;
  }

  capture(video) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return false;
    const h = Math.round((this.w * vh) / vw);
    if (this.canvas.width !== this.w || this.canvas.height !== h) {
      this.canvas.width = this.w;
      this.canvas.height = h;
    }
    this.h = h;
    drawVideo(this.ctx, video, this.flip, 0, 0, vw, vh, 0, 0, this.w, h);
    this.data = this.ctx.getImageData(0, 0, this.w, h).data;
    return true;
  }
}

// Is the camera covered (shutter closed, a finger or cap over the lens)? Near
// black everywhere, with nothing bright: a street at night still has lights
// and lit windows, so it doesn't count. Samples every 7th pixel.
export function isCovered(data) {
  if (!data) return false;
  let sum = 0;
  let bright = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 28) {
    const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sum += y;
    if (y > 48) bright++;
    n++;
  }
  return n > 0 && sum / n < 20 && bright / n < 0.005;
}

// RGB 0..255 -> [hue 0..360, sat 0..1, val 0..1]
export function hsv(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

export function colourName(h, s, v) {
  if (v < 0.18) return 'BLACK';
  if (s < 0.16) {
    if (v > 0.8) return 'WHITE';
    if (v > 0.55) return 'SILVER';
    return 'GRAY';
  }
  if (h < 15 || h >= 340) return v < 0.4 ? 'MAROON' : 'RED';
  if (h < 40) return v < 0.55 ? 'BROWN' : 'ORANGE';
  if (h < 68) return v < 0.5 ? 'BRONZE' : 'YELLOW';
  if (h < 165) return 'GREEN';
  if (h < 255) return 'BLUE';
  if (h < 290) return 'PURPLE';
  return 'RED';
}

// Dominant body colour inside a normalised box. Samples the middle band of
// the box (door panels), skipping roof glass and tyres. Saturated pixels get
// extra weight because grey reflections otherwise win every vote.
export function boxColour(frame, box) {
  const { w, h, data } = frame;
  const x0 = Math.max(0, Math.floor((box[0] + box[2] * 0.2) * w));
  const x1 = Math.min(w - 1, Math.ceil((box[0] + box[2] * 0.8) * w));
  const y0 = Math.max(0, Math.floor((box[1] + box[3] * 0.38) * h));
  const y1 = Math.min(h - 1, Math.ceil((box[1] + box[3] * 0.75) * h));
  const votes = {};
  let n = 0;
  for (let y = y0; y <= y1; y += 2) {
    for (let x = x0; x <= x1; x += 2) {
      const i = (y * w + x) * 4;
      const [hh, s, v] = hsv(data[i], data[i + 1], data[i + 2]);
      const name = colourName(hh, s, v);
      votes[name] = (votes[name] || 0) + (s > 0.3 && v > 0.25 ? 1.6 : 1);
      n++;
    }
  }
  if (!n) return null;
  let best = null;
  let bestV = 0;
  for (const k in votes) {
    if (votes[k] > bestV) {
      best = k;
      bestV = votes[k];
    }
  }
  return best;
}

// Grid statistics -> scene cues. Returned anchors are normalised 0..1.
const COLS = 12;
const ROWS = 16;

// view: the part of the frame visible on screen (normalised), so cues land
// between the top bar and the bottom panel rather than underneath them.
export function analyzeScene(frame, view = { x0: 0, x1: 1, y0: 0, y1: 1 }) {
  const { w, h, data } = frame;
  const px0 = Math.floor(view.x0 * w);
  const py0 = Math.floor(view.y0 * h);
  const cw = (Math.floor(view.x1 * w) - px0) / COLS;
  const ch = (Math.floor(view.y1 * h) - py0) / ROWS;
  const cells = [];
  let gLum = 0;
  let gSat = 0;
  let gN = 0;

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      let sr = 0, sg = 0, sb = 0, ss = 0, tex = 0, n = 0;
      const xs = px0 + Math.floor(c * cw), xe = px0 + Math.floor((c + 1) * cw) - 2;
      const ys = py0 + Math.floor(r * ch), ye = py0 + Math.floor((r + 1) * ch);
      for (let y = ys; y < ye; y += 2) {
        for (let x = xs; x < xe; x += 2) {
          const i = (y * w + x) * 4;
          const R = data[i], G = data[i + 1], B = data[i + 2];
          const l = (0.299 * R + 0.587 * G + 0.114 * B) / 255;
          const j = i + 8; // pixel two to the right
          const l2 = (0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2]) / 255;
          tex += Math.abs(l - l2);
          sr += R; sg += G; sb += B;
          const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
          ss += mx ? (mx - mn) / mx : 0;
          n++;
        }
      }
      if (!n) n = 1;
      const [hue, , ] = hsv(sr / n, sg / n, sb / n);
      const cell = {
        r, c,
        x: view.x0 + ((c + 0.5) / COLS) * (view.x1 - view.x0), // frame coords, for anchors
        y: view.y0 + ((r + 0.5) / ROWS) * (view.y1 - view.y0),
        ry: (r + 0.5) / ROWS, // 0 = top of the visible area
        lum: (0.299 * sr + 0.587 * sg + 0.114 * sb) / n / 255,
        sat: ss / n,
        hue,
        tex: tex / n,
        rgb: [sr / n, sg / n, sb / n],
      };
      cells.push(cell);
      gLum += cell.lum;
      gSat += cell.sat;
      gN++;
    }
  }
  gLum /= gN;
  gSat /= gN;

  const at = (r, c) => (r >= 0 && r < ROWS && c >= 0 && c < COLS ? cells[r * COLS + c] : null);
  const topCells = cells.filter((k) => k.ry < 0.5);

  // Sky: bright, smooth, either grey (overcast) or blue (clear), upper half.
  // It must also connect to the top edge: a bright grey steering wheel in
  // the middle of the frame is not sky.
  const skyLike = (k) => k.ry < 0.5 && k.lum > 0.58 && k.tex < 0.04 && (k.sat < 0.2 || (k.hue > 185 && k.hue < 255));
  const queue = cells.filter((k) => k.r === 0 && skyLike(k));
  queue.forEach((k) => (k.sky = true));
  while (queue.length) {
    const k = queue.pop();
    for (const q of [at(k.r + 1, k.c), at(k.r, k.c - 1), at(k.r, k.c + 1), at(k.r - 1, k.c)]) {
      if (q && !q.sky && skyLike(q)) {
        q.sky = true;
        queue.push(q);
      }
    }
  }
  const sky = cells.filter((k) => k.sky);
  const skyFrac = sky.length / topCells.length;
  const overcast = sky.length ? sky.filter((k) => k.sat < 0.2).length / sky.length : 0;

  // Grass: green, lower part of the frame.
  const grass = cells.filter(
    (k) => k.ry > 0.45 && k.hue > 60 && k.hue < 165 && k.sat > 0.2 && k.lum > 0.12 && k.lum < 0.72,
  );

  // Evergreen / canopy: dark, textured green in the middle band.
  const foliage = cells.filter(
    (k) => k.ry > 0.1 && k.ry < 0.7 && k.hue > 60 && k.hue < 170 && k.sat > 0.12 && k.lum < 0.5 && k.tex > 0.045,
  );

  // Bare branches: busy, grey texture right next to sky cells.
  const branches = cells.filter((k) => {
    if (k.sky || k.ry > 0.65 || k.sat > 0.22 || k.lum < 0.25 || k.lum > 0.75 || k.tex < 0.06) return false;
    return [at(k.r - 1, k.c), at(k.r, k.c - 1), at(k.r, k.c + 1), at(k.r + 1, k.c)].some((q) => q?.sky);
  });

  // Hood: the bottom strip of the frame, centre columns.
  const hoodCells = cells.filter((k) => k.r >= ROWS - 2 && k.c >= 3 && k.c <= 8);
  let hood = null;
  {
    const votes = {};
    for (const k of hoodCells) {
      if (k.sat < 0.35 || k.lum < 0.15) continue;
      const name = colourName(k.hue, k.sat, Math.max(...k.rgb) / 255);
      votes[name] = (votes[name] || 0) + 1;
    }
    for (const name in votes) {
      if (votes[name] >= hoodCells.length * 0.6) hood = { colour: name, ...centroid(hoodCells) };
    }
  }

  // Looking into the cabin: no sky, muted colours, no lawn. main.js also
  // requires that no vehicles are being tracked.
  const interior = skyFrac < 0.03 && gSat < 0.26 && grass.length < 3;

  return {
    lum: gLum,
    sat: gSat,
    interior,
    sky: sky.length >= 4 ? { frac: skyFrac, overcast, ...centroid(sky) } : null,
    grass: grass.length >= 3 ? centroid(grass) : null,
    foliage: foliage.length >= 3 ? centroid(foliage) : null,
    branches: branches.length >= 3 ? centroid(branches) : null,
    hood,
  };
}

function centroid(list) {
  let x = 0, y = 0;
  for (const k of list) {
    x += k.x;
    y += k.y;
  }
  return { x: x / list.length, y: y / list.length, n: list.length };
}
