// Frame-to-frame tracking by box overlap, plus the bookkeeping the HUD shows:
// IDs, colour votes, PARKED/MOVING, and the moment a track is "identified".

function iou(a, b) {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y1 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

// Share of box a that lies inside box b.
function contained(a, b) {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y1 = Math.min(a[1] + a[3], b[1] + b[3]);
  const area = a[2] * a[3];
  return area > 0 ? (Math.max(0, x1 - x0) * Math.max(0, y1 - y0)) / area : 0;
}

function median(list) {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

// Looming: how fast a box grows says how soon the thing reaches the camera,
// without knowing its size, distance or speed. Time to contact is
// tau = h / (dh/dt), the inverse of the rate of expansion (Lee 1976,
// Perception 5:437-459, doi:10.1068/p050437). Fitted as the least-squares
// slope of ln(height) over the last LOOM_MS, so one jumpy box doesn't count.
// Three boxes over at least 0.9 s are enough, so it works at the Pi's 2-3
// detection passes a second, not only at a phone's 10+.
// hist: [[ms, height], ...]. Infinity: not enough history, or not growing.
export const LOOM_MS = 1500;
export function timeToContact(hist) {
  if (hist.length < 3 || hist.at(-1)[0] - hist[0][0] < LOOM_MS * 0.6) return Infinity;
  const pts = hist.map(([ms, h]) => [ms / 1000, Math.log(Math.max(1e-4, h))]);
  const mt = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const mh = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  let num = 0;
  let den = 0;
  for (const [t, h] of pts) {
    num += (t - mt) * (h - mh);
    den += (t - mt) ** 2;
  }
  const rate = den > 0 ? num / den : 0; // per second
  return rate > 0.01 ? 1 / rate : Infinity; // under 1 %/s: not approaching (and float noise)
}

export class Tracker {
  constructor(cfg, onConfirm) {
    this.cfg = cfg;
    this.onConfirm = onConfirm;
    this.tracks = [];
    this.lost = []; // recently dropped tracks, for re-identification
    this.counters = { veh: 0, ped: 0, obj: 0, bio: 0, host: 0, op: 0 };
    this.identified = 0;
  }

  // interval: average ms between detection passes. Timeouts stretch with it
  // so a slow phone does not drop and re-number every car.
  update(dets, now, interval = 66) {
    const pairs = [];
    this.tracks.forEach((t, ti) => {
      dets.forEach((d, di) => {
        if (t.kind !== d.kind) return;
        const o = iou(t.box, d.box);
        if (o > 0.2) pairs.push([o, ti, di]);
      });
    });
    pairs.sort((a, b) => b[0] - a[0]);

    const usedT = new Set();
    const usedD = new Set();
    const matches = [];
    for (const [, ti, di] of pairs) {
      if (usedT.has(ti) || usedD.has(di)) continue;
      usedT.add(ti);
      usedD.add(di);
      matches.push([this.tracks[ti], dets[di]]);
    }

    // When the phone pans, everything shifts together. Subtract the median
    // shift so a parked car does not read as MOVING every time you turn.
    const shifts = matches.map(([t, d]) => {
      const dt = Math.max(0.03, (now - t.seen) / 1000);
      return [(cx(d.box) - cx(t.box)) / dt, (cy(d.box) - cy(t.box)) / dt];
    });
    const gx = matches.length >= 2 ? median(shifts.map((s) => s[0])) : 0;
    const gy = matches.length >= 2 ? median(shifts.map((s) => s[1])) : 0;

    matches.forEach(([t, d], i) => {
      const vx = (shifts[i][0] - gx) / Math.max(0.02, d.box[2]);
      const vy = (shifts[i][1] - gy) / Math.max(0.02, d.box[3]);
      t.vx = t.vx * 0.7 + vx * 0.3;
      t.speed = t.speed * 0.7 + Math.hypot(vx, vy) * 0.3;
      if (!t.moving && t.speed > 0.6 && t.hits > 3) t.moving = true;
      else if (t.moving && t.speed < 0.3) t.moving = false;

      t.box = d.box;
      t.seen = now;
      t.hits++;
      (t.hist ??= []).push([now, d.box[3]]);
      while (now - t.hist[0][0] > LOOM_MS) t.hist.shift();
      t.ttc = timeToContact(t.hist);
      t.score = t.score * 0.8 + d.score * 0.2;
      this.vote(t, 'clsVotes', d.cls, 1);
      this.vote(t, 'shortVotes', d.short, 1);
      t.cls = top(t.clsVotes);
      t.short = top(t.shortVotes);
      if (d.colour) {
        this.vote(t, 'colourVotes', d.colour, 1);
        t.colour = top(t.colourVotes);
      }
      if (t.id == null && t.hits >= this.cfg.confirmHits) this.confirm(t, now);
    });

    const timeout = Math.max(this.cfg.trackTimeoutMs, interval * 3);
    this.lost = this.lost.filter((t) => now - t.seen < 3000);

    dets.forEach((d, di) => {
      if (usedD.has(di)) return;
      // The detector sometimes boxes just the front or back half of a car
      // it is already tracking. Ignore fragments rather than count them.
      if (this.tracks.some((o) => o.kind === d.kind && contained(d.box, o.box) > 0.6)) return;
      const t = {
        id: null,
        kind: d.kind,
        cls: d.cls,
        short: d.short,
        label: d.label,
        box: d.box,
        disp: [...d.box], // smoothed box the HUD draws
        score: d.score,
        hits: 1,
        born: now,
        seen: now,
        vx: 0,
        speed: 0,
        moving: false,
        colour: d.colour || null,
        clsVotes: { [d.cls]: 1 },
        shortVotes: { [d.short]: 1 },
        colourVotes: d.colour ? { [d.colour]: 1 } : {},
      };
      this.revive(t);
      this.tracks.push(t);
    });

    this.tracks = this.tracks.filter((t) => {
      if (now - t.seen < timeout) return true;
      if (t.id != null) this.lost.push(t);
      return false;
    });
  }

  // A new box where a confirmed track vanished a moment ago is the same
  // object coming back: keep its ID instead of counting it twice.
  revive(t) {
    // Match on centre distance (in box widths) and similar size, which
    // survives the camera panning while the track was gone.
    let best = null;
    let bestD = 0.8;
    for (const d of this.lost) {
      if (d.kind !== t.kind) continue;
      const size = Math.sqrt((t.box[2] * t.box[3]) / (d.box[2] * d.box[3]));
      if (size < 0.6 || size > 1.6) continue;
      const dist = Math.hypot(cx(t.box) - cx(d.box), cy(t.box) - cy(d.box)) / Math.max(d.box[2], d.box[3]);
      if (dist < bestD) {
        best = d;
        bestD = dist;
      }
    }
    if (!best) return;
    this.lost.splice(this.lost.indexOf(best), 1);
    Object.assign(t, {
      id: best.id,
      confirmedAt: best.confirmedAt,
      hits: best.hits,
      score: best.score,
      colour: best.colour,
      colourVotes: best.colourVotes,
      clsVotes: best.clsVotes,
      shortVotes: best.shortVotes,
      cls: best.cls,
      short: best.short,
      disp: [...best.disp],
    });
  }

  vote(t, key, value, weight) {
    const v = t[key];
    for (const k in v) v[k] *= 0.92; // older votes fade
    v[value] = (v[value] || 0) + weight;
  }

  confirm(t, now) {
    this.counters[t.kind]++;
    if (t.kind !== 'op') this.identified++; // your own hand doesn't count
    t.id = this.counters[t.kind];
    t.confirmedAt = now;
    this.onConfirm?.(t);
  }
}

function cx(b) {
  return b[0] + b[2] / 2;
}
function cy(b) {
  return b[1] + b[3] / 2;
}
function top(votes) {
  let best = null;
  let bv = -1;
  for (const k in votes) {
    if (votes[k] > bv) {
      bv = votes[k];
      best = k;
    }
  }
  return best;
}
