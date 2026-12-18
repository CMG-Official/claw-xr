// Claw's apps. Every one opens as a panel in your space — nothing jumps out to a browser tab.
import { $, $$, W, H, esc, md, plain, toast, setPill, api, streamClaude, createPanel, findPanel, focusPanel, closePanel, panels, loadOnce, clamp, layout } from './ui.js';
import { keyboardFor, refreshPreview } from './keyboard.js';
import * as X from './extras.js';
import { newClaude, initClaude } from './claude.js';

let hooks = {};
export function initApps(h) {
  hooks = h;
  initClaude({ speak: (t, force) => hooks.speak?.(t, force), keyboardFor, fitTo: (p, r) => fitTo(p, r) });
  setTheme(localStorage.getItem('claw.theme') || 'glass');
  if (localStorage.getItem('claw.handfx') === 'off') document.body.classList.add('no-handfx');
}
export function setTheme(t) { document.body.classList.toggle('theme-light', t === 'light'); localStorage.setItem('claw.theme', t); }
const speak = (t) => hooks.speak?.(t);

export const ICON = {
  claude: '<svg viewBox="0 0 24 24"><g stroke="#d97757" stroke-width="2.6" stroke-linecap="round"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4"/></g></svg>',
  look: '<svg viewBox="0 0 24 24"><defs><linearGradient id="lg" x1="0" x2="1"><stop offset="0" stop-color="#d97757"/><stop offset="1" stop-color="#7c5cff"/></linearGradient></defs><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="url(#lg)" stroke-width="2"/><circle cx="12" cy="12" r="3.4" fill="url(#lg)"/></svg>',
  youtube: '<svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="4.5" fill="#ff0033"/><path d="M10 9l5 3-5 3z" fill="#fff"/></svg>',
  browser: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5" fill="#1a73e8"/><path d="M2.5 12h19M12 2.5c3 3 3 16 0 19M12 2.5c-3 3-3 16 0 19" fill="none" stroke="#fff" stroke-width="1.4"/></svg>',
  maps: '<svg viewBox="0 0 24 24"><path d="M12 2a7 7 0 00-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 00-7-7z" fill="#34a853"/><circle cx="12" cy="9" r="2.7" fill="#fff"/></svg>',
  notes: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="3" fill="#fbbc04"/><path d="M8 8h8M8 12h8M8 16h5" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>',
  weather: '<svg viewBox="0 0 24 24"><circle cx="9" cy="9" r="4.5" fill="#fbbc04"/><path d="M8 19a4 4 0 010-8 5 5 0 019.6 1.5A3.3 3.3 0 0117 19z" fill="#8ab4f8"/></svg>',
  spotify: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#1ed760"/><path d="M6.5 9.3c3.8-1.1 8-.8 11.2 1M7.2 12.4c3.1-.9 6.5-.6 9.2.9M7.9 15.3c2.5-.6 5.1-.4 7.2.8" fill="none" stroke="#111" stroke-width="1.6" stroke-linecap="round"/></svg>',
  keyboard: '<svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="3" fill="#5f6368"/><path d="M6 10h1M9 10h1M12 10h1M15 10h1M18 10h0M7 14h10" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></svg>',
};
const NAMES = { claude: 'Claude', look: 'Look', youtube: 'YouTube', browser: 'Browser', maps: 'Maps', notes: 'Notes', weather: 'Weather', spotify: 'Spotify', keyboard: 'Keyboard' };

export function openApp(app, arg) {
  closeLauncher();
  switch (app) {
    case 'claude': return newClaude(arg);
    case 'look': return openLook(arg);
    case 'youtube': return openYouTube(arg);
    case 'browser': return openBrowser(arg);
    case 'maps': return openMaps(arg);
    case 'notes': return openNotes(arg);
    case 'weather': return openWeather(arg);
    case 'spotify': return openSpotify();
    case 'keyboard': return hooks.keyboard?.();
    case 'directory': return X.openDirectory();
    default: return X.openExtra(app, arg);
  }
}

// ================================================================== Drawn windows
// Pinch with both hands and pull apart: a "New window" appears exactly there. Pick an app or just talk to it.
export function newWindowAt(r) {
  closeLauncher();
  const p = createPanel({ app: 'chooser', title: 'New window', icon: '＋', w: r.w, h: Math.max(120, r.h - 14), x: r.x, y: r.y, chrome: false, cls: 'chooser', html: `
    <div class="nw">New window</div><div class="say">Say “Claw, …” to fill it, or pick:</div>
    <div class="mini">${['claude', 'youtube', 'browser', 'maps', 'notes', 'weather', 'spotify'].map((a) => `<button class="tile" data-open="${a}" title="${NAMES[a]}"><span class="ic">${ICON[a]}</span></button>`).join('')}</div>` });
  p.rect = r;
  $$('[data-open]', p.body).forEach((t) => (t.onclick = () => { p.close(); Promise.resolve(openApp(t.dataset.open)).then((q) => q && fitTo(q, r)); }));
  return p;
}
export function fitTo(p, r) {
  if (!p || !r || p.closed) return;
  const h = p.el.querySelector('.surface').offsetHeight || p.h;
  p.s = clamp(Math.min(r.w / p.w, r.h / h), 0.5, 1.6);
  p.x = r.x + r.w / 2 - p.w / 2; p.y = r.y + r.h / 2 - h / 2;
  layout(p);
}

