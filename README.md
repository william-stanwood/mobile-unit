# Mobile Unit

A phone web app that opens the rear camera and draws a sci-fi, surveillance-style HUD over the live feed. It's useless on purpose: the point is the look and the hardware/software clash. The original brief is in [`BRIEF.md`](BRIEF.md).

<img src="docs/holo-street.jpg" width="300" alt="The holographic HUD over a street scene: pedestrian cards, a rotating centre reticle with a detector-rate gauge, sky and tree tags">

Three looks:

- **HOLO** (the phone default): a cyan holographic style with rotating ring reticles, chamfered glowing panels and segmented gauges.
- **VISOR** (the glasses default, `?hud` and `?rig=pi`): made for see-through glasses, where black is clear and anything lit floats over the world. It has no boxes or panels at all:
  - Things are marked with rings that close in when they lock, and labels are floating type on a thin spine and rule.
  - The centre is a small turning pip with a ring around it. The detector rate and speed are curved gauges on that ring.
  - A heading tape curves across the top and slides as you turn.
  - A chevron inside the ring points at each car, and turns orange and pulses when `?approach` marks it as closing in.
  - Everything draws itself in over the first 1.4 s.
  - The middle of your view is kept clear of labels.
- **MOBILE UNIT**: the original red-and-black surveillance style.

Switch with the STYLE button on the boot screen (holo, then mobile unit, then visor; remembered on the device), `?theme=holo|unit|visor`, or `T` on a keyboard.

Everything runs in the browser. Detection runs on the phone and no frames are uploaded. The only frames ever saved are ones you flag, and they stay on the device until you export them. A test (`tests/privacy.test.js`) records every request during a live session with the real model and fails if anything goes anywhere but the pinned library files at load time, if `?weather` sends more than a location rounded to ~10 km, or if `?native` sends more than the frame's pixels to its own machine. Licence plates are never read. The detector finds them only so it can cover them: the HUD draws a solid black mask over each one, the same mask is burned into thumbnails and flagged frames, and the vehicle card shows `PLATE FOUND // MASKED`.

## What's on screen

| Area | What it shows | Where the data comes from |
|---|---|---|
| Top bar, left | Timestamp with hundredths and time zone, camera resolution and frame rate, detector speed, GPS lock and accuracy, speed, moving/stationary, compass heading, weather, sun elevation/direction and daylight left | Clock, camera settings, Geolocation, DeviceOrientation, solar maths in [`js/sun.js`](js/sun.js), optional Open-Meteo |
| Top bar, right | Blinking REC dot, counts of vehicles, moving vehicles, masked plates, nature tags and identified objects, and host status | Tracker |
| Boxes and cards | Corner brackets with a red `+`, and a dark card that types itself out: `VEH 004 // CAR`, colour, class, PARKED/MOVING, confidence, masked plate | YOLOv8n trained on Open Images V7 (ONNX Runtime Web), colour sampled from the box |
| Nature and sky tags | `SKY // CLOUD DECK`, `NATURE // TURFGRASS`, `CONIFER`, `DECIDUOUS // LEAF-OFF` (in winter), and a `SKY // SUN` marker placed where the sun actually is | Pixel heuristics in [`js/analyze.js`](js/analyze.js), plus GPS, compass and tilt for the sun |
| Operator | Your own hand or arm in front of the lens gets a red `HOST // OPERATOR` card instead of being called a pedestrian, and isn't counted as identified | The model's `Human hand` / `Human arm` classes, plus a size, shape and edge rule in `isOperator()` in [`js/detector.js`](js/detector.js) for `Person` boxes |
| Cabin mode | When the camera turns inward, a `HOST // CABIN SCAN` card ticks off features of your car, then `HOST // LOCKED` | Scene heuristic plus the profile in [`js/config.js`](js/config.js) |
| Bottom left | HOST VEHICLE log with timestamps, match line, confidence bar, and a profile readout once locked | [`js/host.js`](js/host.js) |
| Bottom right | RECENT READS: thumbnails of the last 6 identified vehicles, with class, colour, status and time | Cropped from the video, with plates masked, kept in memory only |
| Plate masks | Solid black box with a red outline over every number plate the model finds | `Vehicle registration plate` class; [`js/plates.js`](js/plates.js) |

