// Shared UI: helpers + the floating panel system (Android XR–style spatial panels).
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const W = () => innerWidth, H = () => innerHeight;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let toastT;
export function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2400); }
export function setPill(id, state) { const p = $(id); if (!p) return; p.classList.remove('on', 'busy', 'bad'); if (state) p.classList.add(state); }
export function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
export function md(src) {
  const inline = (s) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a data-href="$2">$1</a>');
  let html = '', list = false;
  for (const raw of src.split('\n')) {
    const line = raw.trimEnd();
    const li = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)/);
    if (li) { if (!list) { html += '<ul>'; list = true; } html += `<li>${inline(li[1])}</li>`; continue; }
    if (list) { html += '</ul>'; list = false; }
    if (!line.trim()) continue;
    const h = line.match(/^#{1,6}\s+(.*)/);
    html += `<p>${h ? `<b>${inline(h[1])}</b>` : inline(line)}</p>`;
  }
  return html + (list ? '</ul>' : '');
}
export const plain = (s) => s.replace(/\*\*|`|#+\s|\[([^\]]+)\]\([^)]+\)/g, (m, t) => t || '').replace(/^\s*[-*•]\s+/gm, '');
export const api = (p, body) => fetch(`/api/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());

// Reads a server-sent-event stream from POST /api/claude or /api/look.
export async function streamClaude(path, body, on, signal) {
  const res = await fetch(`/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  const reader = res.body.getReader(), dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { value, done } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
      if (chunk.startsWith('data: ')) on(JSON.parse(chunk.slice(6)));
    }
  }
}

// ------------------------------------------------------------------ panels
export const panels = new Set();
export let focused = null;
let zTop = 20, spawn = 0;
export const UI_SCALE = 1.15; // everything opens ~15% bigger
const layer = () => $('#panels');

export function focusPanel(p, raise = true) {
  if (!p || p.closed) return;
  if (focused !== p) { focused?.el.classList.remove('focused'); focused = p; p.el.classList.add('focused'); }
  if (raise) p.el.style.zIndex = ++zTop;
}
// Panels lean in toward you a little depending on where they sit, like a curved spatial layout.
export function layout(p, quiet = false) {
  const cx = (p.x + p.w / 2) / W() - 0.5;
  p.el.style.left = `${p.x}px`; p.el.style.top = `${p.y}px`;
  p.el.style.transform = `perspective(1600px) rotateX(${p.tiltX || 0}deg) rotateY(${(-cx * 18).toFixed(2)}deg) scale(${p.s * (p.back ? 0.88 : 1)})`;
  if (!quiet) p.onLayout?.();
}
export function createPanel({ app, title, icon = '', w = 520, h = 420, x, y, html = '', cls = '', chrome = true }) {
  const el = document.createElement('div');
  el.className = `panel ${cls}`; el.dataset.app = app;
  el.innerHTML = `${chrome ? `<div class="titlepill" data-move><span class="ti">${icon}</span><span class="tt">${esc(title)}</span>
      <button class="tb" data-act="depth" title="Send behind you">⤓</button><button class="tb" data-act="min" title="Minimize">–</button><button class="tb" data-act="close" title="Close">×</button></div>` : ''}
    <div class="surface" style="width:${w}px;height:${typeof h === 'number' ? `${h}px` : h}">${html}</div>
    <div class="grabbar" data-move></div>`;
  const p = { el, app, title, icon, w, h, s: UI_SCALE, closed: false, onclose: null, x: x ?? 0, y: y ?? 0 };
  if (x == null || y == null) { const spot = freeSpot(w, typeof h === 'number' ? h : 420); p.x = x ?? spot.x; p.y = y ?? spot.y; }
  p.body = $('.surface', el);
  p.close = (dx = 0) => closePanel(p, dx);
  p.focus = () => focusPanel(p);
  p.setTitle = (t) => { p.title = t; const tt = $('.tt', el); if (tt) tt.textContent = t; };
  el._panel = p;
  el.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close') p.close(); else if (act === 'min') minimize(p); else if (act === 'depth') setDepth(p, !p.back);
  });
  // Mouse: drag panels by their chrome, wheel-resize with ctrl.
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.isTrusted === false) return;
    focusPanel(p);
    if (e.target.closest('[data-move]') && !e.target.closest('button')) mouseMove(p, e);
  });
  el.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); p.s = clamp(p.s * (e.deltaY < 0 ? 1.05 : 0.95), 0.5, 2.2); layout(p); } }, { passive: false });
  layer().append(el);
  // Keep the whole panel (incl. its bottom grab bar) on screen.
  const hh = el.offsetHeight, ww = el.offsetWidth;
  p.y = clamp(p.y, 56, Math.max(56, H() - hh - 96)); p.x = clamp(p.x, 8, Math.max(8, W() - ww - 8));
  panels.add(p); layout(p); focusPanel(p);
  return p;
}
// Pick the spot (centre first, then outwards) that overlaps open panels the least.
function freeSpot(w, h) {
  const top = 70, xs = [0.5, 0.25, 0.75, 0.08, 0.92], ys = [top, H() * 0.3];
  let best = null;
  for (const fy of ys) for (const fx of xs) {
    const x = clamp(fx * W() - w / 2, 16, W() - w - 16), y = clamp(fy, top, H() - h - 110);
    let overlap = 0;
    for (const p of panels) {
      if (p.closed || p.el.classList.contains('minimized')) continue;
      const r = p.el.getBoundingClientRect();
      overlap += Math.max(0, Math.min(x + w, r.right) - Math.max(x, r.left)) * Math.max(0, Math.min(y + h, r.bottom) - Math.max(y, r.top));
    }
    const score = overlap + Math.abs(fx - 0.5) * 2000 + (fy === top ? 0 : 1000);
    if (!best || score < best.score) best = { x, y, score };
  }
  return best;
}
export function closePanel(p, dx = 0, trashed = false) {
  if (p.closed) return;
  p.closed = true; panels.delete(p);
  p.el.classList.add('closing'); if (trashed) p.el.classList.add('trashed');
  p.el.style.transform += trashed ? ` translate(${dx}px, 120px) scale(.4) rotate(${dx > 0 ? 12 : -12}deg)` : ` translateX(${dx}px) scale(.85)`;
  if (p.back) updateBack();
  setTimeout(() => p.el.remove(), 320);
  $(`.chip[data-id="${p.chipId}"]`)?.remove();
  if (focused === p) focused = null;
  p.onclose?.();
}
export function findPanel(app) { return [...panels].reverse().find((p) => p.app === app); }

// Minimized panels become chips in the system bar.
let chipN = 0;
export function minimize(p) {
  p.el.classList.add('minimized'); p.chipId = ++chipN;
  const c = document.createElement('button'); c.className = 'chip'; c.dataset.id = p.chipId; c.dataset.tap = '';
  c.innerHTML = `<span>${p.icon}</span>${esc(p.title.slice(0, 18))}`;
  c.onclick = () => { p.el.classList.remove('minimized'); c.remove(); focusPanel(p); };
  $('#chips').append(c);
  if (focused === p) focused = null;
}

function mouseMove(p, e) {
  const ox = e.clientX - p.x, oy = e.clientY - p.y;
  p.el.classList.add('moving');
  const mv = (ev) => { p.x = ev.clientX - ox; p.y = clamp(ev.clientY - oy, -10, H() - 60); layout(p); };
  const up = () => { p.el.classList.remove('moving'); removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}

// Lazy-loads a script/style once (used for Leaflet).
const loaded = {};
export function loadOnce(url) {
  if (loaded[url]) return loaded[url];
  return (loaded[url] = new Promise((res, rej) => {
    const css = url.endsWith('.css'), n = document.createElement(css ? 'link' : 'script');
    if (css) { n.rel = 'stylesheet'; n.href = url; } else n.src = url;
    n.onload = res; n.onerror = rej; document.head.append(n);
  }));
}

// ------------------------------------------------------------------ depth: in front of you, or behind you
// Panels "behind" live in a lower layer; the person cut-out (person.js) is drawn between the two layers,
// so you appear in front of them.
let depthHook = null;
export function onDepthChange(fn) { depthHook = fn; }
export function setDepth(p, back) {
  if (!p || p.closed || !!p.back === !!back) return;
  p.back = !!back;
  p.el.classList.add('depth-anim');
  (back ? $('#panels-back') : $('#panels')).append(p.el);
  layout(p);
  p.el.classList.toggle('is-back', p.back);
  const b = p.el.querySelector('[data-act=depth]'); if (b) { b.textContent = p.back ? '⤒' : '⤓'; b.title = p.back ? 'Bring in front of you' : 'Send behind you'; }
  setTimeout(() => p.el.classList.remove('depth-anim'), 400);
  updateBack();
}
function updateBack() { depthHook?.([...panels].some((q) => q.back && !q.closed)); }
