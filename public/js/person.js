// Person cut-out: lets panels sit *behind* you.
// MediaPipe Image Segmenter on the GPU + GPU compositing (MediaPipe's own DrawingUtils):
// for every camera frame, the segmenter finds you and the same frame is drawn through that mask,
// all inside one WebGL canvas. Mask and picture always come from the same frame, so there's no lag,
// no ghost of where you were, and nothing is copied back to the CPU.
// If WebGL2 / the GPU path isn't available, it falls back to the worker version (person-worker.js).
import { $, api } from './ui.js';

const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODELS = {
  multi: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite',
  selfie: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
};
let comp = null, seg = null, du = null, kind = '', loading = null, active = false, cam = null, vfc = 0, raf = 0, fallback = null, lastT = -1;
const stats = { frames: 0, ms: 0, slow: 0 };
const glCanvas = () => $('#person-gl');

async function load(which = 'selfie') {
  const V = await import(`${MP}/vision_bundle.mjs`);
  const files = await V.FilesetResolver.forVisionTasks(`${MP}/wasm`);
  seg?.close?.();
  seg = await V.ImageSegmenter.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODELS[which], delegate: 'GPU' },
    canvas: glCanvas(), runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true,
  });
  const gl = glCanvas().getContext('webgl2');
  if (!gl) throw new Error('no webgl2');
  du = new V.DrawingUtils(gl);
  try { comp = makeCompositor(gl); } catch (e) { console.warn('cut-out shader:', e); comp = null; }
  kind = which; stats.slow = 0;
}

export async function setPersonLayer(on, video) {
  cam = video || cam || $('#cam');
  active = on;
  if (fallback) return fallback.setPersonLayer(on, cam);
  glCanvas().classList.toggle('on', on);
  stop();
  if (!on) return;
  try { loading ||= load(localStorage.getItem('claw.cutout') || 'selfie'); await loading; }
  catch (e) {
    console.warn('GPU cut-out unavailable, using the worker version:', e);
    glCanvas().classList.remove('on');
    fallback = await import('./person-worker.js');
    return fallback.setPersonLayer(on, cam);
  }
  if (active) schedule();
}

function stop() { if (vfc && cam?.cancelVideoFrameCallback) cam.cancelVideoFrameCallback(vfc); cancelAnimationFrame(raf); vfc = raf = 0; }
// Run once per new camera frame (requestVideoFrameCallback), else once per screen frame.
function schedule() { if (cam.requestVideoFrameCallback) vfc = cam.requestVideoFrameCallback(frame); else raf = requestAnimationFrame(frame); }

function frame() {
  if (!active) return;
  schedule();
  if (!seg || cam.readyState < 2 || cam.currentTime === lastT) return;
  lastT = cam.currentTime;
  const c = glCanvas(), w = cam.videoWidth >> 1, h = cam.videoHeight >> 1; // half-res is plenty for a cut-out
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const t0 = performance.now();
  try {
    seg.segmentForVideo(cam, t0, (r) => {
      const m = r.confidenceMasks?.[0];
      if (!m) return;
      // multiclass: mask 0 = background, so it's inverted.
      if (comp) comp(m.getAsWebGLTexture(), kind === 'multi', c.width, c.height);
      else if (kind === 'multi') du.drawConfidenceMask(m, cam, [0, 0, 0, 0]);
      else du.drawConfidenceMask(m, [0, 0, 0, 0], cam);
    });
  } catch (e) { console.warn('cut-out frame:', e); }
  const ms = performance.now() - t0;
  stats.frames++; stats.ms = stats.ms * 0.9 + ms * 0.1;
  // The detailed model too slow here? Switch to the light one.
  if (kind === 'multi' && ms > 28 && ++stats.slow > 15) { kind = 'switching'; loading = load('selfie').catch(() => {}); }
}

// Our own tiny compositor: camera frame × smoothstep(mask) — a crisp edge with a short soft ramp,
// so unsure areas (the wall right next to you) drop out instead of showing half see-through.
function makeCompositor(gl) {
  const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, `#version 300 es
    in vec2 p; out vec2 uv;
    void main() { uv = vec2((p.x + 1.0) * 0.5, 1.0 - (p.y + 1.0) * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `#version 300 es
    precision mediump float;
    uniform sampler2D uMask, uVideo; uniform float uInvert; in vec2 uv; out vec4 o;
    void main() {
      float m = texture(uMask, uv).r; m = mix(m, 1.0 - m, uInvert);
      float a = smoothstep(0.45, 0.7, m);
      o = vec4(texture(uVideo, uv).rgb * a, a);
    }`));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  const vtex = gl.createTexture();
  const uMask = gl.getUniformLocation(prog, 'uMask'), uVideo = gl.getUniformLocation(prog, 'uVideo'), uInv = gl.getUniformLocation(prog, 'uInvert');
  return (maskTex, invert, w, h) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(prog); gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, vtex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cam);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, maskTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.uniform1i(uMask, 0); gl.uniform1i(uVideo, 1); gl.uniform1f(uInv, invert ? 1 : 0);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  };
}

// How the cut-out is doing → Claw's log (~every 5 s while it runs).
setInterval(() => {
  if (!active || fallback) return;
  api('log', { what: 'cutout-gpu', model: kind, framesPer5s: stats.frames, avgMs: Math.round(stats.ms) }).catch(() => {});
  stats.frames = 0;
}, 5000);
