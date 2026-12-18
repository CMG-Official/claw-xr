// Hand tracking + spatial interaction.
// • Two hands, One-Euro smoothing, hand identity kept by following each palm frame to frame.
// • Quest-style ray: starts at your palm, swings from your shoulder, and turns with your hand's tilt.
//   Only palm/knuckles steer it, so pinching never moves the cursor.
// • Pinch = thumb + index touch (3-D distance in metres, with a 2-D backup), debounced, with hysteresis.
// • Snap-to-target, tap vs drag, drag-to-scroll, move, two-hand resize, trash zone, push-behind,
//   finger-tap typing on the floating keyboard, and hand input into live web pages.
import { $, W, H, clamp, panels, focusPanel, layout, closePanel, setPill, setDepth } from './ui.js';

const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const PINCH_ON = 0.034, PINCH_OFF = 0.05;   // thumb–index tip distance in metres
const TAP_SLOP = 55;                        // px a pinch may wander before it becomes a drag
// Ray: shoulder pivot (fraction of screen; mirrored for the other hand), reach, and how much hand tilt turns it.
export const RAY = { pivotX: 1.2, pivotY: 1.15, reach: 0.45, maxLen: 0.3, tilt: 0.35 };
const palmOf = (lm) => ({ x: (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5, y: (lm[0].y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5 });
let landmarker, cam, lastT = -1, hooks = {};
// Direct grab (cursor jumps to your fingertips over a window) — off unless turned on in Settings.
let DIRECT = localStorage.getItem('claw.direct') === 'on';
export function setDirect(on) { DIRECT = on; localStorage.setItem('claw.direct', on ? 'on' : 'off'); }

// ---------- One Euro filter (Casiez et al.) — smooth when still, quick when moving
class OneEuro {
  constructor(minCutoff = 1.1, beta = 0.006, dCutoff = 1) { Object.assign(this, { minCutoff, beta, dCutoff, x: null, dx: 0, t: 0 }); }
  alpha(cut, dt) { const tau = 1 / (2 * Math.PI * cut); return 1 / (1 + tau / dt); }
  f(v, t) {
    if (this.x === null) { this.x = v; this.t = t; return v; }
    const dt = Math.max(1e-3, (t - this.t) / 1000); this.t = t;
    const dx = (v - this.x) / dt;
    this.dx += this.alpha(this.dCutoff, dt) * (dx - this.dx);
    const cut = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += this.alpha(cut, dt) * (v - this.x);
    return this.x;
  }
  reset() { this.x = null; this.dx = 0; }
}

const hands = {};
function getHand(id) {
  if (hands[id]) return hands[id];
  const el = document.createElement('div'); el.className = 'cursor'; el.innerHTML = '<div class="ring"></div>';
  const tipEl = document.createElement('div'); tipEl.className = 'typetip';
  $('#cursors').append(el, tipEl);
  return (hands[id] = { id, el, tipEl, fx: new OneEuro(0.8, 0.004), fy: new OneEuro(0.8, 0.004), pox: new OneEuro(1.2, 0.01), poy: new OneEuro(1.2, 0.01),
    dxf: new OneEuro(1.0, 0.3), dyf: new OneEuro(1.0, 0.3), sideVote: 0, ox: null, oy: null, pinchFrames: 0, x: W() / 2, y: H() / 2, pinch: false, strength: 0,
    hist: [], tipHist: [], lastTap: 0, seen: 0, down: null, hoverEl: null, palmSince: 0, fistSince: 0, scrollY: null, gesture: 'point', size: 0 });
}

export function setHandHooks(h) { hooks = h; }
export async function initHands(video, h) {
  cam = video; hooks = h;
  const { FilesetResolver, HandLandmarker } = await import(`${MP}/vision_bundle.mjs`);
  const files = await FilesetResolver.forVisionTasks(`${MP}/wasm`);
  const opts = (delegate) => ({ baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task', delegate },
    runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.75, minHandPresenceConfidence: 0.7, minTrackingConfidence: 0.6 });
  try { landmarker = await HandLandmarker.createFromOptions(files, opts('GPU')); } catch { landmarker = await HandLandmarker.createFromOptions(files, opts('CPU')); }
  requestAnimationFrame(loop);
}

const d2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
function fingers(lm) {
  const ext = (tip, pip) => d2(lm[tip], lm[0]) > d2(lm[pip], lm[0]) * 1.1;
  return [ext(8, 6), ext(12, 10), ext(16, 14), ext(20, 18)];
}

function loop() {
  requestAnimationFrame(loop);
  if (!landmarker || cam.readyState < 2 || cam.currentTime === lastT) return;
  lastT = cam.currentTime;
  const now = performance.now();
  const res = landmarker.detectForVideo(cam, now);
  const present = new Set();
  let found = (res.landmarks || []).slice(0, 2).map((lm, i) => ({ lm, wl: res.worldLandmarks?.[i], label: res.handedness?.[i]?.[0]?.categoryName || 'Right',
    score: res.handedness?.[i]?.[0]?.score || 0.5, p: ar(palmOf(lm)), size: d2(lm[0], lm[9]) }));
  // The same hand found twice (overlapping palms), or a tiny/implausible "hand": keep only the real one.
  if (found.length === 2) {
    const [a, b] = found;
    if (Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y) < Math.max(a.size, b.size) * W() * 0.45) found = [a.score >= b.score ? a : b];
    else if (Math.min(a.size, b.size) < Math.max(a.size, b.size) * 0.45) found = [a.size > b.size ? a : b];
  }
  found = found.filter((f) => f.size > 0.035); // far-away specks aren't hands you're using
  // Keep each hand's identity by following its palm frame to frame (model labels can flip mid-drag).
  const live = Object.values(hands).filter((h) => now - h.seen < 400 && h.ox != null);
  const pairs = [];
  for (const f of found) for (const h of live) pairs.push({ f, h, d: Math.hypot(f.p.x - h.ox, f.p.y - h.oy) });
  pairs.sort((a, b) => a.d - b.d);
  for (const { f, h, d } of pairs) if (!f.id && !present.has(h.id) && d < W() * 0.35) { f.id = h.id; present.add(h.id); }
  for (const f of found) if (!f.id) { f.id = !present.has(f.label) ? f.label : f.label === 'Left' ? 'Right' : 'Left'; present.add(f.id); }
  for (const f of found) {
    const h = getHand(f.id);
    // A newly appeared hand must show up for 4 frames in a row before it can point or pinch (no flicker ghosts).
    h.streak = now - h.seen < 120 ? (h.streak || 0) + 1 : 1;
    if (h.streak < 4 && !h.lm) { h.seen = now; continue; }
    track(h, f, now);
  }
  for (const h of Object.values(hands)) if (!present.has(h.id) && now - h.seen > 300) lost(h);
  setPill('#st-hand', present.size ? 'on' : null);
  $('#st-hand').lastChild.textContent = present.size === 2 ? 'Hands ×2' : 'Hand';
  scaleStep(); drawStep(); renderFx();
}

function track(h, { lm, wl, label, score }, now) {
  if (!h.lm) h.since = now;
  h.seen = now; h.lm = lm;

  // ---- pinch: 3-D distance in metres, or the 2-D picture as backup; 2 frames to start, hysteresis to end.
  const size2 = d2(lm[0], lm[5]) || 1e-3;
  const dist = wl ? d3(wl[4], wl[8]) : 1;
  const ratio = d2(lm[4], lm[8]) / size2;
  // Touching = clearly close in 3-D, or close in 3-D *and* in the picture. (2-D alone fooled it when the hand
  // was sideways; 3-D alone, strict, missed real pinches.)
  const closed = wl ? dist < 0.022 || (dist < PINCH_ON && ratio < 0.5) || (dist < 0.05 && ratio < 0.23) : ratio < 0.2;
  const open = wl ? (dist > 0.055 && ratio > 0.3) || ratio > 0.45 : ratio > 0.32;
  const was = h.pinch;
  if (was) h.pinch = !open;
  else { h.pinchFrames = closed ? h.pinchFrames + 1 : 0; h.pinch = h.pinchFrames >= 2; }
  // Diagnostics for tuning (sent to Claw's log every few seconds).
  h.diag ||= { minDist: 9, minRatio: 9, pinches: 0, taps: 0 };
  h.diag.minDist = Math.min(h.diag.minDist, dist); h.diag.minRatio = Math.min(h.diag.minRatio, ratio);
  if (h.pinch && !was) h.diag.pinches++;
  h.strength = clamp(Math.max((0.09 - dist) / (0.09 - PINCH_ON), (0.6 - ratio) / 0.4), 0, 1);
  h.size = d2(lm[0], lm[9]);

  // ---- which shoulder: the model's left/right call, voted over time
  const vote = (label === 'Right' ? 1 : -1) * Math.max(0.2, score);
  h.sideVote = clamp(h.sideVote * 0.9 + vote, -3, 3);
  const side = h.sideVote >= 0 ? 1 : -1; // +1 = your right hand (right side of the screen)

  // ---- the ray
  const o = ar(palmOf(lm));
  h.ox = h.pox.f(o.x, now); h.oy = h.poy.f(o.y, now);
  const P = { x: side > 0 ? W() * RAY.pivotX : W() * (1 - RAY.pivotX), y: H() * RAY.pivotY };
  let vx = (h.ox - P.x) * RAY.reach, vy = (h.oy - P.y) * RAY.reach;
  // Turn the ray by how far your hand leans from upright (wrist → middle knuckle).
  const w = ar(lm[0]), k9 = ar(lm[9]);
  const hdx = h.dxf.f(k9.x - w.x, now), hdy = h.dyf.f(k9.y - w.y, now);
  const lean = clamp(Math.atan2(hdx, -hdy), -1.3, 1.3) * RAY.tilt;
  const cos = Math.cos(lean), sin = Math.sin(lean);
  [vx, vy] = [vx * cos - vy * sin, vx * sin + vy * cos];
  const len = Math.hypot(vx, vy), max = RAY.maxLen * Math.hypot(W(), H());
  if (len > max) { vx *= max / len; vy *= max / len; }
  // Direct mode (like Quest up close): when your fingers are over a window, the cursor sits right on them
  // (no ray) so you can reach in and grab. Away from windows, the ray takes over again.
  const tipA = ar({ x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 });
  if (!h.pinch && !h.down && DIRECT) {
    const over = !!document.elementFromPoint(tipA.x, tipA.y)?.closest('.panel');
    h.directScore = clamp((h.directScore || 0) + (over ? 1 : -1), -4, 4);
    if (!h.direct && h.directScore >= 3) { h.direct = true; h.fx.reset(); h.fy.reset(); }
    else if (h.direct && h.directScore <= -4) { h.direct = false; h.fx.reset(); h.fy.reset(); }
  }
  if (!DIRECT) h.direct = false;
  let tx = h.direct ? tipA.x : h.ox + vx, ty = h.direct ? tipA.y : h.oy + vy;
  if (h.pinch && h.down?.p0) { tx = h.down.x + (h.ox - h.down.p0.x) * 1.45; ty = h.down.y + (h.oy - h.down.p0.y) * 1.45; }
  // While fingers are closing for a pinch, hold the cursor extra still.
  const hold = !h.pinch && h.strength > 0.55 ? 0.3 : 1;
  const nx = h.fx.f(clamp(tx, 0, W()), now), ny = h.fy.f(clamp(ty, 0, H()), now);
  h.x = hold === 1 ? nx : h.x + (nx - h.x) * hold;
  h.y = hold === 1 ? ny : h.y + (ny - h.y) * hold;
  h.hist.push({ x: h.x, y: h.y, t: now }); if (h.hist.length > 12) h.hist.shift();

  // ---- gestures
  const [i, m, r, p] = fingers(lm);
  const spread = d2(lm[8], lm[20]) / d2(lm[0], lm[9]);
  h.gesture = h.pinch ? 'pinch'
    : i && m && r && p && spread > 0.85 && ratio > 0.6 ? 'palm'
    : i && m && !r && !p ? 'scroll'
    : !i && !m && !r && !p && ratio > 0.3 ? 'fist' : 'point';

  h.el.style.transform = `translate(${h.x}px, ${h.y}px)`;
  h.el.style.setProperty('--s', (1.3 - h.strength * 0.6).toFixed(2));
  h.el.className = `cursor ${side > 0 ? 'r' : 'l'} on ${h.gesture}${h.direct ? ' direct' : ''}`;

  hover(h);
  if (h.pinch && !was) pinchDown(h, now);
  else if (h.pinch) pinchMove(h, now);
  else if (was) pinchUp(h, now);

  if (h.gesture === 'scroll') {
    const t = document.elementFromPoint(h.x, h.y);
    if (h.scrollY != null) {
      const dy = (h.y - h.scrollY) * 2.4;
      if (t?.matches('iframe.proxied')) frameMsg(t, { type: 'scroll', dx: 0, dy });
      else { const sc = t?.closest('.scroll'); if (sc) sc.scrollTop += dy; }
    }
    h.scrollY = h.y;
  } else h.scrollY = null;

  // Open palm: a small menu appears on it (press its buttons with your other hand).
  // Keep the palm up ~1.3 s (one hand) and the app cluster opens right there.
  const twoHands = Object.values(hands).filter((o2) => o2.el.classList.contains('on') && now - o2.seen < 200).length > 1;
  if (h.gesture === 'palm') {
    const pc = ar(palmOf(lm));
    if (!h.palmSince) { h.palmSince = now; h.palmFired = false; }
    h.palmSeen = now;
    if (now - h.palmSince > 180) hooks.palmMenu?.(h.id, true, pc.x, pc.y);
    if (!twoHands && !h.palmFired && now - h.palmSince > 1300) { h.palmFired = true; hooks.onPalm?.(pc.x, pc.y); }
  } else if (h.palmSince && now - (h.palmSeen || 0) > 350) { h.palmSince = 0; hooks.palmMenu?.(h.id, false); }
  if (h.gesture === 'fist') { h.fistSince ||= now; if (h.fistSince !== Infinity && now - h.fistSince > 450) { h.fistSince = Infinity; hooks.onTalk?.(true); } }
  else { if (h.fistSince === Infinity) hooks.onTalk?.(false); h.fistSince = 0; }

  typing(h, lm, now);
}

function lost(h) {
  if (!h.el.classList.contains('on')) return;
  h.el.classList.remove('on'); h.tipEl.classList.remove('on');
  if (h.pinch) { h.pinch = false; pinchUp(h, performance.now()); }
  if (h.fistSince === Infinity) hooks.onTalk?.(false);
  hooks.palmMenu?.(h.id, false);
  for (const f of [h.fx, h.fy, h.pox, h.poy, h.dxf, h.dyf]) f.reset();
  Object.assign(h, { hist: [], tipHist: [], palmSince: 0, fistSince: 0, lm: null, sideVote: 0, ox: null, oy: null, pinchFrames: 0, direct: false, directScore: 0, streak: 0 });
  h.hoverEl?.classList.remove('hover'); h.hoverEl = null;
}

// ---------- targeting with a little magnetism: if the ray is just off a button, it still counts
const TAPPABLE = '.orb-app, .key, button, a, [data-tap], [data-href], input, textarea, select, .tile, .result, iframe.proxied';
const RING = [[0, 0], [14, 0], [-14, 0], [0, 14], [0, -14], [26, 0], [-26, 0], [0, 26], [0, -26], [19, 19], [-19, 19], [19, -19], [-19, -19]];
function pick(x, y) {
  const el = document.elementFromPoint(x, y);
  let t = el?.closest(TAPPABLE) || null;
  // Snap to a nearby button, but never away from something you mean to grab (title pill, grab bar, map).
  if ((!t || t.matches('iframe')) && !el?.closest('[data-move], .handle-drag')) {
    for (const [dx, dy] of RING) {
      const e = document.elementFromPoint(x + dx, y + dy)?.closest(TAPPABLE);
      if (e && !e.matches('iframe')) { t = e; break; }
    }
  }
  return { el, t: t || null };
}
function hover(h) {
  if (h.down) return;
  const { el, t } = pick(h.x, h.y);
  if (t !== h.hoverEl) { h.hoverEl?.classList.remove('hover'); t?.classList.add('hover'); h.hoverEl = t; }
  if (el?.matches('iframe.proxied')) frameMsg(el, { type: 'hover', ...frameXY(el, h.x, h.y) });
  const p = el?.closest('.panel')?._panel; if (p && !anyGrab()) focusPanel(p, false);
  const surf = el?.closest('.surface');
  if (surf !== h.glowEl) { h.glowEl?.classList.remove('lit'); surf?.classList.add('lit'); h.glowEl = surf; }
  if (surf) { const r = surf.getBoundingClientRect(); surf.style.setProperty('--gx', `${((h.x - r.left) / r.width) * 100}%`); surf.style.setProperty('--gy', `${((h.y - r.top) / r.height) * 100}%`); }
}
const anyGrab = () => Object.values(hands).some((h) => h.down?.mode === 'move');
// Where the pointer was ~90 ms ago: aim from just before the fingers closed.
function aim(h, now) { return h.hist.find((s) => now - s.t < 90) || { x: h.x, y: h.y }; }

// ---------- live web pages (proxied iframes): send taps/scrolls/hover in by message
function frameXY(f, x, y) { const r = f.getBoundingClientRect(); return { x: ((x - r.left) / r.width) * f.clientWidth, y: ((y - r.top) / r.height) * f.clientHeight }; }
export function frameMsg(f, m) { f.contentWindow?.postMessage({ claw: 1, ...m }, '*'); }

function pinchDown(h, now) {
  const a = aim(h, now);
  const { el, t } = pick(a.x, a.y);
  const panel = el?.closest('.panel')?._panel || null;
  h.down = { x: a.x, y: a.y, t: now, el, panel, tap: null, mode: 'pending', handler: null, size0: h.size, p0: { x: h.ox, y: h.oy } };
  if (t?.matches('.key')) { t._press?.(); h.down.mode = 'key'; h.down.key = t; return; }
  if (panel) focusPanel(panel);
  // Both hands on the same panel (in any order, anywhere on it) → resize it.
  const other = Object.values(hands).find((o) => o !== h && o.down?.panel === panel && !['key', 'scale', 'draw'].includes(o.down.mode));
  if (panel && other) { other.down.tap?.classList.remove('pressed'); return startScale(panel, other, h); }
  if (t?.matches('iframe.proxied')) { h.down.mode = 'frame'; h.down.frame = t; h.down.ly = a.y; h.down.lx = a.x; return; }
  h.down.tap = t;
  t?.classList.add('pressed');
  if (!panel && !t) { // empty space: two hands → draw a window
    h.down.mode = 'air';
    const o = Object.values(hands).find((x) => x !== h && x.down?.mode === 'air');
    if (o) startDraw(o, h);
    return;
  }
  if (panel && el.closest('[data-move]') && !t?.closest('button')) startMove(h);
  else if (panel && !t && !el.closest('.handle-drag, .scroll')) startMove(h);
}
function pinchMove(h, now) {
  const dn = h.down; if (!dn || ['scale', 'air', 'draw', 'key'].includes(dn.mode)) return;
  const moved = Math.hypot(h.x - dn.x, h.y - dn.y);
  if (dn.mode === 'frame') {
    if (moved > TAP_SLOP || dn.scrolled) { dn.scrolled = true; frameMsg(dn.frame, { type: 'scroll', dx: -(h.x - dn.lx) * 1.6, dy: -(h.y - dn.ly) * 1.6 }); dn.lx = h.x; dn.ly = h.y; }
    return;
  }
  if (dn.mode === 'pending' && moved > TAP_SLOP && now - dn.t > 280) {
    dn.tap?.classList.remove('pressed'); dn.tap = null;
    const custom = dn.el?.closest('.handle-drag'), sc = dn.el?.closest('.scroll');
    if (custom?._drag) { dn.mode = 'custom'; dn.handler = custom._drag; dn.handler.start(dn.x, dn.y); }
    else if (sc) { dn.mode = 'scroll'; dn.sc = sc; dn.sy = h.y; dn.st = sc.scrollTop; dn.sx = h.x; dn.sl = sc.scrollLeft; }
    else if (dn.panel) startMove(h);
    else dn.mode = 'none';
  }
  if (dn.mode === 'custom') dn.handler.move(h.x, h.y);
  else if (dn.mode === 'scroll') { dn.sc.scrollTop = dn.st - (h.y - dn.sy) * 1.6; dn.sc.scrollLeft = dn.sl - (h.x - dn.sx) * 1.6; }
  else if (dn.mode === 'move') moveStep(h, dn, now);
}
function pinchUp(h, now) {
  const dn = h.down; h.down = null; if (!dn) return;
  if (h.diag) { h.diag.modes ||= {}; const k = dn.tap ? `tap:${dn.mode}` : dn.mode; h.diag.modes[k] = (h.diag.modes[k] || 0) + 1; }
  if (dn.mode === 'key') { dn.key._release?.(); return; }
  if (dn.mode === 'scale') return endScale();
  if (dn.mode === 'draw') return endDraw();
  if (scaling && (scaling.a === h || scaling.b === h)) endScale();
  dn.tap?.classList.remove('pressed');
  if (dn.mode === 'frame') { if (!dn.scrolled) frameMsg(dn.frame, { type: 'tap', ...frameXY(dn.frame, dn.x, dn.y) }); return; }
  if (dn.mode === 'custom') dn.handler.end?.();
  if (dn.mode === 'move') return endMove(dn);
  // A quick pinch is a tap even if the hand wobbled a bit.
  const moved = Math.hypot(h.x - dn.x, h.y - dn.y);
  if (dn.tap && (moved < TAP_SLOP * 2 || now - dn.t < 400)) { activate(dn.tap); if (h.diag) h.diag.taps++; }
  else if (h.diag) h.diag.missed = (h.diag.missed || 0) + 1, h.diag.lastMiss = dn.tap ? `moved ${Math.round(moved)}px` : `no target under ${dn.el?.tagName || '-'}.${String(dn.el?.className || '').slice(0, 30)}`;
}
export function activate(el) {
  if (el.matches('input, textarea')) { el.focus(); hooks.onField?.(el); return; }
  el.click();
}

// ---------- moving panels: trash zone at the screen edges, push away to send behind you
function startMove(h) {
  const dn = h.down; dn.mode = 'move'; dn.tap?.classList.remove('pressed'); dn.tap = null;
  dn.ox = dn.x - dn.panel.x; dn.oy = dn.y - dn.panel.y; dn.vx = 0; dn.lx = h.x; dn.lt = performance.now(); dn.depthAt = 0;
  dn.panel.el.classList.add('moving');
  $('#trash').classList.add('ready');
}
const EDGE = 100;
const inTrash = (x, y) => x < EDGE || x > W() - EDGE || y > H() - EDGE;
function moveStep(h, dn, now) {
  const p = dn.panel, dt = Math.max(1, now - dn.lt);
  dn.vx = 0.7 * dn.vx + 0.3 * ((h.x - dn.lx) / dt); dn.lx = h.x; dn.lt = now;
  p.x = h.x - dn.ox; p.y = clamp(h.y - dn.oy, -10, H() - 60); layout(p);
  const cx = p.x + p.w / 2;
  dn.trash = inTrash(h.x, h.y) || cx < 0 || cx > W();
  p.el.classList.toggle('trash-armed', dn.trash);
  $('#trash').classList.toggle('armed', dn.trash);
  // Push your hand away from you (it looks smaller) → behind you. Pull it back → in front.
  const ratio = h.size / (dn.size0 || h.size);
  const want = ratio < 0.8 ? 'back' : ratio > 1.2 ? 'front' : null;
  if (want && (want === 'back') !== !!p.back) {
    dn.depthAt ||= now;
    if (now - dn.depthAt > 160) { setDepth(p, want === 'back'); dn.size0 = h.size; dn.depthAt = 0; hooks.onDepth?.(p); }
  } else dn.depthAt = 0;
}
function endMove(dn) {
  const p = dn.panel; p.el.classList.remove('moving', 'trash-armed');
  $('#trash').classList.remove('ready', 'armed');
  if (dn.trash) return closePanel(p, (p.x + p.w / 2 < W() / 2 ? -1 : 1) * W() * 0.4, true);
  if (Math.abs(dn.vx) > 3.2) return closePanel(p, Math.sign(dn.vx) * W() * 0.5);
}

// ---------- two-hand resize (one hand holds, the other pinches the same panel)
let scaling = null;
function startScale(panel, a, b) {
  if (a.down.mode === 'move') { panel.el.classList.remove('trash-armed'); }
  b.down.mode = 'scale'; a.down.mode = 'scale';
  $('#trash').classList.remove('ready', 'armed');
  scaling = { panel, a, b, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, s0: panel.s };
  panel.el.classList.add('moving', 'scaling');
}
function scaleStep() {
  if (!scaling) return;
  const { panel: p, a, b, d0, s0 } = scaling;
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  if (Math.abs(d - d0) < 20) return;
  p.s += (clamp(s0 * (d / d0), 0.4, 2.2) - p.s) * 0.4;
  layout(p);
}
function endScale() {
  if (!scaling) return;
  const { panel, a, b } = scaling; scaling = null;
  panel.el.classList.remove('moving', 'scaling');
  for (const h of [a, b]) if (h.down?.mode === 'scale') h.down = null;
}

// ---------- pressing with your finger: point your index fingertip at a button (a blue dot shows it)
// and give it a quick dip, like pressing a key. Works on the keyboard and every other button.
const PRESSABLE = '.key, button, [data-tap], [data-href], .tile, .result, .note, input, textarea';
function typing(h, lm, now) {
  const tip = ar(lm[8]);
  h.tipEl.style.transform = `translate(${tip.x}px, ${tip.y}px)`;
  const target = h.pinch || h.down ? null : document.elementFromPoint(tip.x, tip.y)?.closest(PRESSABLE) || null;
  h.tipEl.classList.toggle('on', !!target);
  if (h.tipKey !== target) { h.tipKey?.classList.remove('tiphover'); target?.classList.add('tiphover'); h.tipKey = target; }
  // Finger bend: tip-to-knuckle vs knuckle-to-wrist. A press is a quick bend (then straighten).
  const bend = d2(lm[8], lm[5]) / (d2(lm[5], lm[0]) || 1e-3);
  h.tipHist.push({ t: now, bend, x: tip.x, y: tip.y }); while (h.tipHist.length && now - h.tipHist[0].t > 260) h.tipHist.shift();
  if (h.pinch || h.down || now - h.lastTap < 250 || h.tipHist.length < 4) return;
  const top = h.tipHist.reduce((acc, q) => (q.bend > acc.bend ? q : acc), h.tipHist[0]);
  const drift = Math.hypot(tip.x - top.x, tip.y - top.y);
  if (top.bend - bend > 0.3 && top.t < now - 40 && drift < 45) {
    const el = document.elementFromPoint(top.x, top.y)?.closest(PRESSABLE); // what you were over before dipping
    if (!el) return;
    h.lastTap = now; h.tipHist = [];
    if (el.matches('.key')) { el._press?.(); setTimeout(() => el._release?.(), 110); }
    else { el.classList.add('pressed'); setTimeout(() => el.classList.remove('pressed'), 140); activate(el); }
  }
}

// ---------- draw a window in the air: pinch with both hands in empty space, pull apart, let go
let drawing = null;
function startDraw(a, b) { a.down.mode = b.down.mode = 'draw'; drawing = { a, b, el: $('#ghost') }; drawing.el.hidden = false; }
function ghostRect() {
  const { a, b } = drawing;
  const w = Math.abs(a.x - b.x), hh = Math.max(Math.abs(a.y - b.y), w * 0.6), cy = (a.y + b.y) / 2;
  return { x: Math.min(a.x, b.x), y: clamp(cy - hh / 2, 0, H() - hh), w, h: hh };
}
const bigEnough = (r) => r.w > 150 && r.h > 100;
function drawStep() {
  if (!drawing) return;
  const r = ghostRect(), g = drawing.el;
  Object.assign(g.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
  g.classList.toggle('ok', bigEnough(r));
}
function endDraw() {
  if (!drawing) return;
  const r = ghostRect(), { a, b, el } = drawing; drawing = null;
  for (const h of [a, b]) if (h.down?.mode === 'draw') h.down = null;
  el.hidden = true;
  if (bigEnough(r)) hooks.onDrawWindow?.(r);
}

// ---------- test hook: a synthetic hand whose ray lands on (x, y). Options: pinch, size (1 = normal), bend
export function simulate(id, { x, y, pinch = false, size = 1, bend = 0, direct = false }, now = performance.now()) {
  const T = [[0, .25], [-.05, .21], [-.08, .16], [-.1, .11], [-.11, .07], [-.03, .12], [-.03, .07], [-.03, .035], [-.03, 0], [0, .12], [0, .08], [0, .1], [0, .115],
    [.03, .125], [.03, .09], [.03, .11], [.03, .12], [.055, .135], [.058, .105], [.058, .12], [.056, .13]];
  const k = id === 'Left' ? -1 : 1;
  const lm = T.map(([dx, dy]) => ({ x: dx * k * size, y: dy * size, z: 0 }));
  if (bend) { lm[8] = { x: lm[7].x, y: lm[7].y + 0.03 * size, z: 0 }; }
  if (pinch) lm[4] = { x: lm[8].x + 0.004 * k, y: lm[8].y + 0.012, z: 0 };
  const h = getHand(id);
  if (!direct) { h.direct = false; h.directScore = -4; }
  const side = id === 'Left' ? -1 : 1;
  h.sideVote = side * 3;
  // Upright hand (no lean): the ray is just the shoulder vector, so invert that.
  const P = { x: side > 0 ? W() * RAY.pivotX : W() * (1 - RAY.pivotX), y: H() * RAY.pivotY };
  const ox = (x + P.x * RAY.reach) / (1 + RAY.reach), oy = (y + P.y * RAY.reach) / (1 + RAY.reach);
  const vw = cam?.videoWidth || 1280, vh = cam?.videoHeight || 720, sc = Math.max(W() / vw, H() / vh);
  const tx = 1 - (ox - (W() - vw * sc) / 2) / (vw * sc), ty = (oy - (H() - vh * sc) / 2) / (vh * sc);
  const pc = palmOf(lm);
  for (const p of lm) { p.x += tx - pc.x; p.y += ty - pc.y; }
  const wl = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 })); wl[8] = { x: pinch ? 0.01 : 0.08, y: 0, z: 0 };
  h.streak = 9; h.seen = now;
  track(h, { lm, wl, label: side > 0 ? 'Right' : 'Left', score: 1 }, now); scaleStep(); drawStep(); renderFx();
}

