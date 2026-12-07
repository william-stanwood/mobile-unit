// DOM side of the HUD: the top status bar and the bottom panel.

const $ = (s) => document.querySelector(s);
const pad = (n, w = 2) => String(n).padStart(w, '0');

const TZ = (() => {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' })
      .formatToParts(new Date())
      .find((p) => p.type === 'timeZoneName').value.toUpperCase();
  } catch {
    return '';
  }
})();

export function clock(d = new Date()) {
  return `${d.getHours()}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export class Panels {
  constructor(cfg) {
    this.cfg = cfg;
    this.reads = [];
    this.el = {
      time: $('#tb-time'),
      cam: $('#tb-cam'),
      nav: $('#tb-nav'),
      env: $('#tb-env'),
      sun: $('#tb-sun'),
      veh: $('#c-veh'),
      moving: $('#c-moving'),
      plates: $('#c-plates'),
      nature: $('#c-nature'),
      ident: $('#c-ident'),
      hostTag: $('#tb-host'),
      hostState: $('#host-state'),
      hostLog: $('#host-log'),
      hostMatch: $('#host-match'),
      hostBar: $('#host-bar'),
      hostConf: $('#host-conf'),
      hostProfile: $('#host-profile'),
      reads: $('#reads'),
    };
    $('#unit').textContent = cfg.unitId;
    this.renderReads();
  }

  // Called every animation frame: the timestamp shows hundredths.
  tick(d = new Date()) {
    const s =
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
      `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.` +
      `${pad(Math.floor(d.getMilliseconds() / 10))} ${TZ}`;
    if (s !== this.lastTime) this.el.time.textContent = this.lastTime = s;
  }

  status(s) {
    const e = this.el;
    e.cam.textContent = s.cam;
    e.nav.textContent = s.nav;
    e.env.textContent = s.env;
    e.sun.textContent = s.sun;
    e.veh.textContent = pad(s.veh, 3);
    e.moving.textContent = pad(s.moving);
    e.plates.textContent = pad(s.plates);
    e.nature.textContent = pad(s.nature);
    e.ident.textContent = pad(s.ident);
  }

  host(h, hostMoving) {
    const e = this.el;
    e.hostTag.textContent = h.locked ? 'HOST // LOCKED' : 'HOST // ID PENDING';
    e.hostTag.className = h.locked ? 'red' : 'amber';
    e.hostState.textContent = h.locked ? 'MATCH' : 'ID IN PROGRESS';
    e.hostState.className = h.locked ? 'red' : 'amber';

    const rows = h.found
      .map((f) => `<li><span>${f.label}</span><span>${elapsed(f.at - h.t0)}</span></li>`)
      .join('');
    if (rows !== this.lastHostRows) e.hostLog.innerHTML = this.lastHostRows = rows;

    e.hostMatch.textContent = h.matchText;
    e.hostBar.style.width = `${Math.round(h.conf * 100)}%`;
    e.hostConf.textContent = `CONF ${h.conf.toFixed(2)}`;

    e.hostProfile.hidden = !h.locked;
    if (h.locked) {
      e.hostProfile.innerHTML = [
        ['PROFILE', `${h.p.name.split(' ').pop()} ${h.p.trim}`],
        ['ENGINE', h.p.engine],
        ['DRIVE', h.p.drive],
        ['STATUS', hostMoving ? 'MOVING' : 'PARKED'],
      ]
        .map(([k, v]) => `<div><span class="k">${k}</span>${v}</div>`)
        .join('');
    }
  }

  addRead(track, thumb) {
    this.reads.unshift({ track, thumb, at: new Date() });
    this.reads.length = Math.min(this.reads.length, this.cfg.recentReads);
    this.renderReads();
  }

  // Rebuilt a few times a second so colour and PARKED/MOVING stay current.
  renderReads() {
    const slots = [];
    for (let i = 0; i < this.cfg.recentReads; i++) {
      const r = this.reads[i];
      if (!r) {
        slots.push('<div class="read empty"><div class="thumb"></div><p>AWAITING READ</p></div>');
        continue;
      }
      const t = r.track;
      slots.push(
        `<div class="read"><div class="thumb"><img src="${r.thumb}" alt=""></div>` +
          `<p class="hi">${t.short} // UNRESOLVED</p>` +
          `<p>${t.colour || 'SAMPLING'} // ${t.moving ? 'MOVING' : 'PARKED'}</p>` +
          `<p class="dim">${clock(r.at)} // VEH ${pad(t.id, 3)}</p></div>`,
      );
    }
    const html = slots.join('');
    if (html !== this.lastReads) this.el.reads.innerHTML = this.lastReads = html;
  }
}

function elapsed(ms) {
  const s = ms / 1000;
  return `${pad(Math.floor(s / 60))}:${pad(Math.floor(s % 60))}.${Math.floor((s * 10) % 10)}`;
}
