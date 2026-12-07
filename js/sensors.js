// GPS (speed, lock), compass/tilt, and optional weather.

export class Sensors {
  constructor(cfg) {
    this.cfg = cfg;
    this.geo = null; // { lat, lon, acc }
    this.geoErr = null;
    this.speed = null; // m/s
    this.heading = null; // degrees, 0 = north
    this.beta = null; // front-back tilt, 90 = phone upright
    this.wx = null;
    this.wxAt = 0;
    this.last = null;
  }

  // Must be called straight from a tap handler: iOS only shows the
  // motion-permission prompt inside a user gesture.
  requestOrientation() {
    const attach = () => {
      addEventListener('deviceorientation', (e) => this.onOrientation(e, false), true);
      addEventListener('deviceorientationabsolute', (e) => this.onOrientation(e, true), true);
    };
    const D = window.DeviceOrientationEvent;
    if (D && typeof D.requestPermission === 'function') {
      return D.requestPermission()
        .then((state) => state === 'granted' && attach())
        .catch(() => {});
    }
    attach();
    return Promise.resolve();
  }

  onOrientation(e, absolute) {
    if (typeof e.webkitCompassHeading === 'number') this.heading = e.webkitCompassHeading;
    else if ((absolute || e.absolute) && e.alpha != null) this.heading = (360 - e.alpha) % 360;
    if (e.beta != null) this.beta = e.beta;
  }

  startGeo() {
    if (!navigator.geolocation) {
      this.geoErr = 'NO GPS API';
      return;
    }
    navigator.geolocation.watchPosition(
      (p) => this.onPosition(p),
      (e) => (this.geoErr = e.code === 1 ? 'DENIED' : 'NO FIX'),
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
    );
  }

  onPosition(p) {
    const c = p.coords;
    let speed = Number.isFinite(c.speed) ? c.speed : null;
    // Some browsers never fill in coords.speed: derive it from two fixes.
    if (speed == null && this.last && c.accuracy < 30) {
      const dt = (p.timestamp - this.last.t) / 1000;
      if (dt > 0.5) speed = metres(this.last.lat, this.last.lon, c.latitude, c.longitude) / dt;
    }
    if (speed != null) this.speed = speed;
    this.last = { lat: c.latitude, lon: c.longitude, t: p.timestamp };
    this.geo = { lat: c.latitude, lon: c.longitude, acc: c.accuracy };
    this.geoErr = null;
    if (this.cfg.weather) this.fetchWeather();
  }

  async fetchWeather() {
    if (Date.now() - this.wxAt < 15 * 60000) return;
    this.wxAt = Date.now();
    const { lat, lon } = this.geo;
    const metric = this.cfg.units === 'metric';
    const url =
      'https://api.open-meteo.com/v1/forecast' +
      `?latitude=${lat.toFixed(1)}&longitude=${lon.toFixed(1)}` +
      '&current=temperature_2m,weather_code&daily=precipitation_probability_max' +
      `&temperature_unit=${metric ? 'celsius' : 'fahrenheit'}&timezone=auto&forecast_days=1`;
    try {
      const j = await (await fetch(url)).json();
      this.wx = {
        temp: Math.round(j.current.temperature_2m),
        unit: metric ? 'C' : 'F',
        sky: weatherWord(j.current.weather_code),
        rain: j.daily.precipitation_probability_max?.[0] ?? null,
      };
    } catch {
      /* keep the last reading */
    }
  }
}

function metres(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const r = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function weatherWord(code) {
  if (code === 0) return 'CLEAR';
  if (code <= 2) return 'PARTLY CLOUDY';
  if (code === 3) return 'CLOUDY';
  if (code <= 48) return 'FOG';
  if (code <= 57) return 'DRIZZLE';
  if (code <= 67) return 'RAIN';
  if (code <= 77) return 'SNOW';
  if (code <= 82) return 'SHOWERS';
  if (code <= 86) return 'SNOW SHOWERS';
  return 'T-STORM';
}