// ================================================================== Launcher: a floating cluster of round app icons
// Opens near your hand (palm hold / palm menu) or mid-screen, in gently curved rows like Quest's app ring.
let orbit = null;
export function toggleLauncher(x, y) { orbit ? closeLauncher() : openLauncher(x, y); }
export function closeLauncher() {
  if (launcher && !launcher.closed) launcher.close(); launcher = null;
  if (!orbit) return; const o = orbit; orbit = null; o.classList.add('out'); setTimeout(() => o.remove(), 260);
}
export function openLauncher(x, y) {
  if (orbit) return;
  const apps = [...Object.keys(NAMES).map((a) => [a, ICON[a], NAMES[a]]), ...X.installed().filter((a) => X.EXTRAS[a]).map((a) => [a, X.EXTRAS[a].icon, X.EXTRAS[a].name]),
    ['directory', '<span class="emo">🛍</span>', 'Apps'], ['settings', '<span class="emo">⚙️</span>', 'Settings']];
  const per = Math.min(6, Math.ceil(Math.sqrt(apps.length * 1.6)));
  const rows = []; for (let i = 0; i < apps.length; i += per) rows.push(apps.slice(i, i + per));
  const el = document.createElement('div'); el.id = 'orbit';
  const now = new Date();
  el.innerHTML = `<div class="orb-time">${now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</div>` +
    rows.map((r, ri) => `<div class="orb-row" style="--bend:${(ri - (rows.length - 1) / 2) * 10}px">${r.map(([id, ic, n], i) => `<button class="orb-app" data-open="${id}" style="--i:${ri * per + i};--arc:${Math.pow(i - (r.length - 1) / 2, 2) * 7}px"><span class="ic">${ic}</span><small>${esc(n)}</small></button>`).join('')}</div>`).join('') +
    '<button class="orb-close" data-tap title="Close">×</button>';
  document.body.append(el); orbit = el;
  const w = el.offsetWidth, h = el.offsetHeight;
  const cx = x ?? W() / 2, cy = y ?? H() * 0.42;
  el.style.left = `${clamp(cx - w / 2, 16, W() - w - 16)}px`; el.style.top = `${clamp(cy - h * 0.75, 60, H() - h - 110)}px`;
  el.onclick = (e) => {
    const b = e.target.closest('[data-open]');
    if (b) { const id = b.dataset.open; closeLauncher(); return id === 'settings' ? openSettings() : openApp(id); }
    if (e.target.closest('.orb-close')) closeLauncher();
  };
}
// The old Home panel lives on as Settings: search, theme, hand outlines.
let launcher = null;
export function openSettings() {
  if (launcher && !launcher.closed) return focusPanel(launcher);
  const now = new Date();
  launcher = createPanel({ app: 'home', title: 'Settings', icon: '⚙️', w: 560, h: 'auto', x: W() / 2 - 280, y: H() * 0.16, cls: 'home', html: `
    <div class="home-head"><div class="clock">${now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div><div class="date">${now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>
    <form class="home-search"><input placeholder="Search the web, or ask Claude…" autocomplete="off"></form>
    <div class="home-row"><button class="pillbtn ghost" data-theme>${document.body.classList.contains('theme-light') ? '◐ Glass look' : '◑ Light look'}</button><button class="pillbtn ghost" data-handfx>${document.body.classList.contains('no-handfx') ? 'Show hand outlines' : 'Hide hand outlines'}</button><button class="pillbtn ghost" data-direct>${localStorage.getItem('claw.direct') === 'on' ? 'Direct grab: on' : 'Direct grab: off'}</button></div>
    <div class="grid">${Object.keys(NAMES).map((a) => `<button class="tile" data-open="${a}"><span class="ic">${ICON[a]}</span><span>${NAMES[a]}</span></button>`).join('')}${X.installed().filter((a) => X.EXTRAS[a]).map((a) => `<button class="tile" data-open="${a}"><span class="ic">${X.EXTRAS[a].icon}</span><span>${esc(X.EXTRAS[a].name)}</span></button>`).join('')}<button class="tile" data-open="directory"><span class="ic"><span class="emo">🛍</span></span><span>App Directory</span></button></div>` });
  $$('.tile', launcher.body).forEach((t) => (t.onclick = () => openApp(t.dataset.open)));
  $('[data-theme]', launcher.body).onclick = () => { setTheme(document.body.classList.contains('theme-light') ? 'glass' : 'light'); launcher.close(); launcher = null; openSettings(); };
  $('[data-handfx]', launcher.body).onclick = () => { document.body.classList.toggle('no-handfx'); localStorage.setItem('claw.handfx', document.body.classList.contains('no-handfx') ? 'off' : 'on'); launcher.close(); launcher = null; openSettings(); };
  $('[data-direct]', launcher.body).onclick = (e) => { const on = localStorage.getItem('claw.direct') !== 'on'; hooks.setDirect?.(on); e.target.textContent = on ? 'Direct grab: on' : 'Direct grab: off'; };
  $('form', launcher.body).onsubmit = (e) => { e.preventDefault(); const q = $('input', launcher.body).value.trim(); if (q) openApp('browser', q); };
  return launcher;
}

