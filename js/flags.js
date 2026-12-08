// "Flag this": save the current frame plus what the HUD thought it saw, so
// real mistakes can be collected and labelled later. Everything stays in this
// browser (IndexedDB) until you export it as a ZIP. Location is never saved.

const DB_NAME = 'mobile-unit';
const STORE = 'flags';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}

export class FlagStore {
  async init() {
    this.db = await openDb();
    this.count = await run(this.db, 'readonly', (s) => s.count());
    return this;
  }

  async add(record) {
    await run(this.db, 'readwrite', (s) => s.add(record));
    this.count++;
  }

  all() {
    return run(this.db, 'readonly', (s) => s.getAll());
  }

  async clear() {
    await run(this.db, 'readwrite', (s) => s.clear());
    this.count = 0;
  }
}

// ------------------------------------------------------------ export

// Builds a ZIP of every flagged frame:
//   images/flag-0001.jpg …
//   annotations.json   COCO format: the detector's boxes, ready to import into
//                      a labelling tool (e.g. CVAT) and correct by hand
//   flags.json         what the HUD called each box, scene mode, clip time
//   README.txt
export async function buildExport(records) {
  const files = [];
  const coco = {
    info: { description: 'Mobile Unit flagged frames', date_created: new Date().toISOString() },
    images: [],
    annotations: [],
    categories: [],
  };
  const catIds = new Map();
  const meta = [];
  let annId = 1;

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    const n = String(i + 1).padStart(4, '0');
    const fileName = `images/flag-${n}.jpg`;
    files.push({ name: fileName, data: new Uint8Array(await r.jpeg.arrayBuffer()) });
    coco.images.push({ id: i + 1, file_name: fileName.slice('images/'.length), width: r.width, height: r.height });

    for (const d of r.dets) {
      if (!catIds.has(d.model)) {
        catIds.set(d.model, catIds.size + 1);
        coco.categories.push({ id: catIds.get(d.model), name: d.model });
      }
      const [x, y, w, h] = d.bbox;
      coco.annotations.push({
        id: annId++,
        image_id: i + 1,
        category_id: catIds.get(d.model),
        bbox: [x, y, w, h].map((v) => Math.round(v * 10) / 10),
        area: Math.round(w * h),
        iscrowd: 0,
        score: Math.round(d.score * 1000) / 1000,
        hud_label: d.hud,
      });
    }

    meta.push({
      file: fileName,
      flagged_at: r.time,
      source: r.source,
      clip: r.clip || undefined,
      clip_time_s: r.clipTime ?? undefined,
      scene: r.scene,
      detections: r.dets.map((d) => ({ model_class: d.model, hud_label: d.hud, score: d.score, bbox: d.bbox })),
    });
  }

  const enc = new TextEncoder();
  files.push({ name: 'annotations.json', data: enc.encode(JSON.stringify(coco, null, 1)) });
  files.push({ name: 'flags.json', data: enc.encode(JSON.stringify(meta, null, 1)) });
  files.push({ name: 'README.txt', data: enc.encode(README) });
  return zip(files);
}

const README = `Mobile Unit - flagged frames

images/            the frames you flagged, full camera resolution
annotations.json   the detector's boxes in COCO format. Import into a
                   labelling tool and fix them: CVAT -> Create task ->
                   add the images -> Actions -> Upload annotations ->
                   "COCO 1.0" -> annotations.json
flags.json         what the HUD called each box (e.g. a "person" box the
                   HUD showed as OPERATOR or PEDESTRIAN), the scene mode,
                   and for clips the time in the video

These images can contain people and licence plates. Keep them on your
own machines.
`;

// Minimal ZIP writer (no compression: JPEGs are already compressed).
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(files) {
  const enc = new TextEncoder();
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [];
  const central = [];
  let offset = 0;

  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.length;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(local, name, f.data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, dosTime, true);
    cen.setUint16(14, dosDate, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, size, true);
    cen.setUint32(24, size, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(cen, name);

    offset += 30 + name.length + size;
  }

  const cdSize = central.reduce((n, p) => n + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);

  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}
