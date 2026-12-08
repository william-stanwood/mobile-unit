// Head motion from an IMU on the glasses frame, over USB serial (Web Serial:
// Chromium on a computer or a Raspberry Pi; not Safari). Once the camera is
// on the frame (Phase 2) the phone's own gyro no longer moves with your head,
// so this feeds the same reprojection instead (sensors.turn).
//
// The frame's microcontroller sends one line per reading:
//   G <ms> <gx> <gy> <gz>
// ms: its own clock; gx gy gz: rotation rates in degrees per second about the
// IMU's x, y and z axes. Anything else on the line or the port is ignored.
// A reference sketch lives with the hardware designs (firmware/imu_serial.py).
//
// ?imu=serial turns it on (the port is picked once, at ENGAGE).
// ?imuaxes=z,-y says which rates pan the picture in x and y. The default
// assumes the IMU's x points forward, y left and z up.

export function parseImuLine(line) {
  const m = line.trim().match(/^G\s+(-?\d+(?:\.\d+)?)\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)$/);
  if (!m) return null;
  const v = m.slice(1).map(Number);
  return v.every(Number.isFinite) ? { t: v[0], g: v.slice(1) } : null;
}

// 'z,-y' -> [[2, 1], [1, -1]]: index into [gx, gy, gz] and sign, for x then y.
export function imuAxes(spec) {
  const m = String(spec || 'z,-y')
    .split(',')
    .map((s) => s.trim().match(/^([+-]?)([xyz])$/));
  if (m.length !== 2 || !m.every(Boolean)) return imuAxes('z,-y');
  return m.map((x) => ['x', 'y', 'z'].indexOf(x[2])).map((i, k) => [i, m[k][1] === '-' ? -1 : 1]);
}

export class SerialImu {
  // turn: the object to add head rotation to ({ x, y } in degrees).
  constructor(turn, axes) {
    this.turn = turn;
    this.axes = axes;
    this.port = null;
    this.reader = null;
    this.lastT = null;
    this.on = false;
    this.lines = 0;
  }

  static get supported() {
    return !!navigator.serial;
  }

  // Call from the ENGAGE tap: the first time, the browser asks which port.
  // port: a port already granted (e.g. one that was just plugged back in).
  async open(port = null) {
    if (!navigator.serial) throw new Error('NO WEB SERIAL IN THIS BROWSER');
    const known = port ? [port] : await navigator.serial.getPorts();
    this.port = known[0] || (await navigator.serial.requestPort());
    await this.port.open({ baudRate: 115200 });
    this.on = true;
    this.lastT = null; // a replugged board restarts its clock
    this.read(); // runs until close() or the board is unplugged
  }

  async read() {
    const decoder = new TextDecoderStream();
    this.piped = this.port.readable.pipeTo(decoder.writable).catch(() => {});
    const reader = decoder.readable.getReader();
    this.reader = reader;
    let buf = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          this.feed(buf.slice(0, i));
          buf = buf.slice(i + 1);
        }
        if (buf.length > 4096) buf = ''; // no newline in sight: not our device
      }
    } catch {
      // unplugged
    } finally {
      this.on = false;
    }
  }

  feed(line) {
    const r = parseImuLine(line);
    if (!r) return;
    this.lines++;
    if (this.lastT != null) {
      const dt = (r.t - this.lastT) / 1000;
      if (dt > 0 && dt <= 0.1) {
        const [[ix, sx], [iy, sy]] = this.axes;
        this.turn.x += sx * r.g[ix] * dt;
        this.turn.y += sy * r.g[iy] * dt;
      }
    }
    this.lastT = r.t;
  }

  async close() {
    this.on = false;
    try {
      await this.reader?.cancel();
      await this.piped; // the port stays locked until the pipe has finished
      await this.port?.close();
    } catch {}
  }
}