// ================================================================== Claude — see claude.js
export { newClaude, claudeTarget } from './claude.js';

// ================================================================== Look (camera vision, Gemini-Live style)
const lookState = { on: false, sessionId: null, ctrl: null };
export const looking = () => lookState.on;
export function openLook(question) {
  if (!lookState.on) {
    lookState.on = true; document.body.classList.add('looking');
    $('#look').hidden = false; $('#look-q').textContent = ''; $('#look-a').textContent = 'Ask about anything you can see — just talk.';
    hooks.onLook?.(true);
  }
  if (question) askLook(question);
}
export function closeLook() {
  lookState.ctrl?.abort(); lookState.on = false; lookState.sessionId = null;
  document.body.classList.remove('looking'); $('#look').hidden = true; hooks.onLook?.(false);
}
function frame() {
  const cam = $('#cam'), c = document.createElement('canvas');
  const w = Math.min(1024, cam.videoWidth || 1024); c.width = w; c.height = Math.round(w * ((cam.videoHeight || 576) / (cam.videoWidth || 1024)));
  c.getContext('2d').drawImage(cam, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}
export async function askLook(q) {
  if (!lookState.on) openLook();
  lookState.ctrl?.abort();
  const ctrl = (lookState.ctrl = new AbortController());
  $('#look-q').textContent = q; const a = $('#look-a'); a.textContent = 'Looking…'; a.classList.add('thinking-text');
  let text = '';
  try {
    await streamClaude('look', { image: frame(), prompt: q, sessionId: lookState.sessionId }, (ev) => {
      if (ev.type === 'session') lookState.sessionId = ev.sessionId;
      else if (ev.type === 'text') { text += ev.text; a.textContent = plain(text); a.classList.remove('thinking-text'); }
      else if (ev.type === 'result') { lookState.sessionId = ev.sessionId || lookState.sessionId; if (!text && ev.result) a.textContent = plain(ev.result); text = ev.result || text; }
      else if (ev.type === 'error') a.textContent = ev.message;
    }, ctrl.signal);
    if (text) speak(text);
  } catch (e) { if (e.name !== 'AbortError') a.textContent = 'Lost connection to the Claw server.'; }
}

// ================================================================== YouTube
export function openYouTube(q) {
  let p = findPanel('youtube');
  if (!p) {
    p = createPanel({ app: 'youtube', title: 'YouTube', icon: ICON.youtube, w: Math.round(Math.min(1240, W() * 0.68)), h: Math.round(Math.min(820, H() * 0.72)), html: `
      <form class="bar"><input placeholder="Search YouTube" autocomplete="off"></form><div class="scroll yt-grid"><div class="hint">Search for anything — or say “Claw, play lofi on YouTube”.</div></div>` });
    $('form', p.body).onsubmit = (e) => { e.preventDefault(); const v = $('input', p.body).value.trim(); if (v) ytSearch(p, v); };
  } else focusPanel(p);
  if (q) { $('input', p.body).value = q; return ytSearch(p, q); }
  return p;
}
async function ytSearch(p, q, autoplay = false) {
  const grid = $('.yt-grid', p.body); grid.innerHTML = '<div class="hint">Searching…</div>';
  const r = await api('youtube', { q }).catch(() => null);
  if (!r?.results?.length) { grid.innerHTML = '<div class="hint">No results.</div>'; return; }
  grid.innerHTML = r.results.map((v, i) => `<button class="result yt" data-i="${i}"><img src="https://i.ytimg.com/vi/${v.id}/mqdefault.jpg" alt=""><span class="len">${esc(v.length)}</span>
    <b>${esc(v.title)}</b><small>${esc(v.channel)} · ${esc(v.views)}${v.age ? ` · ${esc(v.age)}` : ''}</small></button>`).join('');
  $$('.result', grid).forEach((b) => (b.onclick = () => playVideo(r.results[+b.dataset.i])));
  if (autoplay) playVideo(r.results[0]);
}
export async function playOnYouTube(q) { const p = openYouTube(); $('input', p.body).value = q; await ytSearch(p, q, true); }

let player = null, yt = {};
function playVideo(v) {
  if (player && !player.closed) player.close();
  const w = Math.round(Math.min(1280, W() * 0.64));
  player = createPanel({ app: 'video', title: v.title, icon: ICON.youtube, w, h: 'auto', x: W() / 2 - w / 2 + 120, y: H() * 0.1, cls: 'player', html: `
    <div class="vid"><iframe allow="autoplay; encrypted-media; picture-in-picture" src="https://www.youtube.com/embed/${v.id}?enablejsapi=1&autoplay=1&playsinline=1&rel=0&origin=${encodeURIComponent(location.origin)}"></iframe></div>
    <div class="ctrls"><button class="ib" data-c="back" title="-10s">⟲</button><button class="ib big" data-c="play">❚❚</button><button class="ib" data-c="fwd" title="+10s">⟳</button>
      <span class="t0">0:00</span><div class="track handle-drag"><i></i></div><span class="t1">${esc(v.length || '')}</span><button class="ib" data-c="mute">🔊</button></div>` });
  const info = createPanel({ app: 'videoinfo', title: 'About', icon: 'ℹ', w: 300, h: 'auto', x: Math.max(16, player.x - 330), y: player.y + 30, cls: 'info', html: `
    <h3>${esc(v.title)}</h3><div class="ch"><span class="av">${esc(v.channel[0] || '?')}</span><div><b>${esc(v.channel)}</b><small>${esc(v.views)}${v.age ? ` · ${esc(v.age)}` : ''}</small></div></div>
    <p>${esc(v.about || 'No description.')}</p><button class="pillbtn" data-more>More like this</button>` });
  $('[data-more]', info.body).onclick = () => openYouTube(v.title.split(/[|\-–(]/)[0].trim());
  const frameEl = $('iframe', player.body);
  const cmd = (func, args = []) => frameEl.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
  yt = { cmd, frameEl, p: player, state: 1, t: 0, dur: 0, muted: false };
  frameEl.onload = () => { const hi = () => frameEl.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*'); hi(); setTimeout(hi, 800); };
  $('.ctrls', player.body).onclick = (e) => {
    const c = e.target.closest('[data-c]')?.dataset.c; if (!c) return;
    if (c === 'play') cmd(yt.state === 1 ? 'pauseVideo' : 'playVideo');
    if (c === 'back') cmd('seekTo', [Math.max(0, yt.t - 10), true]);
    if (c === 'fwd') cmd('seekTo', [yt.t + 10, true]);
    if (c === 'mute') cmd(yt.muted ? 'unMute' : 'mute');
  };
  // Pinch-drag along the progress bar to scrub.
  const track = $('.track', player.body);
  const seekAt = (x) => { const r = track.getBoundingClientRect(); if (yt.dur) cmd('seekTo', [clamp((x - r.left) / r.width, 0, 1) * yt.dur, true]); };
  track._drag = { start: seekAt, move: seekAt };
  track.onclick = (e) => seekAt(e.clientX);
  player.onclose = () => { if (!info.closed) info.close(); };
  info.onclose = () => {};
  focusPanel(player);
}
export function ytControl(c) { if (!player || player.closed) return false; ({ play: () => yt.cmd('playVideo'), pause: () => yt.cmd('pauseVideo'), back: () => yt.cmd('seekTo', [Math.max(0, yt.t - 10), true]), fwd: () => yt.cmd('seekTo', [yt.t + 10, true]) })[c]?.(); return true; }
addEventListener('message', (e) => {
  let host = ''; try { host = new URL(e.origin).hostname; } catch { return; } // origin can be "null"
  if (!/youtube\.com$/.test(host) || !yt.p || yt.p.closed) return;
  let d; try { d = JSON.parse(e.data); } catch { return; }
  const i = d.info || {};
  if (i.playerState !== undefined) yt.state = i.playerState;
  if (i.currentTime !== undefined) yt.t = i.currentTime;
  if (i.duration) yt.dur = i.duration;
  if (i.muted !== undefined) yt.muted = i.muted;
  const b = yt.p.body, f = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  $('[data-c=play]', b).textContent = yt.state === 1 ? '❚❚' : '▶';
  $('[data-c=mute]', b).textContent = yt.muted ? '🔇' : '🔊';
  $('.t0', b).textContent = f(yt.t); if (yt.dur) $('.t1', b).textContent = f(yt.dur);
  $('.track i', b).style.width = `${yt.dur ? (100 * yt.t) / yt.dur : 0}%`;
});

// ================================================================== Browser (real websites, hand-driven)
// Pages load through Claw's proxy on its own origin (port + 1), so sites that refuse framing still show,
// and a bridge script inside the page takes taps, scrolls and typing from your hands. "Reader" gives a clean text view.
const START = [['Wikipedia', 'https://en.wikipedia.org/wiki/Main_Page'], ['BBC News', 'https://www.bbc.com/news'], ['Hacker News', 'https://news.ycombinator.com'], ['NASA', 'https://www.nasa.gov/news/'], ['motocite', 'https://motocite.com']];
const PROXY = `${location.protocol}//127.0.0.1:${Number(location.port || 80) + 1}`;
export function openBrowser(input) {
  let p = findPanel('browser');
  if (!p) {
    p = createPanel({ app: 'browser', title: 'Browser', icon: ICON.browser, w: Math.round(Math.min(1320, W() * 0.74)), h: Math.round(Math.min(860, H() * 0.74)), html: `
      <form class="bar"><button type="button" class="ib" data-b="back">‹</button><input placeholder="Search or type a web address" autocomplete="off"><button type="button" class="pillbtn ghost" data-b="mode" hidden>Reader</button></form>
      <div class="scroll reader"></div>` });
    p.hist = [];
    $('form', p.body).onsubmit = (e) => { e.preventDefault(); const v = $('input', p.body).value.trim(); if (v) go(p, v); };
    $('[data-b=back]', p.body).onclick = () => {
      const f = $('iframe.proxied', p.body);
      if (f && p.frameDepth > 1) { p.frameDepth -= 2; f.contentWindow?.postMessage({ claw: 1, type: 'back' }, '*'); return; }
      p.hist.pop(); const prev = p.hist.pop(); prev ? go(p, prev) : startPage(p);
    };
    $('[data-b=mode]', p.body).onclick = () => (p.mode === 'live' ? showReader(p, p.url) : showLive(p, p.url));
    startPage(p);
  } else focusPanel(p);
  if (input) go(p, input);
  return p;
}
function startPage(p) {
  $('.reader', p.body).classList.remove('is-live');
  $('.reader', p.body).innerHTML = `<div class="start"><div class="hint">Pinch a site, or search with the bar above.</div>${START.map(([n, u]) => `<button class="tile site" data-href="${u}"><span class="fav">${n[0]}</span>${n}</button>`).join('')}</div>`;
  p.setTitle('Browser'); $('input', p.body).value = ''; $('[data-b=mode]', p.body).hidden = true;
}
const isUrl = (s) => /^https?:\/\//i.test(s) || (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s) && !/\s/.test(s));
async function go(p, input) {
  $('input', p.body).value = input; p.hist.push(input);
  if (isUrl(input)) return showLive(p, /^https?:/i.test(input) ? input : `https://${input}`);
  const rd = $('.reader', p.body); rd.classList.remove('is-live'); rd.scrollTop = 0; rd.innerHTML = '<div class="hint">Searching…</div>';
  $('[data-b=mode]', p.body).hidden = true;
  const r = await api('search', { q: input }).catch(() => null);
  p.setTitle(`Search: ${input}`);
  rd.innerHTML = r?.results?.length ? `<div class="hint">Results from ${esc(r.source)}</div>${r.results.map((x) => `<a class="result web" data-href="${esc(x.url)}"><small>${esc(x.host || '')}</small><b>${esc(x.title)}</b><span>${esc(x.snippet)}</span></a>`).join('')}
    <button class="pillbtn" data-ask>Ask Claude instead</button>` : '<div class="hint">No results.</div>';
  const ask = $('[data-ask]', rd); if (ask) ask.onclick = () => openApp('claude', input);
}
function showLive(p, url) {
  p.mode = 'live'; p.url = url; p.frameDepth = 0;
  const rd = $('.reader', p.body); rd.classList.add('is-live'); rd.scrollTop = 0;
  rd.innerHTML = `<iframe class="proxied" referrerpolicy="no-referrer" src="${PROXY}/proxy?u=${encodeURIComponent(url)}"></iframe>`;
  $('[data-b=mode]', p.body).hidden = false; $('[data-b=mode]', p.body).textContent = 'Reader';
  p.setTitle(new URL(url).hostname);
}
async function showReader(p, url) {
  p.mode = 'reader';
  const rd = $('.reader', p.body); rd.classList.remove('is-live'); rd.innerHTML = '<div class="hint">Loading…</div>'; rd.scrollTop = 0;
  $('[data-b=mode]', p.body).textContent = 'Live page';
  const r = await api('page', { url }).catch(() => null);
  if (!r || r.error) { rd.innerHTML = `<div class="hint">Couldn't open that page${r?.error ? ` (${esc(r.error)})` : ''}.</div>`; return; }
  p.setTitle(r.title); $('input', p.body).value = r.url;
  const link = (s) => esc(s).replace(/\u0001([^\u0002]*)\u0002([^\u0003]*)\u0003/g, (_, u, t) => `<a data-href="${u}">${t}</a>`);
  let html = `<article><div class="src">${esc(new URL(r.url).hostname)}</div>`, inList = false;
  for (const b of r.blocks) {
    if (b.t === 'li' && !inList) { html += '<ul>'; inList = true; } else if (b.t !== 'li' && inList) { html += '</ul>'; inList = false; }
    if (b.t === 'h') html += `<h2>${link(b.x)}</h2>`;
    else if (b.t === 'p') html += `<p>${link(b.x)}</p>`;
    else if (b.t === 'li') html += `<li>${link(b.x)}</li>`;
    else if (b.t === 'pre') html += `<pre>${esc(b.x)}</pre>`;
    else if (b.t === 'img') html += `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(b.src)}" alt="" onerror="this.remove()">`;
  }
  rd.innerHTML = `${html}${inList ? '</ul>' : ''}</article>`;
}
// Messages from live pages: where they navigated, and text boxes you tapped (→ floating keyboard).
let remote = null;
addEventListener('message', (e) => {
  if (e.origin !== PROXY || !e.data || e.data.claw !== 1) return;
  const frame = $$('iframe.proxied').find((f) => f.contentWindow === e.source); if (!frame) return;
  const p = frame.closest('.panel')?._panel; const d = e.data;
  if (d.type === 'nav' && p) { p.url = d.url; p.frameDepth = (p.frameDepth || 0) + 1; $('input', p.body).value = d.url; p.setTitle(d.title || new URL(d.url).hostname); }
  else if (d.type === 'field') {
    const post = (m) => frame.contentWindow?.postMessage({ claw: 1, ...m }, '*');
    remote = { remote: true, frame, value: d.value || '', insert: (text) => post({ type: 'type', text }), backspace: () => post({ type: 'key', key: 'Backspace' }), enter: () => post({ type: 'key', key: 'Enter' }) };
    keyboardFor(remote);
  } else if (d.type === 'fieldvalue' && remote?.frame === frame) { remote.value = d.value; refreshPreview(); }
});
// Any link inside Claw opens in the Browser panel.
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-href]'); if (!a) return;
  e.preventDefault(); const p = a.closest('.panel')?._panel;
  p?.app === 'browser' ? go(p, a.dataset.href) : openBrowser(a.dataset.href);
});

