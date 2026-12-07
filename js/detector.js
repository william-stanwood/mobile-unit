// On-device object detection with TensorFlow.js + COCO-SSD.
// The libraries come from <script> tags in index.html; frames never leave the phone.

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

export async function loadDetector(base) {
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
        out.push({ ...m, coco: p.class, score: p.score, box: [x / w, y / h, bw / w, bh / h] });
      }
      return out;
    },
  };
}
