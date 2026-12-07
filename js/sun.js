// Solar position (low-precision almanac formulas, good to a fraction of a
// degree — plenty for a HUD) and time left until sunset.

const RAD = Math.PI / 180;

export function sunPosition(date, lat, lon) {
  const d = date.getTime() / 86400000 + 2440587.5 - 2451545.0; // days since J2000
  const g = ((357.529 + 0.98560028 * d) % 360) * RAD;
  const q = (280.459 + 0.98564736 * d) % 360;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (((18.697374558 + 24.06570982441908 * d) % 24) + 24) % 24;
  const H = (gmst * 15 + lon) * RAD - ra;
  const la = lat * RAD;
  const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(la) - Math.tan(dec) * Math.cos(la));
  return { elevation: el / RAD, azimuth: (az / RAD + 180 + 360) % 360 };
}

// Milliseconds until the sun drops below the horizon, or null if it is
// already down (or does not set in the next 24 h).
export function msUntilSunset(date, lat, lon) {
  const HORIZON = -0.833;
  if (sunPosition(date, lat, lon).elevation < HORIZON) return null;
  const step = 60000;
  for (let t = step; t <= 86400000; t += step) {
    if (sunPosition(new Date(date.getTime() + t), lat, lon).elevation < HORIZON) return t;
  }
  return null;
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export function compass(deg) {
  return POINTS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}