// ================================================================== Maps (OpenStreetMap via Leaflet; hand-pannable)
export async function openMaps(q) {
  let p = findPanel('maps');
  if (!p) {
    p = createPanel({ app: 'maps', title: 'Maps', icon: ICON.maps, w: 560, h: 540, html: `
      <form class="bar"><input placeholder="Search a place" autocomplete="off"></form>
      <div class="mapwrap"><div class="map handle-drag"></div>
      <div class="mapbtns"><button class="ib" data-z="1">+</button><button class="ib" data-z="-1">−</button><button class="ib" data-layer title="Satellite">◐</button><button class="ib" data-me title="My location">◎</button></div></div>` });
    await loadOnce('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'); await loadOnce('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js');
    const L = window.L, el = $('.map', p.body);
    const street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
    const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Esri' });
    const map = L.map(el, { zoomControl: false, attributionControl: true }).setView([20.59, 78.96], 4);
    street.addTo(map); p.map = map; p.marker = null;
    let last;
    el._drag = { start: (x, y) => (last = { x, y }), move: (x, y) => { map.panBy([(last.x - x) / p.s, (last.y - y) / p.s], { animate: false }); last = { x, y }; } };
    $$('[data-z]', p.body).forEach((b) => (b.onclick = () => map.setZoom(map.getZoom() + +b.dataset.z)));
    $('[data-layer]', p.body).onclick = () => { if (map.hasLayer(street)) { map.removeLayer(street); sat.addTo(map); } else { map.removeLayer(sat); street.addTo(map); } };
    $('[data-me]', p.body).onclick = () => navigator.geolocation?.getCurrentPosition((g) => mark(p, g.coords.latitude, g.coords.longitude, 'You are here', 15), () => toast('Location is off'));
    $('form', p.body).onsubmit = (e) => { e.preventDefault(); const v = $('input', p.body).value.trim(); if (v) place(p, v); };
    setTimeout(() => map.invalidateSize(), 50);
  } else focusPanel(p);
  if (q) { $('input', p.body).value = q; place(p, q); }
  return p;
}
function mark(p, lat, lon, label, z = 14) {
  p.map.setView([lat, lon], z);
  p.marker?.remove(); p.marker = window.L.marker([lat, lon]).addTo(p.map).bindPopup(esc(label)).openPopup();
}
async function place(p, q) {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`).then((r) => r.json()).catch(() => []);
  if (!r[0]) return toast(`Couldn't find ${q}`);
  const kind = r[0].addresstype || r[0].type;
  mark(p, +r[0].lat, +r[0].lon, r[0].display_name.split(',').slice(0, 2).join(','), /country/.test(kind) ? 5 : /state|region/.test(kind) ? 7 : /city|town/.test(kind) ? 12 : 16);
}

