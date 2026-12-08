// ?detfps=auto: picks the detection rate for a phone worn in a headset, where
// heat and battery matter more than a few extra boxes a second.
//
// - Battery (where the browser tells us: Chrome on Android, not Safari):
//   below 30% and not charging -> 5 passes a second; below 15% -> 3.
// - Heat: a phone that gets hot slows its chips down, which shows up as each
//   detection pass taking longer. If passes take 1.6x as long as the best
//   the phone managed for 10 s, the cap steps down by 2 (not below 3); once
//   they're back under 1.2x for 30 s, it steps back up. The best is kept on
//   the device between visits (per detector setup), so a phone that is
//   already hot when the app starts is still seen as slow; the kept value
//   drifts toward newer sessions, so a lasting change (an OS update) wears
//   off after a few visits instead of holding the rate down for good.
// The HUD still draws every frame; only detection is held back.

export class RateGovernor {
  constructor({ maxFps = 10, minFps = 3 } = {}) {
    this.maxFps = maxFps;
    this.minFps = minFps;
    this.heatCap = maxFps;
    this.batteryCap = maxFps;
    this.ema = null;
    this.best = Infinity;
    this.sessionBest = Infinity; // this visit only
    this.samples = 0;
    this.hotSince = null;
    this.coolSince = null;
  }

  get cap() {
    return Math.max(this.minFps, Math.min(this.maxFps, this.heatCap, this.batteryCap));
  }

  // Why the cap is below the maximum: '', 'BATTERY' or 'HEAT'.
  get reason() {
    if (this.cap >= this.maxFps) return '';
    return this.batteryCap <= this.heatCap ? 'BATTERY' : 'HEAT';
  }

  // ms: the best pass time kept from earlier visits (counts at once).
  remember(ms) {
    if (ms > 0) this.best = Math.min(this.best, ms);
  }

  // What to keep for next time: null until this visit has 10 passes; then
  // the new best if faster, else 80% old + 20% this visit's typical pass.
  toKeep(old) {
    if (this.samples < 10 || this.ema == null) return null;
    const mine = Math.min(this.ema, this.sessionBest);
    if (!(old > 0)) return mine;
    return mine < old ? mine : old * 0.8 + mine * 0.2;
  }

  setBattery(level, charging) {
    this.batteryCap = charging || level == null ? this.maxFps : level <= 0.15 ? 3 : level <= 0.3 ? 5 : this.maxFps;
  }

  // ms: how long one detection pass took; now: performance.now().
  noteInference(ms, now) {
    if (!(ms > 0)) return;
    this.ema = this.ema == null ? ms : this.ema * 0.9 + ms * 0.1;
    this.samples++;
    if (this.samples >= 10) {
      this.sessionBest = Math.min(this.sessionBest, this.ema);
      this.best = Math.min(this.best, this.ema);
    }
    if (!Number.isFinite(this.best)) return;
    if (this.ema > this.best * 1.6) {
      this.coolSince = null;
      this.hotSince ??= now;
      if (now - this.hotSince >= 10000) {
        this.heatCap = Math.max(this.minFps, Math.min(this.heatCap, this.maxFps) - 2);
        this.hotSince = now; // another 10 s before the next step
      }
    } else {
      this.hotSince = null;
      if (this.ema < this.best * 1.2 && this.heatCap < this.maxFps) {
        this.coolSince ??= now;
        if (now - this.coolSince >= 30000) {
          this.heatCap = Math.min(this.maxFps, this.heatCap + 2);
          this.coolSince = now;
        }
      } else this.coolSince = null;
    }
  }
}
