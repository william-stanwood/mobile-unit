// Video sources: the rear camera, or a local clip for testing on a desktop.

export async function startCamera(video) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('CAMERA API UNAVAILABLE (PAGE MUST BE HTTPS)');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30, max: 30 },
    },
  });
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  await ready(video);
  const s = stream.getVideoTracks()[0].getSettings();
  return {
    kind: 'camera',
    // Short form like "720P30" so the detector rate after it stays on screen.
    label: `${Math.min(video.videoWidth, video.videoHeight)}P${Math.round(s.frameRate || 30)}`,
  };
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