// ================================================================== Notes
const loadNotes = () => { try { return JSON.parse(localStorage.getItem('claw.notes')) || []; } catch { return []; } };
const saveNotes = (n) => localStorage.setItem('claw.notes', JSON.stringify(n));
export function openNotes(newText) {
  let p = findPanel('notes');
  if (!p) {
    p = createPanel({ app: 'notes', title: 'Notes', icon: ICON.notes, w: 520, h: 440, html: `
      <div class="notes"><div class="list scroll"></div><div class="edit"><textarea placeholder="Pinch here, then type with the keyboard or say “Claw, take a note …”"></textarea></div></div>
      <div class="bar"><button class="pillbtn" data-new>+ New note</button><button class="pillbtn ghost" data-del>Delete</button></div>` });
    const ta = $('textarea', p.body);
    p.notes = loadNotes(); p.cur = 0;
    if (!p.notes.length) p.notes.push({ text: '', t: Date.now() });
    p.render = () => {
      $('.list', p.body).innerHTML = p.notes.map((n, i) => `<button class="note${i === p.cur ? ' on' : ''}" data-i="${i}"><b>${esc(n.text.split('\n')[0] || 'New note')}</b><small>${new Date(n.t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</small></button>`).join('');
      ta.value = p.notes[p.cur]?.text || '';
    };
    $('.list', p.body).onclick = (e) => { const b = e.target.closest('.note'); if (b) { p.cur = +b.dataset.i; p.render(); } };
    ta.oninput = () => { p.notes[p.cur].text = ta.value; p.notes[p.cur].t = Date.now(); saveNotes(p.notes); $('.note.on b', p.body).textContent = ta.value.split('\n')[0] || 'New note'; };
    $('[data-new]', p.body).onclick = () => { p.notes.unshift({ text: '', t: Date.now() }); p.cur = 0; saveNotes(p.notes); p.render(); keyboardFor(ta); ta.focus(); };
    $('[data-del]', p.body).onclick = () => { p.notes.splice(p.cur, 1); if (!p.notes.length) p.notes.push({ text: '', t: Date.now() }); p.cur = 0; saveNotes(p.notes); p.render(); };
    p.render();
  } else focusPanel(p);
  if (newText) { if (p.notes.length === 1 && !p.notes[0].text) p.notes.pop(); p.notes.unshift({ text: newText, t: Date.now() }); p.cur = 0; saveNotes(p.notes); p.render(); toast('Note saved'); }
  return p;
}

