// Background worker for the person cut-out, so segmentation never blocks hands or panels.
// Gets camera frames as ImageBitmaps, returns a soft alpha mask (Uint8, 0–255).
// Picks the best setup this machine can run fast: it tries, in order,
//   detailed model on the GPU → light model on the GPU → light model on the CPU,
// and moves on whenever one fails to start or averages more than ~45 ms a frame.
// Classic worker: MediaPipe's loader needs importScripts. The bundle is served by Claw's server.
self.exports = {}; self.module = { exports: self.exports };
if (typeof document === 'undefined') self.document = {}; // MediaPipe probes document for touch support
importScripts('/vendor/vision_bundle.js');

(() => {
  const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
  const lib = self.module.exports.FilesetResolver ? self.module.exports : self.exports;
  const MODELS = {
    multi: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite',
    selfie: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
  };
  const PLAN = [['multi', 'GPU'], ['selfie', 'GPU'], ['selfie', 'CPU']];
  let step = -1, seg = null, kind = '', files = null, times = [], prev = null, ts = 0;

  async function next() {
    files ||= await lib.FilesetResolver.forVisionTasks(`${MP}/wasm`);
    while (++step < PLAN.length) {
      const [which, delegate] = PLAN[step];
      try {
        seg?.close?.(); seg = null;
        seg = await lib.ImageSegmenter.createFromOptions(files, { baseOptions: { modelAssetPath: MODELS[which], delegate }, runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true });
        kind = which; times = []; prev = null;
        postMessage({ type: 'model', kind: `${which}/${delegate}` });
        return true;
      } catch (err) { postMessage({ type: 'error', message: `${which}/${delegate}: ${err}` }); }
    }
    return false;
  }

  self.onmessage = async (e) => {
    const d = e.data;
    if (d.type === 'init') { if (await next()) postMessage({ type: 'ready' }); return; }
    if (d.type !== 'frame' || !seg) { d.bitmap?.close?.(); postMessage({ type: 'skip' }); return; }
    const t0 = performance.now();
    let sent = false;
    try {
      ts = Math.max(ts + 1, d.ts | 0);
      const r = seg.segmentForVideo(d.bitmap, ts);
      const m = r.confidenceMasks?.[0];
      if (m) {
        const w = m.width, h = m.height, n = w * h, a = m.getAsFloat32Array();
        // multiclass: mask 0 is background → person = 1 − background. selfie: mask 0 is the person.
        if (!prev || prev.length !== n) prev = new Float32Array(n);
        for (let i = 0; i < n; i++) { const v = kind === 'multi' ? 1 - a[i] : a[i]; prev[i] = prev[i] * 0.25 + v * 0.75; }
        const out = new Uint8ClampedArray(n);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          let s = 0, c = 0;
          for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; s += prev[yy * w + xx]; c++; } }
          const v = (s / c - 0.52) / 0.2; // tight edge: unsure areas (wall around you) drop out
          out[y * w + x] = v <= 0 ? 0 : v >= 1 ? 255 : v * v * (3 - 2 * v) * 255;
        }
        postMessage({ type: 'mask', w, h, alpha: out.buffer, ms: performance.now() - t0 }, [out.buffer]);
        sent = true;
      }
      r.close?.();
    } catch (err) { postMessage({ type: 'error', message: String(err) }); }
    d.bitmap.close?.();
    if (!sent) postMessage({ type: 'skip' });
    // Skip the first (warm-up) frame, then judge speed over 5 frames.
    times.push(performance.now() - t0);
    if (times.length === 6 && times.slice(1).reduce((x, y) => x + y) / 5 > 45 && step < PLAN.length - 1) await next();
  };
})();