// ---------- pointer visuals: outlined hands over your real hands + the ray
const fx = document.createElement('canvas'), off = document.createElement('canvas');
let fxReady = false;
const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];
const PALM = [0, 1, 5, 9, 13, 17];
// Same mapping the mirrored, object-fit: cover camera uses, so drawings sit on your real hand.
export function ar(p) {
  const vw = cam?.videoWidth || 1280, vh = cam?.videoHeight || 720, sc = Math.max(W() / vw, H() / vh);
  return { x: (W() - vw * sc) / 2 + (1 - p.x) * vw * sc, y: (H() - vh * sc) / 2 + p.y * vh * sc };
}
function renderFx() {
  if (!fxReady) { fx.id = 'handfx'; $('#cursors').before(fx); fxReady = true; }
  const dpr = Math.min(2, devicePixelRatio || 1);
  if (fx.width !== Math.round(W() * dpr)) { fx.width = Math.round(W() * dpr); fx.height = Math.round(H() * dpr); }
  const g = fx.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W(), H());
  for (const h of Object.values(hands)) {
    if (!h.lm || !h.el.classList.contains('on')) continue;
    if (!document.body.classList.contains('no-handfx')) {
      const pts = h.lm.map(ar);
      const fw = clamp(Math.hypot(pts[0].x - pts[9].x, pts[0].y - pts[9].y) * 0.2, 8, 46), line = 2.2;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
      const pad = fw + 6; x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
      const ow = Math.ceil(x1 - x0), oh = Math.ceil(y1 - y0);
      if (ow > 4 && oh > 4 && ow < 4000) {
        off.width = ow; off.height = oh;
        const o = off.getContext('2d');
        o.translate(-x0, -y0); o.lineCap = o.lineJoin = 'round'; o.strokeStyle = o.fillStyle = '#fff';
        o.beginPath(); PALM.forEach((k, i) => (i ? o.lineTo(pts[k].x, pts[k].y) : o.moveTo(pts[k].x, pts[k].y))); o.closePath(); o.fill();
        o.lineWidth = fw * 0.9; o.stroke();
        o.lineWidth = fw; o.beginPath(); for (const [a, b] of BONES) { o.moveTo(pts[a].x, pts[a].y); o.lineTo(pts[b].x, pts[b].y); } o.stroke();
        g.save(); g.globalAlpha = h.pinch ? 1 : 0.9;
        g.shadowColor = h.pinch ? 'rgba(138,180,248,.9)' : 'rgba(255,255,255,.6)'; g.shadowBlur = 10;
        for (let a = 0; a < 8; a++) g.drawImage(off, x0 + Math.cos((a * Math.PI) / 4) * line, y0 + Math.sin((a * Math.PI) / 4) * line);
        g.restore();
        g.save(); g.globalCompositeOperation = 'destination-out'; g.drawImage(off, x0, y0); g.restore();
        g.save(); g.globalAlpha = 0.1; g.drawImage(off, x0, y0); g.restore();
      }
    }
    if (!h.direct && h.ox != null && Math.hypot(h.x - h.ox, h.y - h.oy) > 24) {
      const c = h.pinch ? '138,180,248' : '255,255,255';
      const grad = g.createLinearGradient(h.ox, h.oy, h.x, h.y);
      grad.addColorStop(0, `rgba(${c},0)`); grad.addColorStop(0.3, `rgba(${c},.35)`); grad.addColorStop(1, `rgba(${c},.9)`);
      g.strokeStyle = grad; g.lineCap = 'round'; g.shadowColor = `rgba(${c},.6)`; g.shadowBlur = 6; g.lineWidth = h.pinch ? 3 : 2;
      g.beginPath(); g.moveTo(h.ox, h.oy); g.lineTo(h.x, h.y); g.stroke(); g.shadowBlur = 0;
    }
  }
}

// Every 4 s: how pinching is going, for tuning on this camera/hands.
setInterval(() => {
  const d = Object.values(hands).filter((h) => h.diag && (h.diag.pinches || h.diag.minDist < 9)).map((h) => ({ hand: h.id, ...h.diag, minDist: +h.diag.minDist.toFixed(3), minRatio: +h.diag.minRatio.toFixed(2) }));
  if (d.length) fetch('/api/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ what: 'pinch', d }) }).catch(() => {});
  for (const h of Object.values(hands)) h.diag = null;
}, 4000);