### What's real and what's theatre

- **Real:** object detection, tracking, the colour of each vehicle, PARKED/MOVING (corrected for the phone panning), GPS speed, heading, sun position and sunset time.
- **Rough guesses:** sky and grass are colour/texture heuristics, and they mislabel things sometimes (a white wall can read as sky). Trees come from both the model and the heuristic.
- **Theatre:** the make and model of other cars always reads `UNRESOLVED`, because the detector only knows "car", "truck", "van", "taxi" and so on. The host vehicle's identity is the profile you put in `config.js`. The app "confirms" those features one by one while the camera looks at the cabin.

## Run it on your phone

The camera only works on an `https://` page (or `http://localhost`). Pick one of these:

**1. Quick tunnel (easiest).** On your computer, from this repository's folder:

```sh
npm start                        # serves on http://localhost:8080 (tools/serve.mjs)
npx cloudflared tunnel --url http://localhost:8080
```

Open the `https://….trycloudflare.com` address it prints on your phone. (`npx localtunnel --port 8080` works too.) Served this way the page is cross-origin isolated, so on Android Chrome the detector can use several threads too (see below; Safari may not accept the `credentialless` setting, in which case it just runs on one thread as before). The live GitHub Pages site can't send these headers.

**2. Same Wi-Fi with a trusted certificate.**

```sh
mkcert -install
mkcert 192.168.1.23              # your computer's LAN IP
npx http-server . -S -C 192.168.1.23.pem -K 192.168.1.23-key.pem
```

Then open `https://192.168.1.23:8080` on the phone. On an iPhone you also have to trust mkcert's root certificate: AirDrop `rootCA.pem` (find it with `mkcert -CAROOT`), install the profile, then turn it on under Settings → General → About → Certificate Trust Settings.

**3. GitHub Pages.** Turn on Pages for this repository (Settings → Pages, deploy from the `main` branch, root folder) and open `https://<your-user>.github.io/mobile-unit/`. Pages on a private repository needs a paid GitHub plan.

**On a computer**, `npm start` and `http://localhost:8080` is enough. Use **LOAD A CLIP** to run the HUD on a dashcam video instead of a webcam.

### On the phone

1. Tap **ENGAGE CAMERA**. iOS asks for motion and orientation access (for the compass and sun marker), location (for speed, GPS and the sun), and the camera. Each one is optional; the HUD just shows less without it.
2. Hold the phone upright, in portrait.
3. **Double-tap** the feed to cycle the scene mode, `AUTO → CABIN → STREET`, when the cabin detection guesses wrong. The ENV line shows `(MANUAL)` while it's forced.
4. Tap **FLAG** whenever the HUD gets something wrong (see below).

### Keyboard (on a computer)

| Key | Action |
|---|---|
| `F` | Flag the current frame |
| `G` | Toggle glasses mode |
| `T` | Switch between the HOLO and MOBILE UNIT styles |
| `C` | In glasses mode: calibrate. A grid shows where the camera's picture lands; move it with the arrows (Shift for bigger steps), resize with `+`/`-`, `0` resets, `C` saves |
| Hold the screen | In glasses mode, on a phone with no keyboard: calibrate by touch. Drag moves the grid, pinch resizes it, double-tap saves. Works while display glasses mirror the phone. |
| `PageDown` / `PageUp` | Flag (what a Bluetooth presentation clicker sends) |
| `V` | Spoken callouts on or off ("car, left", "pedestrian, ahead"), remembered on the device |
| `L` | Listen for spoken commands on or off (see Voice below) |
| `K` / `Shift+K` | Train the voice commands again / delete the training |
| `Space` | Pause or play a loaded clip, so you can stop on a mistake and flag it |

### Wearing it (reflector or display glasses)

Glasses mode is built for looking at the phone through a beam splitter, a birdbath or display glasses, with the real world behind it. A starting point for a phone mounted above a beam splitter, with a mirror in front of the camera and a magnifier lens:

```
?hud&flip=y&camflip=y&hudrect=120,120&hudscale=0.55&detfps=8&voice
```