// ================================================================== Weather (Open-Meteo, no key)
const WMO = { 0: ['☀️', 'Clear'], 1: ['🌤', 'Mostly clear'], 2: ['⛅', 'Partly cloudy'], 3: ['☁️', 'Cloudy'], 45: ['🌫', 'Fog'], 48: ['🌫', 'Fog'], 51: ['🌦', 'Drizzle'], 53: ['🌦', 'Drizzle'], 55: ['🌦', 'Drizzle'],
  61: ['🌧', 'Rain'], 63: ['🌧', 'Rain'], 65: ['🌧', 'Heavy rain'], 71: ['🌨', 'Snow'], 73: ['🌨', 'Snow'], 75: ['❄️', 'Heavy snow'], 80: ['🌦', 'Showers'], 81: ['🌧', 'Showers'], 82: ['⛈', 'Heavy showers'], 95: ['⛈', 'Thunderstorm'], 96: ['⛈', 'Thunderstorm'], 99: ['⛈', 'Thunderstorm'] };
const wmo = (c) => WMO[c] || ['🌡', '—'];
export function openWeather(city) {
  let p = findPanel('weather');
  if (!p) {
    p = createPanel({ app: 'weather', title: 'Weather', icon: ICON.weather, w: 420, h: 'auto', html: `<form class="bar"><input placeholder="City" autocomplete="off"></form><div class="wx"><div class="hint">Finding you…</div></div>` });
    $('form', p.body).onsubmit = (e) => { e.preventDefault(); const v = $('input', p.body).value.trim(); if (v) weatherFor(p, v); };
  } else focusPanel(p);
  if (city) weatherFor(p, city);
  else navigator.geolocation?.getCurrentPosition((g) => showWeather(p, g.coords.latitude, g.coords.longitude, 'Your location'),
    () => weatherFor(p, (Intl.DateTimeFormat().resolvedOptions().timeZone.split('/').pop() || 'London').replace(/_/g, ' ')), { timeout: 6000 });
  return p;
}
async function weatherFor(p, city) {
  const g = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(city)}`).then((r) => r.json()).catch(() => null);
  const c = g?.results?.[0]; if (!c) return toast(`Couldn't find ${city}`);
  showWeather(p, c.latitude, c.longitude, [c.name, c.admin1, c.country_code].filter(Boolean).join(', '));
}
async function showWeather(p, lat, lon, label) {
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m&hourly=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=6`;
  const w = await fetch(u).then((r) => r.json()).catch(() => null);
  if (!w?.current) return ($('.wx', p.body).innerHTML = '<div class="hint">Weather is unavailable.</div>');
  const cur = w.current, [ic, txt] = wmo(cur.weather_code);
  const nowIdx = Math.max(0, w.hourly.time.findIndex((t) => t >= cur.time.slice(0, 13)));
  const hrs = w.hourly.time.slice(nowIdx, nowIdx + 12).map((t, i) => `<div><small>${i ? new Date(t).toLocaleTimeString([], { hour: 'numeric' }) : 'Now'}</small><span>${wmo(w.hourly.weather_code[nowIdx + i])[0]}</span><b>${Math.round(w.hourly.temperature_2m[nowIdx + i])}°</b></div>`).join('');
  const days = w.daily.time.map((t, i) => `<div class="day"><span>${i ? new Date(t).toLocaleDateString([], { weekday: 'short' }) : 'Today'}</span><span>${wmo(w.daily.weather_code[i])[0]}</span><span class="lo">${Math.round(w.daily.temperature_2m_min[i])}°</span><span class="hi">${Math.round(w.daily.temperature_2m_max[i])}°</span></div>`).join('');
  $('.wx', p.body).innerHTML = `<div class="wx-now"><div><div class="place">${esc(label)}</div><div class="temp">${Math.round(cur.temperature_2m)}°</div><div>${txt} · feels ${Math.round(cur.apparent_temperature)}°</div>
    <small>Humidity ${cur.relative_humidity_2m}% · Wind ${Math.round(cur.wind_speed_10m)} km/h</small></div><div class="big">${ic}</div></div>
    <div class="hours scroll">${hrs}</div><div class="days">${days}</div>`;
  p.setTitle(`Weather · ${label.split(',')[0]}`);
  p.summary = `${Math.round(cur.temperature_2m)} degrees and ${txt.toLowerCase()} in ${label.split(',')[0]}`;
}

// ================================================================== Spotify (opens and controls the Spotify app on this Mac)
// Quick-play playlists are Spotify's own editorial ones.
export const PLAYLISTS = [
  ['Today\'s Top Hits', 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M'], ['lofi beats', 'spotify:playlist:37i9dQZF1DWWQRwui0ExPn'],
  ['Hot Hits Hindi', 'spotify:playlist:37i9dQZF1DX0XUfTFmNBRM'], ['RapCaviar', 'spotify:playlist:37i9dQZF1DX0XUsuxWHRQd'],
  ['Peaceful Piano', 'spotify:playlist:37i9dQZF1DX4sWSpwq3LiO'], ['Phonk', 'spotify:playlist:37i9dQZF1DWWY64wDtewQt'],
];
export function openSpotify() {
  let p = findPanel('spotify');
  if (p) { focusPanel(p); spotify('launch'); return p; }
  p = createPanel({ app: 'spotify', title: 'Spotify', icon: ICON.spotify, w: 440, h: 'auto', x: W() - 500, y: H() * 0.14, html: `
    <div class="sp"><div class="sp-bg"></div>
      <div class="sp-top"><div class="art"></div><div class="meta"><div class="name">—</div><div class="artist">Not playing</div><div class="album"></div></div></div>
      <div class="bar2 handle-drag" data-seek><i></i><b></b></div><div class="times"><span class="t0">0:00</span><span class="t1">0:00</span></div>
      <div class="ctrls"><button class="ib sm" data-sp="shuffle" title="Shuffle">⤮</button><button class="ib" data-sp="prev">⏮</button><button class="ib big" data-sp="playpause">▶</button><button class="ib" data-sp="next">⏭</button><button class="ib sm" data-sp="repeat" title="Repeat">↻</button></div>
      <div class="vol"><button class="ib sm" data-vol="-10">🔈</button><div class="vbar handle-drag" data-vol-bar><i></i></div><button class="ib sm" data-vol="10">🔊</button><span class="vnum">—</span></div>
    </div>` });
  p.state = {};
  $$('[data-sp]', p.body).forEach((b) => (b.onclick = () => spotify(b.dataset.sp)));
  $$('[data-vol]', p.body).forEach((b) => (b.onclick = () => spotify('volume', clamp((p.state.volume || 50) + +b.dataset.vol, 0, 100))));
  // Pinch-drag (or click) along the bars to seek / set volume.
  const along = (el, x) => { const r = el.getBoundingClientRect(); return clamp((x - r.left) / r.width, 0, 1); };
  const seek = $('[data-seek]', p.body), vbar = $('[data-vol-bar]', p.body);
  const doSeek = (x) => p.state.duration && spotify('seek', along(seek, x) * p.state.duration);
  let vT = 0; const doVol = (x) => { const v = Math.round(along(vbar, x) * 100); $('.vbar i', p.body).style.width = `${v}%`; clearTimeout(vT); vT = setTimeout(() => spotify('volume', v), 60); };
  seek._drag = { start: doSeek, move: doSeek }; seek.onclick = (e) => doSeek(e.clientX);
  vbar._drag = { start: doVol, move: doVol }; vbar.onclick = (e) => doVol(e.clientX);
  const t = setInterval(() => spotify('status'), 1200); p.onclose = () => clearInterval(t);
  spotify('launch'); // opens the Spotify app in the background if it isn't running
  return p;
}
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export async function spotify(action, value) {
  const r = await api('spotify', { action, value }).catch(() => null);
  const p = findPanel('spotify'); if (!r || !p) return r;
  const q = (s) => $(s, p.body);
  if (!r.running) { q('.name').textContent = 'Starting Spotify…'; q('.artist').textContent = 'Pinch ▶ if nothing plays'; return r; }
  p.state = r;
  q('.name').textContent = r.name || '—'; q('.artist').textContent = r.artist || ''; q('.album').textContent = r.album || '';
  if (r.artwork) { q('.art').style.backgroundImage = `url("${r.artwork}")`; q('.sp-bg').style.backgroundImage = `url("${r.artwork}")`; }
  q('[data-sp=playpause]').textContent = r.state === 'playing' ? '❚❚' : '▶';
  q('[data-sp=shuffle]').classList.toggle('on', !!r.shuffling); q('[data-sp=repeat]').classList.toggle('on', !!r.repeating);
  q('.bar2 i').style.width = `${r.duration ? (100 * r.position) / r.duration : 0}%`;
  q('.t0').textContent = fmt(r.position || 0); q('.t1').textContent = fmt(r.duration || 0);
  if (r.volume != null) { q('.vbar i').style.width = `${r.volume}%`; q('.vnum').textContent = r.volume; }
  return r;
}
