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