- `flip` / `camflip`: undo whatever the reflector and the camera mirror do. If text reads backwards, change `flip`; if the car is drawn upside down, change `camflip`.
- `hudrect` / `hudscale`: only if a lens shows you just part of the screen. Leave them out for display glasses. To find where the patch is, open `?hud&patchgrid&flip=y`, look through the lens, and read the numbers in the middle; then use `&hudrect=130,130&hudat=<those numbers>`.
- `detfps=8` keeps the phone cooler; `voice` speaks new vehicles and pedestrians.
- Turning your head moves boxes and plate masks straight away, from the gyro, without waiting for the next detection. If they move the wrong way with your mount, set `?gyro=` (see URL options).
- Display glasses (XREAL, VITURE…) mirror the phone at 16:9, so turn the phone on its side: in landscape the top bar folds into two columns and the cards rearrange to stay on screen.
- Press `C` (keyboard) and line the grid up with the world; it's saved on the device. A Bluetooth presentation clicker flags frames.

### Voice

Press `V` and the unit speaks new vehicles and pedestrians as they're confirmed: "car, left", "bus, ahead", "pedestrian, right". It won't repeat the same thing within 6 seconds, and a callout that can't be said now is dropped rather than queued. It only uses voices the browser marks as on-device. If there isn't one, it stays silent rather than send the text to a cloud voice. If the picture goes black with nothing bright in it for a second (a glasses frame's shutter closed, a finger over the lens), detection pauses, the boxes clear, and it says "Camera covered"; "Camera clear" when the picture is back. A street at night has lights, so it doesn't count. Asked for "status" while the camera is covered or off, it says "Camera covered: not watching" (or "Camera off: not watching") rather than a count of nothing, which would sound like a clear street. With `?native` but no helper running, it also says "Detector in slow mode" once after starting up. With the helper running on a Raspberry Pi, it also says "Power low" when the Pi reports under-voltage (the power bank or its cable sagging, which resets a Pi soon after): the helper reads the flag with `vcgencmd get_throttled`, checked every 15 seconds.

Press `L` (or tap **VOICE**) to give it spoken commands. It listens one of two ways, both on the device:

1. **The browser's own recognition**, but only where it can run on the device (`processLocally`, checked before the microphone opens): desktop Chrome and Edge 139+ and Firefox 160+ in December 2026. Say a short phrase, or start a longer one with "unit" ("unit, status report").
2. **Everywhere else, including phones, a recogniser you train.** Chrome on Android and Safari on iOS only offer server-side recognition, which the unit never uses. The first time you tap VOICE there, it asks you to say each of five commands three times: **flag, status, mute, speak, recent** ("recent" answers like "what was that": the last few vehicles seen). A training saved before "recent" was added is kept: the next time you start listening, it asks only for "recent". It keeps a compact acoustic fingerprint of each (MFCC features, not audio) in the browser's storage and matches what you say against them. Do the training somewhere quiet, in the voice you'll use. Hold VOICE (or press `K`) to train again; `Shift+K` deletes the training; `Esc` cancels it.

| Say | Does |
|---|---|
| "flag" / "mark" | Flag the current frame |
| "status" / "report" | Says what's in view, then the nearest vehicle or pedestrian and where: "2 vehicles, 1 pedestrian, 1 plate masked. Nearest: car, 20 degrees left, moving right" (bearing from the camera's axis, to 5 degrees) |
| "mute" / "speak" | Callouts off / on |
| "glasses", "style", "calibrate" | Same as `G`, `T`, `C` (browser recognition only) |
| "stop listening" | Microphone off (browser recognition only; otherwise tap VOICE) |
| "time", "battery", "which way" / "speed" | Says the time ("It's 7:42 AM"), the battery level ("Battery 73 percent, charging", where the browser reports it), or heading and speed from GPS and compass ("Heading northeast, 23 miles per hour") (browser recognition only) |
| "what was that" / "last seen" / "unit, what did I pass" | The last three vehicles from RECENT READS, newest first: "Last seen: red car, 12 seconds ago; white bus, 2 minutes ago". With the trained spotter, say "recent" |

While the microphone is open, the HUD shows `● MIC // ON-DEVICE` and the VOICE button lights up. Audio is processed as it arrives and dropped; it is never recorded or sent.

## Faster on a computer or a Raspberry Pi: `npm start`

```sh
npm start            # node tools/serve.mjs → http://localhost:8080/
```

