// SELF-TEST (boot screen): checks what this phone or computer can actually do
// for Mobile Unit, and lists it in the boot log so you can screenshot it.
// Nothing is uploaded and nothing is stored. It doesn't open the camera
// (ENGAGE does that); it only counts the cameras the browser lists.

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Median time of n detector passes on a noise image the detector's size.
async function timeDetector(detector, n = 5) {
  const c = Object.assign(document.createElement('canvas'), { width: 416, height: 416 });
  const g = c.getContext('2d');
  const img = g.createImageData(416, 416);
  for (let i = 0; i < img.data.length; i++) img.data[i] = (i % 4 === 3 ? 255 : (i * 2654435761) >>> 24);
  g.putImageData(img, 0, 0);
  await detector.detect(c, 12, 0.25); // warm-up
  const t = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    await detector.detect(c, 12, 0.25);
    t.push(performance.now() - t0);
  }
  t.sort((a, b) => a - b);
  return t[Math.floor(n / 2)];
}

// Each result: [label, value, 'ok' | 'bad' | ''] ('' = fine either way, for information).
// asked: the promise from sensors.requestOrientation() (iOS shows a prompt).
export async function selfTest({ detector, listener, sensors, asked }) {
  const out = [];
  const add = (label, value, cls = '') => out.push([label, value, cls]);

  add('HTTPS', isSecureContext ? 'YES' : 'NO // CAMERA WILL BE BLOCKED', isSecureContext ? 'ok' : 'bad');

  if (detector) {
    const ms = await timeDetector(detector).catch(() => null);
    const ok = ms != null;
    const fps = ok ? Math.min(15, Math.floor(1000 / Math.max(ms, 1))) : 0;
    add('DETECTOR', `${detector.name} // ${detector.backend}${detector.threads > 1 ? ` x${detector.threads}` : ''} // ${ok ? `${Math.round(ms)} MS // UP TO ${fps}/S` : 'TIMING FAILED'}`, ok ? (fps >= 5 ? 'ok' : '') : 'bad');
  } else add('DETECTOR', 'OFFLINE', 'bad');
  add('THREADS', crossOriginIsolated ? `ISOLATED // ${navigator.hardwareConcurrency || '?'} CORES` : 'ONE (THIS HOST CAN\'T ISOLATE: npm start FOR MORE)');

  const cams = navigator.mediaDevices?.enumerateDevices ? (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').length : 0;
  add('CAMERAS', cams ? `${cams} LISTED` : 'NONE LISTED', cams ? 'ok' : 'bad');

  // Motion and compass: listen for a moment (the tap that started this also
  // asked for permission where the browser needs it).
  // Wait for the motion-access prompt to be answered first (iOS), up to 10 s.
  await Promise.race([asked, wait(10000)]);
  let gyro = false;
  const onMotion = (e) => (gyro ||= e.rotationRate && e.rotationRate.alpha != null);
  addEventListener('devicemotion', onMotion);
  await wait(1500);
  removeEventListener('devicemotion', onMotion);
  add('GYRO', gyro ? 'YES // BOXES FOLLOW HEAD TURNS' : 'NO DATA // (DESKTOP, OR PERMISSION REFUSED)', gyro ? 'ok' : '');
  add('COMPASS', sensors.heading != null ? `YES // ${Math.round(sensors.heading)}°` : 'NO DATA');

  const voices = (globalThis.speechSynthesis?.getVoices() || []).filter((v) => v.localService).length;
  add('VOICE OUT', voices ? `${voices} ON-DEVICE VOICES` : 'NO ON-DEVICE VOICE // CALLOUTS STAY SILENT', voices ? 'ok' : '');
  const rec = await listener.status().catch(() => 'unsupported');
  const worklet = !!(globalThis.AudioWorkletNode && navigator.mediaDevices?.getUserMedia);
  add('VOICE IN', rec === 'available' ? 'ON-DEVICE RECOGNITION' : rec === 'downloadable' || rec === 'downloading' ? 'ON-DEVICE RECOGNITION AFTER A DOWNLOAD (L)' : worklet ? 'TRAIN YOUR OWN COMMANDS (HOLD VOICE)' : 'NONE', rec === 'available' || worklet ? 'ok' : '');

  add('FRAME IMU (USB)', navigator.serial ? 'WEB SERIAL // ?imu=serial WORKS' : 'NO WEB SERIAL (CHROMIUM ON A COMPUTER OR PI ONLY)');
  let battery = 'NO API (?detfps=auto WATCHES HEAT ONLY)';
  if (navigator.getBattery) {
    const b = await navigator.getBattery().catch(() => null);
    if (b) battery = `${Math.round(b.level * 100)}%${b.charging ? ' CHARGING' : ''}`;
  }
  add('BATTERY', battery);
  add('SCREEN AWAKE', 'wakeLock' in navigator ? 'YES' : 'NO // TURN OFF AUTO-LOCK', 'wakeLock' in navigator ? 'ok' : '');
  add('OFFLINE', navigator.serviceWorker?.controller ? 'CACHED // STARTS WITHOUT SIGNAL' : 'NOT YET // RELOAD ONCE ONLINE');
  return out;
}
