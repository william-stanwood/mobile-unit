// On-device object detection. YOLOv8n Open Images (js/yolo.js) by default;
// TensorFlow.js + COCO-SSD as the fallback, or with ?model=coco.
// Frames never leave the phone.

import { loadYolo } from './yolo.js';

const TF_URL = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js';
const COCO_URL = 'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js';

function script(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('DETECTOR LIBRARIES DID NOT LOAD'));
    document.head.append(s);
  });
}

// cfg: CONFIG.detector. log: boot-log writer.
export async function loadDetector(cfg, log) {
  if (cfg.model !== 'coco') {
    try {
      log?.('LOADING DETECTOR // YOLOV8N OPEN IMAGES...');
      return await loadYolo(cfg.yolo, log);
    } catch (e) {
      console.warn(e);
      log?.(`YOLO OFFLINE // ${String(e.message || e).toUpperCase().slice(0, 60)}`, 'bad');
    }
  }
  log?.('LOADING DETECTOR // COCO-SSD...');
  await script(TF_URL);
  await script(COCO_URL);
  return loadCoco(cfg.base);
}

// COCO classes we care about, and how the HUD names them.
const CLASS_MAP = {
  car: { kind: 'veh', short: 'CAR', cls: 'PASSENGER CAR' },
  truck: { kind: 'veh', short: 'TRUCK', cls: 'TRUCK // PICKUP' },
  bus: { kind: 'veh', short: 'BUS', cls: 'BUS' },
  motorcycle: { kind: 'veh', short: 'MOTO', cls: 'MOTORCYCLE' },
  bicycle: { kind: 'veh', short: 'BIKE', cls: 'BICYCLE' },
  person: { kind: 'ped', short: 'PED', cls: 'PEDESTRIAN' },
  'traffic light': { kind: 'obj', short: 'SIGNAL', cls: 'TRAFFIC SIGNAL' },
  'stop sign': { kind: 'obj', short: 'SIGN', cls: 'STOP SIGN' },
  'fire hydrant': { kind: 'obj', short: 'HYDRANT', cls: 'FIRE HYDRANT' },
  'parking meter': { kind: 'obj', short: 'METER', cls: 'PARKING METER' },
  bench: { kind: 'obj', short: 'BENCH', cls: 'BENCH' },
  bird: { kind: 'bio', short: 'BIRD', cls: 'AVIAN' },
  cat: { kind: 'bio', short: 'CAT', cls: 'FELINE' },
  dog: { kind: 'bio', short: 'DOG', cls: 'CANINE' },
  'potted plant': { kind: 'bio', short: 'PLANT', cls: 'POTTED PLANT' },
  tv: { kind: 'host', short: 'DISPLAY', cls: 'CENTER STACK' },
  laptop: { kind: 'host', short: 'DISPLAY', cls: 'CENTER STACK' },
  'cell phone': { kind: 'host', short: 'HANDSET', cls: 'HANDSET' },
};

// Is this "person" box really the operator's hand or arm? COCO's "person"
// covers any body part, so a hand near the lens comes back as a person.
// box: normalised [x, y, w, h]; aspect: frame height / width in pixels.
export function isOperator(box, aspect, o) {
  const [x, y, w, h] = box;
  const area = w * h;
  const edge = x < o.edge || y < o.edge || x + w > 1 - o.edge || y + h > 1 - o.edge;
  const upright = (h * aspect) / w > o.uprightRatio;
  if (area >= o.bigArea) return true;
  if (upright) return false;
  return area >= o.area || (edge && area >= o.edgeArea);
}

async function loadCoco(base) {
  const tf = window.tf;
  const cocoSsd = window.cocoSsd;
  if (!tf || !cocoSsd) throw new Error('DETECTOR LIBRARIES DID NOT LOAD');
  try {
    await tf.setBackend('webgl');
  } catch {
    /* fall back to whatever tf picks */
  }
  await tf.ready();
  const model = await cocoSsd.load({ base });

  // Warm-up pass so the first real frame does not stall while shaders compile.
  const warm = document.createElement('canvas');
  warm.width = 320;
  warm.height = 180;
  await model.detect(warm);

  return {
    name: 'COCO-SSD',
    backend: tf.getBackend().toUpperCase(),
    // source: a canvas. Returns boxes normalised to 0..1 of the source size.
    async detect(source, maxBoxes, minScore) {
      const preds = await model.detect(source, maxBoxes, minScore);
      const w = source.width;
      const h = source.height;
      const out = [];
      for (const p of preds) {
        const m = CLASS_MAP[p.class];
        if (!m) continue;
        const [x, y, bw, bh] = p.bbox;
        out.push({ ...m, label: p.class, score: p.score, box: [x / w, y / h, bw / w, bh / h] });
      }
      return out;
    },
  };
}