[`tools/serve.mjs`](tools/serve.mjs) serves the app with the two headers that make the page *cross-origin isolated*, which lets ONNX Runtime run the detector on several CPU threads. GitHub Pages can't send them, so the live site uses one. Measured in the test suite (4-core container, real model, WebAssembly): **192 ms → 87 ms per pass**. The boot log says `WASM // 4 THREADS` when it's working. This is how the Phase 2 Raspberry Pi runs the app (in Chromium's kiosk mode). `localhost` counts as a secure page, so the camera works; a phone still needs HTTPS (above). `--no-isolate` turns the headers off for comparison. Faster still: run the model natively with `?native` (below).

## What works on this phone? SELF-TEST

Tap **SELF-TEST** on the start screen before ENGAGE. It lists, in the boot
log, what this device can do for Mobile Unit, so you can screenshot it:
HTTPS, the detector and how long one pass takes (so how many a second to
expect), threads, how many cameras the browser lists, whether gyro and
compass data arrive (it asks for motion access in the same tap), on-device
voices, which kind of voice commands you can use, Web Serial for a frame
IMU, battery, keeping the screen awake, and whether the app is cached for
offline starts. Nothing is uploaded or stored, and it doesn't open the camera.

## Choosing a camera

The rear camera is used unless you pick another: tap **CAMERA** on the boot screen to step through the cameras the browser lists (the first tap may ask for camera permission so it can see their names), ending back at REAR. The choice is remembered on the device. Browsers can give a camera a new id on a later visit, so it is found again by name; if it's unplugged, the rear camera is used and the boot log says so. Use it for a USB camera on a glasses frame: on a phone, check that the browser lists it at all (Apple documents USB cameras for iPad, not iPhone; on Android it varies).

## Offline and full-screen

After one visit with a connection, the app starts with no signal: a service worker ([`sw.js`](sw.js)) keeps the page, the model (about 14 MB) and ONNX Runtime on the phone. It stores code and the model only, never camera frames. The page itself is always fetched fresh when there is a connection, so updates show up straight away.

To get it without the browser's address bar (better in a headset), use **Share → Add to Home Screen** (iPhone) or **⋮ → Add to Home screen / Install app** (Android Chrome), then open it from the icon. It launches full-screen, with the options you last opened it with in the browser (for example `?hud&flip=y&hudrect=…`): set them up once in the browser, then use the icon.

`?nosw` removes the offline copy.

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
| `?model=coco` | Use the older COCO-SSD detector (80 classes, lighter download) instead of YOLO |
| `?fast` | Use the 320-pixel YOLO model: about 1.7× quicker, worse on small or distant objects |
| `?nogpu` | Run YOLO on WebAssembly even if the browser has WebGPU |
| `?noworker` | On WebAssembly, run YOLO on the page's main thread instead of a worker (for comparison; the HUD stutters) |
| `?theme=holo` / `?theme=unit` / `?theme=visor` | Pick the style for this visit. Glasses mode (`?hud`) uses visor unless this is given |
| `?hud` | **Glasses mode**: no video, black background, no scanlines or panels, larger and brighter type. Black is see-through on a beam splitter or birdbath, so only the HUD shows over the real world. `G` toggles it on a computer. |
| `?flip=x` / `y` / `xy` | Mirror the whole screen, for a reflector that flips the image |
| `?camflip=x` / `y` / `xy` | Undo a mirror in front of the camera (a periscope mirror flips its picture). Applied before detection, in saved frames and on screen. |
| `?calib=zoom,dx,dy` | Start glasses mode with this calibration, e.g. `?calib=0.8,0,-0.05`. Otherwise the last one saved with `C`. |
| `?frame=NAME` | Name the headset you are wearing, e.g. `?frame=reflector` or `?frame=xreal`. Each name keeps its own saved calibration, so switching headsets doesn't undo the other's. Letters, digits and `-`, up to 24. |
| `?hudrect=w,h` or `?hudrect=x,y,w,h` | Glasses mode: draw the HUD only inside this patch of the screen, the part you see through a magnifier lens. No x, y = centred. Values up to 1 are fractions of the screen, larger ones CSS px, e.g. `?hud&hudrect=120,120`. The top bar is hidden; while calibrating, the patch is outlined. |
| `?panel` | A strip across the top showing the camera's view left to right, with a mark for each thing found, and a list underneath: bearing from the camera's axis (`18°L`, `AHEAD`), what it is and whether it's moving, nearest first. No boxes on things. For glasses where the camera doesn't turn with your head (phone on your chest), so boxes couldn't line up with what you see. Works with or without `?hud`. |
| `?patchgrid` | Glasses mode: instead of the HUD, cover the screen in cells labelled with their centre (CSS px). Look through the lens and read the label in the middle of what you see. |
| `?hudat=x,y` | With `?hudrect=w,h`: centre the patch on that point, e.g. `?hud&hudrect=130,130&hudat=300,180` |
| `?hudscale=0.6` | Glasses mode: HUD size (default 1.35). Go small when looking through a lens. |
| `?detfps=8` | Cap detection at 8 passes a second. The HUD still draws every frame; the phone runs cooler and lasts longer, which matters in a headset. A flag is never held back. |
| `?detfps=auto` | Up to 10 passes a second, fewer when the phone runs hot (each pass slows down) or the battery is low and not charging (where the browser reports it: Chrome on Android). It remembers the phone's best speed between visits, so a phone that is already hot when you start is still caught. A toast says when and why it changes; the CAM line shows `ECO`. |
| `?gyro=off` / `?gyro=alpha,-beta` | Gyro reprojection is on by default: between detections, boxes and plate masks move by how far the phone has turned, so they stay on things when you turn your head. `auto` assumes the phone upright or on its side with the camera looking ahead; for another mount, name the rotation rates (and signs) that pan the picture in x and y. |
| `?voice` | Start with spoken callouts on |
| `?listen` | Start listening for spoken commands when you tap ENGAGE |
| `?imu=serial` | Phase 2 frames: read head motion from an IMU on the glasses frame over USB serial (Web Serial; Chromium on a computer or Raspberry Pi). Pick the port once at ENGAGE. Head turns then drive the reprojection instead of the phone's gyro. Protocol in [`js/imu.js`](js/imu.js). |
| `?rig=pi` | The Phase 2 glasses in one flag: a Raspberry Pi 5 in Chromium kiosk mode driving a 1080p micro-OLED. Same as `?hud&panel&hudscale=2&detfps=auto&imu=serial&autostart&native`; anything you also put in the URL wins. `hudscale=2` because through a birdbath optic the default text is too small to read at a glance (sums in the glasses repo's power budget). |
| `?rig=ear` | The low-profile audio-only glasses in one flag: camera, mic and open-ear speakers on the frame, no display, same Raspberry Pi puck. Same as `?voice&listen&cue&autostart&native&detfps=auto&nodraw`: speaks callouts with a panned cue tone, listens for commands, starts without a tap, and draws nothing. |
| `?cue` | A short tone just before each spoken callout, panned to the side the thing is on (left ear for a car on the left), lower for vehicles, higher for pedestrians. Made with Web Audio on the device. For stereo speakers or earbuds. |
| `?earcheck` | At start, says "Left ear" and beeps twice on the left, then the same on the right. A beep in the wrong ear means the speaker wires are swapped; silence on one side, a loose wire. `?rig=ear` does this by itself on its first start (then remembers), before any voice training. |
| `?approach` | Off by default, for testing. A vehicle whose box is growing fast enough to reach the camera within about 3 seconds is called out at once, cutting in: "car approaching, left". It uses only how fast the box grows (time to contact = size / rate of growth, Lee 1976), so it needs no distance or speed, but walking briskly toward a parked car looms the same way: try it standing still at a kerb first. Once per approach. On screen, the car's card turns red and its status reads APPROACHING. |
| `?voicepack=NAME` | Say the fixed lines (callouts, approach warnings, camera, power, start-up) with recorded clips from `voice/NAME/` instead of the device's synthesised voice. A clip leans toward the side the thing is on, so "car, left" comes mostly from the left ear. Lines the pack lacks, such as the time or a status report, still use the on-device voice, and so does everything if the pack doesn't load (the boot log says which). Make a pack once with [`tools/make_voicepack.mjs`](tools/make_voicepack.mjs) (94 lines, about 1,700 characters), using NVIDIA NIM text to speech (Magpie TTS, hosted on build.nvidia.com with an `NVIDIA_API_KEY`, or your own NIM container with `--url`) or ElevenLabs (`--engine elevenlabs`). Only the lines' text goes to the engine, at recording time. When the glasses play the clips, they are local files and nothing is sent. |
| `?nodraw` | No screen to look at: the HUD isn't drawn and the video is hidden (it keeps playing for the detector). Detection, tracking, RECENT READS and voice all keep running, so "what was that" still works. Voice training speaks its prompts ("Say flag, 1 of 3") and takes each sample only after the prompt has finished, so it needs no screen; with `?rig=ear` and no saved training it starts by itself. |
| `?autostart` | Open the camera as soon as the page loads, without tapping ENGAGE: for a kiosk with no screen to tap, whose browser grants the camera without asking (a Chromium policy). A phone browser usually refuses, and the button stays. If the camera can't be opened (a glasses frame's kill switch is off), it says "Camera off" (with callouts on) and tries again every 3 seconds, then "Camera on". On any rig, a camera that drops out while running (switch flipped, cable pulled) is handled the same way: detection pauses, the boxes clear, and it comes back by itself. So is one that stays connected but stops sending pictures for 3 seconds (it says "Camera stalled", lets the camera go and opens it again), so the detector never keeps finding a car in a frozen frame. |
| `?native` | Run the detector natively instead of in the browser: [`tools/native_detect.py`](tools/native_detect.py) runs the same model with the native ONNX Runtime on this machine, reached through `npm start -- --native 8081` (same origin; it listens on 127.0.0.1 only, keeps nothing, and frames never leave the machine). Same boxes, faster: 116 → 65 ms a pass on the 4-core test server, more on a Raspberry Pi where the model itself is most of the time. If the server was started with `--native` but the helper is still starting (a few seconds at power-up on a Pi), the page waits up to 15 s for it; otherwise it falls back to the browser, with a line in the boot log. Needs Python with numpy and onnxruntime. |
| `?imuaxes=z,-y` | Which IMU rates pan the picture in x and y (default `z,-y`: IMU x forward, y left, z up) |
| `?cam=2` | Use the second camera the browser lists (same as tapping CAMERA on the boot screen) |
| `?nosw` | Remove the offline copy (service worker and its cache) and load everything from the network |

Combine them with `&`, e.g. `?weather&units=metric`.

## Make it yours

Edit [`js/config.js`](js/config.js):

- `host`: your car's name, trim, body, paint colour, engine, drivetrain, and the list of features the cabin scan "finds". `paint` must be one of the colour names in `analyze.js` (RED, BLUE, GRAY, WHITE, BLACK, SILVER, …). The `HOOD // … PAINT` feature is confirmed when that colour fills the bottom of the frame.
- `detector.minScore`: raise it for fewer false boxes, lower it to catch more.
- `OIV7_MAP` in [`js/yolo.js`](js/yolo.js): which of the 601 Open Images classes reach the HUD, and what they're called.
- `operator`: the size and shape thresholds for telling your hand from a pedestrian.
- `cameraFovLong`: nudge it if the sun marker sits off from the real sun.

## How it's built

Plain HTML, CSS and JavaScript modules. There is no build step.

```
.
├── index.html        page skeleton: video, canvas, top bar, bottom panel, boot screen
├── tools/serve.mjs   local server with cross-origin isolation (multi-threaded detector)
├── tools/native_detect.py  native detector for ?native (Raspberry Pi), localhost only
├── tools/make_voicepack.mjs  records a ?voicepack once with NVIDIA NIM or ElevenLabs (your own key)
├── sw.js             service worker: offline copy of the app, model and runtime (never frames)
├── manifest.webmanifest  home-screen install: full-screen, icons in icons/
├── css/hud.css       palette, layout, scanlines, grain, blinking REC
├── js/main.js        boot, detection loop, scene cues, 4 Hz status tick, render loop
├── js/config.js      settings and the host vehicle profile
├── js/camera.js      rear camera (getUserMedia) or a local clip
├── js/detector.js    picks the detector; COCO-SSD fallback; hand rule
├── js/yolo.js        YOLOv8n Open Images over ONNX Runtime Web: preprocessing, decode, NMS, class map
├── js/plates.js      plate masks for the HUD, thumbnails and flagged frames
├── js/voice.js       spoken callouts (on-device voices or a recorded ?voicepack) and spoken commands (on-device recognition)
├── js/kws.js         trainable command spotter for browsers without on-device recognition: MFCC, DTW, voice activity
├── js/tracker.js     IoU tracking, IDs, re-identification, PARKED/MOVING
├── js/flags.js       flagged-frame storage (IndexedDB) and ZIP export
├── js/analyze.js     downscaled frame, vehicle colour, sky/grass/tree/cabin cues
├── js/host.js        staged host-vehicle identification
├── js/sensors.js     GPS, compass/tilt, gyro (head turns), optional weather
├── js/imu.js         frame IMU over Web Serial (Phase 2 glasses)
├── js/sun.js         sun elevation/azimuth and time to sunset
├── js/hud.js         canvas drawing: both styles' markers, typed-out cards, reticles, gauges
├── js/panels.js      DOM updates for the top bar and bottom panel
├── models/           the ONNX models and where they came from (see models/README.md)
├── tests/            end-to-end tests (Playwright)
└── BRIEF.md          the original brief
```

Detection and drawing run on separate loops. Detection runs as fast as the phone allows, on a 416-pixel-wide copy of the frame. Drawing runs every display frame and glides each box toward its latest position, so the HUD stays smooth even when detection is slower. The CAM line shows the live detector rate and backend (`DET 18FPS WEBGPU`).

The YOLO model (14 MB) is served from this site; ONNX Runtime Web loads from jsDelivr. WebGPU is used where the browser has it (Safari on iOS 26, recent Chrome), WebAssembly otherwise. On WebAssembly the model runs in a worker, so drawing stays at the display's frame rate while detection works in the background (measured in headless Chromium: 60 fps HUD with the worker, 5 fps without, both at 5 detections a second). If ONNX Runtime fails to load, the app falls back to COCO-SSD (TensorFlow.js, from jsDelivr and Google's model storage). After the first visit the browser cache serves everything.

