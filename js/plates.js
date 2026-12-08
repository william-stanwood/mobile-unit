// Number plates are detected only so they can be covered up. Their pixels are
// never read, stored or sent anywhere: the HUD draws a solid mask over them,
// and thumbnails and flagged frames get the same mask burned in before they
// are kept.

const overlap = (a, b) => {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y1 = Math.min(a[1] + a[3], b[1] + b[3]);
  return Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
};

// Grow a plate box a little so the mask covers the edges of the characters.
export function padBox([x, y, w, h], k = 0.2) {
  return [x - w * k, y - h * k, w * (1 + 2 * k), h * (1 + 2 * k)];
}

export class Plates {
  constructor(holdMs = 1200) {
    this.list = []; // { box, disp, seen }
    this.holdMs = holdMs;
  }

  // found: plate detections from this pass (boxes normalised to the frame).
  update(found, now) {
    for (const f of found) {
      const p = this.list.find((q) => overlap(q.box, f.box) > 0);
      if (p) {
        p.box = f.box;
        p.seen = now;
      } else {
        this.list.push({ box: f.box, disp: [...f.box], seen: now });
      }
    }
    // Keep masking a plate for a moment after the detector loses it: better a
    // mask over nothing than a plate showing for a frame.
    this.list = this.list.filter((p) => now - p.seen < this.holdMs);
  }

  // Is there a plate inside this (vehicle) box?
  within(box) {
    return this.list.some((p) => overlap(p.box, box) / (p.box[2] * p.box[3] || 1) > 0.7);
  }
}

/**
 * Paint solid masks over plates on a canvas that shows part of the frame.
 * boxes: normalised to the full frame. crop: the part of the frame (in the
 * same 0..1 units) that the canvas shows, { x, y, w, h }.
 */
export function maskPlates(ctx, boxes, crop = { x: 0, y: 0, w: 1, h: 1 }) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  ctx.save();
  ctx.fillStyle = '#000';
  for (const b of boxes) {
    const [x, y, w, h] = padBox(b);
    ctx.fillRect(((x - crop.x) / crop.w) * W, ((y - crop.y) / crop.h) * H, (w / crop.w) * W, (h / crop.h) * H);
  }
  ctx.restore();
}
