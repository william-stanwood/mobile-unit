# Mobile Unit

A phone web app that opens the rear camera and draws a sci-fi, surveillance-style HUD over the live feed. It's useless on purpose: the point is the look and the hardware/software clash. The original brief is in [`BRIEF.md`](BRIEF.md).

Everything runs in the browser. Detection runs on the phone and no frames are uploaded. The only frames ever saved are ones you flag, and they stay on the device until you export them. Licence plates are never read: the HUD always shows them as `▮▮▮▮▮▮ MASKED`.

## What's on screen

| Area | What it shows | Where the data comes from |
|---|---|---|
| Top bar, left | Timestamp with hundredths and time zone, camera resolution and frame rate, detector speed, GPS lock and accuracy, speed, moving/stationary, compass heading, weather, sun elevation/direction and daylight left | Clock, camera settings, Geolocation, DeviceOrientation, solar maths in [`js/sun.js`](js/sun.js), optional Open-Meteo |
| Top bar, right | Blinking REC dot, counts of vehicles, moving vehicles, masked plates, nature tags and identified objects, and host status | Tracker |
| Boxes and cards | Corner brackets with a red `+`, and a dark card that types itself out: `VEH 004 // CAR`, colour, class, PARKED/MOVING, confidence, masked plate | COCO-SSD (TensorFlow.js), colour sampled from the box |
| Nature and sky tags | `SKY // CLOUD DECK`, `NATURE // TURFGRASS`, `CONIFER`, `DECIDUOUS // LEAF-OFF` (in winter), and a `SKY // SUN` marker placed where the sun actually is | Pixel heuristics in [`js/analyze.js`](js/analyze.js), plus GPS, compass and tilt for the sun |
| Operator | Your own hand or arm in front of the lens gets a red `HOST // OPERATOR` card instead of being called a pedestrian, and isn't counted as identified | Size, shape and edge rule in `isOperator()` in [`js/detector.js`](js/detector.js) |
| Cabin mode | When the camera turns inward, a `HOST // CABIN SCAN` card ticks off features of your car, then `HOST // LOCKED` | Scene heuristic plus the profile in [`js/config.js`](js/config.js) |
| Bottom left | HOST VEHICLE log with timestamps, match line, confidence bar, and a profile readout once locked | [`js/host.js`](js/host.js) |
| Bottom right | RECENT READS: thumbnails of the last 6 identified vehicles, with class, colour, status and time | Cropped from the video, kept in memory only |

### What's real and what's theatre

- **Real:** object detection, tracking, the colour of each vehicle, PARKED/MOVING (corrected for the phone panning), GPS speed, heading, sun position and sunset time.
- **Rough guesses:** sky, grass and trees are colour/texture heuristics. They mislabel things sometimes.
- **Theatre:** the make and model of other cars always reads `UNRESOLVED`, because COCO-SSD only knows "car", "truck", "bus" and so on. The host vehicle's identity is the profile you put in `config.js`. The app "confirms" those features one by one while the camera looks at the cabin.

## Run it on your phone

The camera only works on an `https://` page (or `http://localhost`). Pick one of these:

**1. Quick tunnel (easiest).** On your computer, from this repository's folder:

```sh
npx serve .                      # serves on http://localhost:3000
npx cloudflared tunnel --url http://localhost:3000
```

Open the `https://….trycloudflare.com` address it prints on your phone. (`npx localtunnel --port 3000` works too.)

**2. Same Wi-Fi with a trusted certificate.**

```sh
mkcert -install
mkcert 192.168.1.23              # your computer's LAN IP
npx http-server . -S -C 192.168.1.23.pem -K 192.168.1.23-key.pem
```

Then open `https://192.168.1.23:8080` on the phone. On an iPhone you also have to trust mkcert's root certificate: AirDrop `rootCA.pem` (find it with `mkcert -CAROOT`), install the profile, then turn it on under Settings → General → About → Certificate Trust Settings.

**3. GitHub Pages.** Turn on Pages for this repository (Settings → Pages, deploy from the `main` branch, root folder) and open `https://<your-user>.github.io/mobile-unit/`. Pages on a private repository needs a paid GitHub plan.

**On a computer**, `npx serve .` and `http://localhost:3000` is enough. Use **LOAD A CLIP** to run the HUD on a dashcam video instead of a webcam.

### On the phone

1. Tap **ENGAGE CAMERA**. iOS asks for motion and orientation access (for the compass and sun marker), location (for speed, GPS and the sun), and the camera. Each one is optional; the HUD just shows less without it.
2. Hold the phone upright, in portrait.
3. **Double-tap** the feed to cycle the scene mode, `AUTO → CABIN → STREET`, when the cabin detection guesses wrong. The ENV line shows `(MANUAL)` while it's forced.
4. Tap **FLAG** whenever the HUD gets something wrong (see below).