The model licence is AGPL-3.0 (Ultralytics). See [`models/README.md`](models/README.md).

## Tests

```bash
npm install
npx playwright install chromium   # once
npm test
```

The suite opens the app in headless Chromium with a fake camera. Most tests stub the detector so results are repeatable: COCO-SSD tests feed boxes through a fake TensorFlow.js, and YOLO tests feed a fake model output through a fake ONNX Runtime. One test runs the real YOLO model on [`tests/fixtures/street.jpg`](tests/fixtures/) and checks that it finds a vehicle and people. It covers boot, the status bar, the operator rule, recent reads, flag/export, plate masking, the detector fallback, mode switching, glasses mode with calibration (keys and touch) and the lens patch, offline start (the real detector boots from the service worker's cache with the server and CDN gone), and voice: the speech APIs are stubbed so the tests can check that only an on-device voice speaks and that server-only recognition is never started. The trainable spotter is tested on synthetic speech (`tests/fixtures/voice`, made with espeak-ng): held-out recordings, some in traffic-like noise, must all be recognised and other words ignored, and one test trains it in the app through a fake microphone and then flags a frame by voice.

## Status

Working, and covered by 71 automated tests (see above). Testing so far has been in headless and desktop Chromium, with fake cameras playing synthetic scenes and a real street photo, at a phone-sized viewport. There, the real YOLO model takes 180–200 ms a pass on single-threaded WebAssembly, and the HUD holds 60 fps because detection runs in a worker. Served with `npm start` (cross-origin isolated, 4 threads) it takes about 87 ms. It has not been run on a real iPhone yet, so the 15+ fps target from the brief is unverified. Check the `DET` figure in the CAM line on the phone.

## Ideas for next

- Zero-shot make/model labels with a small CLIP-style model (brief step 4, "later").
- Fine-tune the YOLO model on your flagged frames (correct the boxes in CVAT, train with Ultralytics, export to ONNX the same way as in `models/README.md`).
- Record the composited HUD and video to a file with `canvas.captureStream()` and `MediaRecorder`, so REC actually records.
- A neural keyword spotter (small ONNX model) for speaker-independent voice commands, if the trained one proves too fussy outdoors.
