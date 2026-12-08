// Video sources: the rear camera, or a local clip for testing on a desktop.

// choice: { id, label } of a camera chosen with the CAMERA button (e.g. a USB
// camera on the glasses frame); otherwise the rear camera. Browsers may give
// a camera a new id on a later visit, so if the id is gone the camera is found
// again by its name; if that fails too, the rear camera is used.
export async function startCamera(video, choice = null) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('CAMERA API UNAVAILABLE (PAGE MUST BE HTTPS)');
  }
  const base = {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30, max: 30 },
  };
  const open = (id) => navigator.mediaDevices.getUserMedia({ audio: false, video: { ...base, deviceId: { exact: id } } });
  const missing = (e) => ['OverconstrainedError', 'NotFoundError', 'NotReadableError'].includes(e.name);
  let stream = null;
  let fellBack = false;
  if (choice?.id) {
    try {
      stream = await open(choice.id);
    } catch (e) {
      if (!missing(e)) throw e;
    }
  }
  stream ??= await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...base, facingMode: { ideal: 'environment' } } });
  if (choice && stream.getVideoTracks()[0].getSettings().deviceId !== choice.id) {
    // Permission is granted now, so names are visible: look for it by name.
    const same = (await listCameras()).find((c) => c.label === choice.label && c.id);
    const current = stream.getVideoTracks()[0];
    if (same && same.id !== current.getSettings().deviceId) {
      current.stop();
      try {
        stream = await open(same.id);
        choice.id = same.id; // the caller may store the new id
      } catch (e) {
        if (!missing(e)) throw e;
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...base, facingMode: { ideal: 'environment' } } });
        fellBack = true;
      }
    } else if (!same) fellBack = true;
  }
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  await ready(video);
  const track = stream.getVideoTracks()[0];
  const s = track.getSettings();
  return {
    kind: 'camera',
    name: track.label || 'CAMERA',
    fellBack,
    // Short form like "720P30" so the detector rate after it stays on screen.
    label: `${Math.min(video.videoWidth, video.videoHeight)}P${Math.round(s.frameRate || 30)}`,
  };
}

// The cameras this device has. Before camera permission some browsers hide
// their ids and names; unlock() asks for permission once (from a tap) so the
// list is complete.
export async function listCameras({ unlock = false } = {}) {
  const md = navigator.mediaDevices;
  if (!md?.enumerateDevices) return [];
  let cams = (await md.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  if (unlock && cams.some((c) => !c.deviceId || !c.label)) {
    try {
      const s = await md.getUserMedia({ video: true, audio: false });
      s.getTracks().forEach((t) => t.stop());
      cams = (await md.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    } catch {
      // no permission: keep the anonymous list
    }
  }
  return cams.map((c, i) => ({ id: c.deviceId, label: c.label || `CAMERA ${i + 1}` }));
}

export async function startClip(video, file) {
  video.srcObject = null;
  video.src = URL.createObjectURL(file);
  video.loop = true;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  await ready(video);
  return { kind: 'clip', name: file.name, label: `CLIP ${Math.min(video.videoWidth, video.videoHeight)}P` };
}

function ready(video) {
  return new Promise((resolve) => {
    if (video.videoWidth) return resolve();
    video.addEventListener('loadedmetadata', () => resolve(), { once: true });
  });
}

/**
 * Draw part of the camera image, undoing a mirror in the optics first.
 * flip: '', 'x', 'y' or 'xy' (?camflip). The source rectangle is given in
 * un-mirrored coordinates, so callers never have to think about the mirror.
 */
export function drawVideo(ctx, src, flip, sx, sy, sw, sh, dx, dy, dw, dh) {
  const fx = flip.includes('x');
  const fy = flip.includes('y');
  const vw = src.videoWidth || src.width;
  const vh = src.videoHeight || src.height;
  ctx.save();
  ctx.translate(fx ? dx + dw : dx, fy ? dy + dh : dy);
  ctx.scale(fx ? -1 : 1, fy ? -1 : 1);
  ctx.drawImage(src, fx ? vw - sx - sw : sx, fy ? vh - sy - sh : sy, sw, sh, 0, 0, dw, dh);
  ctx.restore();
}