### Keyboard (on a computer)

| Key | Action |
|---|---|
| `F` | Flag the current frame |
| `Space` | Pause or play a loaded clip, so you can stop on a mistake and flag it |

## Collecting real-world data: FLAG and EXPORT

The point is to build a pile of real mistakes from your own drives, to measure fixes against and, later, to train a better model.

- **FLAG** saves the current frame at full camera resolution, plus every box the detector returned for that exact frame and what the HUD called each one (`OPERATOR`, `PEDESTRIAN`, `CAR`…). For clips it also records the filename and the time in the video. Flags are kept in the browser's storage on that device. Location is never saved.
- **EXPORT** packs every flag into one ZIP: tap once to pack, then **SAVE ZIP** to save it. On an iPhone that opens the share sheet, so you can AirDrop it to your Mac. It then offers to delete the flags from the device.

The ZIP contains:

| File | What it is |
|---|---|
| `images/flag-0001.jpg` … | The flagged frames |
| `annotations.json` | The detector's boxes in COCO format. Import into a labelling tool such as [CVAT](https://www.cvat.ai/) (Upload annotations → COCO 1.0) and correct them, instead of drawing every box from scratch. |
| `flags.json` | Per-frame notes: the HUD's label for each box, scene mode, clip name and time |

A good routine is to record a drive with the phone's camera app, then on your Mac use **LOAD A CLIP**, pause with Space on each mistake, and press F. These frames can contain people and licence plates, so keep them on your own machines rather than uploading them to cloud labelling services.

### URL options

| Add to the address | Effect |
|---|---|
| `?weather` | Fetches temperature, sky and rain chance from Open-Meteo, using your location rounded to about 10 km. It's the only network request after loading and is off by default. |
| `?units=metric` | °C and km/h |
| `?debug` | Exposes internals in the browser console as `window.MU` |

Combine them with `&`, e.g. `?weather&units=metric`.

## Make it yours

Edit [`js/config.js`](js/config.js):

- `host`: your car's name, trim, body, paint colour, engine, drivetrain, and the list of features the cabin scan "finds". `paint` must be one of the colour names in `analyze.js` (RED, BLUE, GRAY, WHITE, BLACK, SILVER, …). The `HOOD // … PAINT` feature is confirmed when that colour fills the bottom of the frame.
- `detector.minScore`: raise it for fewer false boxes, lower it to catch more.
- `operator`: the size and shape thresholds for telling your hand from a pedestrian.
- `cameraFovLong`: nudge it if the sun marker sits off from the real sun.

## How it's built

Plain HTML, CSS and JavaScript modules. There is no build step.

```
.
├── index.html        page skeleton: video, canvas, top bar, bottom panel, boot screen
├── css/hud.css       palette, layout, scanlines, grain, blinking REC
├── js/main.js        boot, detection loop, scene cues, 4 Hz status tick, render loop
├── js/config.js      settings and the host vehicle profile
├── js/camera.js      rear camera (getUserMedia) or a local clip
├── js/detector.js    TensorFlow.js + COCO-SSD, class → HUD label mapping, hand rule
├── js/tracker.js     IoU tracking, IDs, re-identification, PARKED/MOVING
├── js/flags.js       flagged-frame storage (IndexedDB) and ZIP export
├── js/analyze.js     downscaled frame, vehicle colour, sky/grass/tree/cabin cues
├── js/host.js        staged host-vehicle identification
├── js/sensors.js     GPS, compass/tilt, optional weather
├── js/sun.js         sun elevation/azimuth and time to sunset
├── js/hud.js         canvas drawing: brackets, typed-out cards, reticles
├── js/panels.js      DOM updates for the top bar and bottom panel
└── BRIEF.md          the original brief
```

Detection and drawing run on separate loops. Detection runs as fast as the phone allows, on a 416-pixel-wide copy of the frame. Drawing runs every display frame and glides each box toward its latest position, so the HUD stays smooth even when detection is slower. The CAM line shows the live detector rate (`DET 18FPS WEBGL`).

TensorFlow.js and the COCO-SSD model load from jsDelivr and Google's model storage the first time. After that, the browser cache serves them.

## Status

This is a working first build. It was tested in desktop Chromium, using a fake camera that played clips made from the reference screenshots, at a phone-sized viewport. Both the street and cabin scenes behaved as expected there. It has not been run on a real iPhone yet, so the 15+ fps target from the brief is unverified. Check the `DET` figure in the CAM line on the phone.

## Ideas for next

- Zero-shot make/model labels with a small CLIP-style model (brief step 4, "later").
- Fine-tune a small YOLO model on the flagged frames and run it over ONNX Runtime Web or the TensorFlow.js WebGPU backend, for accuracy and speed.
- Record the composited HUD and video to a file with `canvas.captureStream()` and `MediaRecorder`, so REC actually records.
