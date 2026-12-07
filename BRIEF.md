# Project: "Mobile Unit" – live recognition HUD (built for fun)

Goal: a phone-browser web app that opens the rear camera and draws a
sci-fi / surveillance-style HUD over the live feed. Useless on purpose;
the point is the hardware + software clash and the look.

The reference screenshots are not included in this repository. Style came from a
screen recording of a phone mounted in a red Dodge Challenger.

## What the reference HUD does
- Top bar: "MOBILE UNIT", blinking red REC dot, timestamp + CST, GPS lock,
  speed/moving state, plates count, "identified" count, device + weather line.
- Detected cars get a bracket box and a small dark label card:
  `VEH 001 // HYUNDAI ELANTRA`, gen, colour, class, status (PARKED/MOVING),
  plate = masked (`▮▮▮▮▮▮`), confidence.
- Nature/sky tagging: deciduous tree (leaf-off), conifer, turfgrass,
  sun position/elevation, cloud deck.
- Interior recognition when the camera turns inward: centre stack, wheel
  badge, TFT cluster, "host vehicle" confirmed.
- Bottom panel: "RECENT READS" thumbnails of past detections with labels,
  plus a "HOST VEHICLE" spec readout.
- Palette: near-black cards, thin white/green/red hairlines, tiny
  monospace caps text, red crosshair at frame centre.

## Build plan
1. Static page, mobile portrait, getUserMedia (facingMode: environment).
2. On-device detection in the browser (TensorFlow.js COCO-SSD or
   ONNX/YOLO via WebGPU). No server, nothing leaves the phone.
3. Canvas overlay: brackets, label cards, scanline/noise, top status bar.
4. Make/model/colour: start with coarse class (car/truck/person) + dominant
   colour sampled from the box; optional CLIP-style zero-shot labels later.
5. Recent reads strip: crop each new track to a thumbnail, keep last ~6.
6. Sensors: Geolocation for speed/GPS lock, DeviceOrientation for heading.
7. Privacy: never read or store plates; always show masked.

## Constraints
- Single-folder project, plain HTML/JS or Vite. Must run over HTTPS
  (camera needs it) – note how to test on a phone.
- Keep it fast: aim 15+ fps on a recent iPhone.
