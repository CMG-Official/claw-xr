// Fallback person cut-out (used only if the GPU path in person.js can't start): worker-based.
// • Segmentation runs in a background worker (segworker.js), so it never stalls your hands or panels.
// • Every screen frame, the LIVE camera image is drawn through the latest mask.
// • A mask that's gone stale (worker behind or stuck) is never drawn — the cut-out fades out instead of
//   leaving a ghost of where you were — and a stuck worker is restarted automatically.
import { $, W, H, api } from './ui.js';

const SCALE = 0.6;      // person canvas resolution vs screen
const STALE_MS = 220;   // older masks aren't drawn
let worker = null, ready = false, active = false, cam = null, raf = 0, inflight = 0, maskAt = 0, restarts = 0;
const stats = { masks: 0, ms: 0, model: '', errors: 0 };
const canvas = () => $('#person');
const maskC = document.createElement('canvas');

function startWorker() {
  worker?.terminate();
  ready = false; inflight = 0;
  worker = new Worker('/js/segworker.js');
  worker.onmessage = (e) => {
    const d = e.data;
    if (d.type === 'ready') ready = true;
    else if (d.type === 'mask') {
      inflight = 0;
      if (maskC.width !== d.w || maskC.height !== d.h) { maskC.width = d.w; maskC.height = d.h; }
      const a = new Uint8ClampedArray(d.alpha), img = new ImageData(d.w, d.h);
      for (let i = 0; i < a.length; i++) img.data[i * 4 + 3] = a[i];
      maskC.getContext('2d').putImageData(img, 0, 0);
      maskAt = performance.now(); stats.masks++; stats.ms = stats.ms * 0.9 + (d.ms || 0) * 0.1;
    } else if (d.type === 'skip') inflight = 0;
    else if (d.type === 'error') { inflight = 0; stats.errors++; console.warn('cut-out:', d.message); }
    else if (d.type === 'model') stats.model = d.kind;
  };
  worker.onerror = () => { stats.errors++; inflight = 0; };
  worker.postMessage({ type: 'init' });
}

export async function setPersonLayer(on, video) {
  cam = video || cam || $('#cam');
  active = on;
  canvas().classList.toggle('on', on);
  cancelAnimationFrame(raf); raf = 0;
  if (!on) { clear(); maskAt = 0; return; }
  if (!worker) startWorker();
  raf = requestAnimationFrame(loop);
}
function clear() { const c = canvas(); c.getContext('2d').clearRect(0, 0, c.width, c.height); }

let lastFrame = -1;
async function feed() {
  const now = performance.now();
  // Watchdog: a frame that never came back means the worker is stuck — restart it.
  if (inflight && now - inflight > 1500) { if (restarts++ < 5) startWorker(); return; }
  if (!ready || inflight || !cam || cam.readyState < 2 || cam.currentTime === lastFrame) return;
  lastFrame = cam.currentTime; inflight = now;
  try {
    let bmp;
    try { bmp = await createImageBitmap(cam, { resizeWidth: 512, resizeHeight: Math.round(512 * cam.videoHeight / cam.videoWidth) }); }
    catch { bmp = await createImageBitmap(cam); }
    worker.postMessage({ type: 'frame', bitmap: bmp, ts: Math.round(now) }, [bmp]);
  } catch { inflight = 0; }
}

function loop() {
  raf = active ? requestAnimationFrame(loop) : 0;
  feed();
  const c = canvas();
  const age = performance.now() - maskAt;
  // Stale mask → fade the cut-out away rather than drawing you where you no longer are.
  c.style.opacity = !maskAt ? 0 : age < STALE_MS ? 1 : Math.max(0, 1 - (age - STALE_MS) / 200);
  if (!maskAt || age > STALE_MS + 200 || !cam || cam.readyState < 2) return;
  const cw = Math.round(W() * SCALE), ch = Math.round(H() * SCALE);
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
  const g = c.getContext('2d');
  const vw = cam.videoWidth, vh = cam.videoHeight, sc = Math.max(cw / vw, ch / vh);
  const dw = vw * sc, dh = vh * sc, dx = (cw - dw) / 2, dy = (ch - dh) / 2;
  g.save();
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, cw, ch);
  g.setTransform(-1, 0, 0, 1, cw, 0); // mirror like the background video
  g.drawImage(cam, dx, dy, dw, dh);
  g.globalCompositeOperation = 'destination-in';
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(maskC, dx, dy, dw, dh);
  g.restore();
}

// Report how the cut-out is doing to Claw's log (~every 5 s while it runs), for troubleshooting.
setInterval(() => {
  if (!active) return;
  api('log', { what: 'cutout', model: stats.model, masksPer5s: stats.masks, avgMs: Math.round(stats.ms), errors: stats.errors, restarts, ready }).catch(() => {});
  stats.masks = 0;
}, 5000);
