// Everything you might want to tweak lives here.
const params = new URLSearchParams(location.search);

// ?rig=pi: the Phase 2 glasses (a Raspberry Pi 5 in Chromium kiosk mode
// driving a 1080p micro-OLED) in one flag. It only fills in what the URL
// doesn't set: ?rig=pi&hudscale=2.4 still wins. hudscale 2: at the default
// 1.35 the text is under 14 arcminutes tall through a birdbath optic.
//
// ?rig=ear: the low-profile audio-only frame (camera, mic and open-ear
// speakers, no display; same Pi puck). Speaks callouts, listens for
// commands, starts by itself and draws nothing (?nodraw), so the Pi spends
// its time on detection.
const RIGS = {
  pi: { hud: '', panel: '', hudscale: '2', detfps: 'auto', imu: 'serial', autostart: '', native: '' },
  ear: { voice: '', listen: '', cue: '', autostart: '', native: '', detfps: 'auto', nodraw: '' },
};
const THEMES = ['holo', 'unit', 'visor'];
for (const [k, v] of Object.entries(RIGS[params.get('rig')] || {})) if (!params.has(k)) params.set(k, v);

export const CONFIG = {
  unitId: '2893',
  rig: RIGS[params.get('rig')] ? params.get('rig') : null,
  // ?autostart: open the camera on load, without a tap on ENGAGE. For a
  // kiosk with no touchscreen whose browser grants the camera by policy; a
  // phone browser will usually refuse, and the button stays.
  autostart: params.has('autostart'),

  // Which detector runs. 'yolo' (default): YOLOv8n trained on Open Images V7,
  // 601 classes, including hands, trees and number plates. 'coco': the older,
  // lighter COCO-SSD (80 classes). ?model=coco picks it; it is also the fallback.
  detector: {
    model: params.get('model') === 'coco' ? 'coco' : 'yolo',
    yolo: {
      // 416 px input by default; ?fast uses the 320 px export (about 1.7x
      // quicker, noticeably worse on small or distant objects).
      url: params.has('fast') ? 'models/yolov8n-oiv7-320.onnx' : 'models/yolov8n-oiv7-416.onnx',
      names: 'models/oiv7-classes.json',
      size: params.has('fast') ? 320 : 416, // fixed when the model was exported
      webgpu: !params.has('nogpu'), // ?nogpu forces WebAssembly
      worker: !params.has('noworker'), // WebAssembly runs in a worker unless ?noworker
      // ?native: run the model natively in tools/native_detect.py on this
      // machine, through the page's own server (several times faster than
      // in the browser; for the Raspberry Pi). Falls back if it isn't there.
      native: params.has('native'),
    },
    // ?detfps=8 caps detection passes per second (0 = as fast as the phone
    // goes). Less heat and battery in a headset; the HUD still draws every frame.
    maxFps: (() => {
      const v = Number(params.get('detfps'));
      return v >= 1 && v <= 60 ? v : 0;
    })(),
    // ?detfps=auto: up to 10 a second, less when the phone runs hot or the
    // battery is low (js/governor.js).
    autoRate: params.get('detfps') === 'auto',
    base: 'lite_mobilenet_v2', // COCO-SSD base model
    minScore: params.get('model') === 'coco' ? 0.45 : 0.25, // Open Images scores run lower
    maxBoxes: 12,
    inputWidth: 416, // frames are downscaled to this width before detection
  },

  // A "person" box that is big, or wide and pressed against the frame edge,
  // is your own hand or arm, not a pedestrian. Areas are fractions of the frame.
  operator: {
    bigArea: 0.3,        // anything this big is the operator, whatever its shape
    area: 0.1,           // not-upright boxes at least this big
    edgeArea: 0.04,      // not-upright boxes touching an edge, at least this big
    edge: 0.02,          // how close to the edge counts as touching it
    uprightRatio: 1.7,   // height / width (in pixels) above which it looks like a standing body
  },

  confirmHits: 5,      // detections in a row before a track gets an ID
  trackTimeoutMs: 900, // drop a track after this long unseen
  recentReads: 6,      // thumbnails kept in the RECENT READS strip

  // Glasses mode (?hud): no video, black background (black is see-through on
  // a beam splitter or birdbath), bigger and brighter type. ?flip=x, y or xy
  // mirrors the whole screen for a reflector that flips the image.
  // Spoken callouts (V key, ?voice; remembered) and voice commands (L key,
  // ?listen). Both stay on the device; see js/voice.js.
  voice: {
    callouts: params.has('voice') || localStorage.getItem('mu-voice') === '1',
    listen: params.has('listen'),
    cue: params.has('cue'), // a panned tone before each callout (js/voice.js Cue)
    // ?earcheck: say "left ear" and beep on the left, then the right, at start.
    // The ear rig does it by itself on its first start (main.js earCheck).
    earcheck: params.has('earcheck'),
    // ?approach: call out a vehicle whose box grows fast enough to reach the
    // camera within a few seconds (main.js approachCheck). Opt-in: walking
    // toward a parked car looms the same way.
    approach: params.has('approach'),
    // ?voicepack=NAME: speak the fixed lines with the recorded clips in
    // voice/NAME/ (js/voice.js, tools/make_voicepack.mjs). A name only, so it
    // can't point anywhere but that folder.
    pack: /^[a-z0-9_-]{1,40}$/i.test(params.get('voicepack') || '') ? params.get('voicepack') : null,
    lang: navigator.language || 'en-US',
  },
  display: {
    glasses: params.has('hud'),
    // ?nodraw: no screen to look at (?rig=ear). Detection, tracking, the
    // RECENT READS list and voice keep running; the HUD isn't drawn and the
    // video is hidden.
    nodraw: params.has('nodraw'),
    flip: ['x', 'y', 'xy'].includes(params.get('flip')) ? params.get('flip') : '',
    // HUD size in glasses mode. ?hudscale=0.6 for a small patch seen through a lens.
    glassesScale: (() => {
      const v = Number(params.get('hudscale'));
      return v >= 0.3 && v <= 3 ? v : 1.35;
    })(),
    // Glasses mode only: draw the HUD inside one rectangle of the screen, the
    // patch you see through a magnifier lens. ?hudrect=x,y,w,h or ?hudrect=w,h
    // (centred). Values up to 1 are fractions of the screen, larger ones CSS px.
    hudrect: (() => {
      const v = (params.get('hudrect') || '').split(',').map(Number);
      if (!v.every((n) => Number.isFinite(n) && n >= 0)) return null;
      // ?hudat=cx,cy (CSS px) centres a w,h patch on that point instead.
      const at = (params.get('hudat') || '').split(',').map(Number);
      const c = at.length === 2 && at.every((n) => Number.isFinite(n) && n >= 0) ? { cx: at[0], cy: at[1] } : {};
      if (v.length === 2 && v[0] > 0 && v[1] > 0) return { w: v[0], h: v[1], ...c };
      if (v.length === 4 && v[2] > 0 && v[3] > 0) return { x: v[0], y: v[1], w: v[2], h: v[3] };
      return null;
    })(),
    // Glasses mode: a grid of labelled cells over the whole screen instead of
    // the HUD. Look through the lens, read the label in the middle, and use it
    // as ?hudat=. See BUILD notes in the README.
    patchGrid: params.has('patchgrid'),
    // ?panel: a bearing strip and a list of what's around instead of boxes
    // drawn on things. For a camera that doesn't turn with your head (Phase 1
    // glasses: phone on the chest), where boxes can't line up with the world.
    panel: params.has('panel'),
    // A periscope mirror in front of the camera flips its image. ?camflip=x,
    // y or xy undoes that before detection, in saved frames and on screen.
    // ?frame=NAME: each headset you use (reflector, display glasses, custom
    // frame) keeps its own saved calibration under that name.
    frame: /^[a-z0-9-]{1,24}$/i.test(params.get('frame') || '') ? params.get('frame').toLowerCase() : '',
    // Starting calibration for glasses mode: ?calib=zoom,dx,dy (e.g. 0.8,0,-0.05).
    // Otherwise the last one you set with the C key on this device (for this
    // ?frame=, if one is named).
    calib: (() => {
      const f = params.get('frame') || '';
      const key = /^[a-z0-9-]{1,24}$/i.test(f) ? `mu-calib:${f.toLowerCase()}` : 'mu-calib';
      const v = (params.get('calib') || localStorage.getItem(key) || '').split(',').map(Number);
      return v.length === 3 && v.every(Number.isFinite) ? { zoom: v[0], dx: v[1], dy: v[2] } : { zoom: 1, dx: 0, dy: 0 };
    })(),
    camflip: ['x', 'y', 'xy'].includes(params.get('camflip')) ? params.get('camflip') : '',
    // Gyro reprojection: between detections, boxes and plate masks are moved
    // by how far the view has turned, so they stay on things as your head
    // moves. 'auto' suits a phone upright or on its side with the camera
    // looking ahead. For another mount, ?gyro=alpha,-beta names the rotation
    // rates (and signs) that pan the picture in x and y. ?gyro=off turns it off.
    gyro: (() => {
      const g = params.get('gyro');
      if (g === 'off') return null;
      const m = (g || '').split(',').map((v) => v.trim().match(/^([+-]?)(alpha|beta|gamma)$/));
      return m.length === 2 && m.every(Boolean) ? m.map((x) => [x[2], x[1] === '-' ? -1 : 1]) : 'auto';
    })(),
    // Head motion from an IMU on the glasses frame over USB serial (js/imu.js).
    imu: params.get('imu') === 'serial' ? 'serial' : null,
    imuAxes: params.get('imuaxes'),
    // 'holo': cyan holographic look (the phone default). 'visor': no boxes,
    // rings and floating type (the glasses default: ?hud, ?rig=pi). 'unit':
    // the original red/black surveillance look. ?theme=NAME, or the STYLE
    // button on the boot screen (remembered on this device, phone only).
    theme: THEMES.includes(params.get('theme'))
      ? params.get('theme')
      : params.has('hud') ? 'visor'
      : THEMES.includes(localStorage.getItem('mu-theme')) ? localStorage.getItem('mu-theme') : 'holo',
  },

  units: params.get('units') === 'metric' ? 'metric' : 'imperial',

  // Weather is the one thing that talks to a server (Open-Meteo, coarse
  // location rounded to ~10 km). Off unless the page is opened with ?weather
  weather: params.has('weather'),

  // Approximate field of view of the camera along the long edge of the video,
  // used to place the sun marker. Phones vary between about 60 and 75 degrees.
  cameraFovLong: 65,

  // The car the phone rides in. Host "identification" is theatre: the app
  // confirms these features one by one while the camera looks at the cabin.
  // Edit this to match your own car.
  host: {
    name: 'DODGE CHALLENGER',
    trim: 'GT AWD',
    body: '2-DOOR MUSCLE COUPE',
    paint: 'RED', // must be a colour name from analyze.js (RED, BLUE, GRAY...)
    engine: '3.6L V6 // 303 HP',
    drive: 'AWD // 8-SPD AUTO',
    features: [
      { label: 'HOOD // RED PAINT', cue: 'hood' },
      { label: 'MIRROR CAP // BODY COLOR', cue: 'cabin' },
      { label: 'LONG DOOR // 2-DOOR COUPE', cue: 'cabin' },
      { label: 'REAR BENCH // 5-SEAT', cue: 'cabin' },
      { label: 'CENTER STACK // TOUCHSCREEN', cue: 'display' },
      { label: 'PISTOL-GRIP 8-SPD SHIFTER', cue: 'cabin' },
      { label: 'TWIN-POD CLUSTER // 7" TFT', cue: 'cabin' },
      { label: 'DODGE WHEEL BADGE', cue: 'cabin' },
    ],
  },
};
