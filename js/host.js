// "Host vehicle" identification. This is staged: the profile in config.js
// is the answer, and the app ticks features off as it sees supporting cues
// (camera pointed into a dark cabin, red hood at the bottom of frame, a
// screen detected on the dash). Lock happens once every cabin feature is in.

export class HostId {
  constructor(profile) {
    this.p = profile;
    this.t0 = performance.now();
    this.features = profile.features.map((f) => ({ ...f, found: false, at: null }));
    this.cabinTimer = 0;
    this.hoodTimer = 0;
    this.locked = false;
    this.scanning = null;
    this.scanSince = 0;
    this.conf = 0.02;
  }

  // dt in seconds. cues: { interior, hoodColour, display }
  update(dt, now, cues) {
    if (this.locked) return;

    if (cues.hoodColour === this.p.paint) {
      this.hoodTimer += dt;
      if (this.hoodTimer > 1.2) this.mark((f) => f.cue === 'hood', now);
    } else {
      this.hoodTimer = Math.max(0, this.hoodTimer - dt);
    }

    if (cues.display) this.mark((f) => f.cue === 'display', now);

    if (cues.interior) {
      const next = this.features.find((f) => !f.found && f.cue === 'cabin');
      if (next !== this.scanning) {
        this.scanning = next || null;
        this.scanSince = now;
        this.cabinTimer = 0;
      }
      this.cabinTimer += dt;
      if (next && this.cabinTimer > 2.2) {
        this.mark((f) => f === next, now);
      }
    } else {
      this.scanning = null;
    }

    const found = this.features.filter((f) => f.found).length;
    this.conf = 0.02 + (0.9 * found) / this.features.length;
    if (this.features.filter((f) => f.cue === 'cabin').every((f) => f.found)) {
      this.locked = true;
      this.lockedAt = now;
      this.scanning = null;
      this.conf = 0.99;
    }
  }

  mark(pred, now) {
    const f = this.features.find((x) => !x.found && pred(x));
    if (!f) return;
    f.found = true;
    f.at = now;
  }

  get found() {
    return this.features.filter((f) => f.found).sort((a, b) => a.at - b.at);
  }

  get matchText() {
    if (this.locked) return `${this.p.name} // CONFIRMED`;
    const n = this.found.length;
    if (n >= 2) return this.p.body;
    return 'SCANNING...';
  }
}
