// App Directory + extra apps. Apps you add show up on Home (saved in localStorage).
import { $, $$, W, H, esc, toast, createPanel, findPanel, focusPanel, clamp } from './ui.js';
import { openBrowser, newClaude, openLook, openApp } from './apps.js';

const e = (s) => `<span class="emo">${s}</span>`;
export const EXTRAS = {
  calculator: { name: 'Calculator', icon: e('🧮'), desc: 'Big buttons, easy to pinch.', open: openCalculator },
  timer: { name: 'Timer', icon: e('⏱️'), desc: 'Countdown timer and stopwatch.', open: openTimer },
  whiteboard: { name: 'Whiteboard', icon: e('🖍'), desc: 'Pinch and drag to draw in the air.', open: openWhiteboard },
  photobooth: { name: 'Photo Booth', icon: e('📸'), desc: 'Take a photo with a countdown; ask Claude about it.', open: openPhotoBooth },
  news: { name: 'News', icon: e('📰'), desc: 'Top stories from Hacker News.', open: openNews },
  dictionary: { name: 'Dictionary', icon: e('📖'), desc: 'Meanings, examples and pronunciation.', open: openDictionary },
  translate: { name: 'Translate', icon: e('🌐'), desc: 'Translate anything with Claude.', open: openTranslate },
  worldclock: { name: 'World Clock', icon: e('🕰️'), desc: 'Time in cities around the world.', open: openClock },
  // Web apps open in the Browser panel.
  wikipedia: { name: 'Wikipedia', icon: e('📚'), desc: 'The free encyclopedia.', web: 'https://en.m.wikipedia.org' },
  lichess: { name: 'Lichess', icon: e('♞'), desc: 'Play chess.', web: 'https://lichess.org' },
  desmos: { name: 'Desmos', icon: e('📈'), desc: 'Graphing calculator.', web: 'https://www.desmos.com/calculator' },
  excalidraw: { name: 'Excalidraw', icon: e('✏️'), desc: 'Sketchy diagrams.', web: 'https://excalidraw.com' },
  motocite: { name: 'motocite', icon: e('🎮'), desc: 'Small games that are hard to stop playing.', web: 'https://motocite.com' },
  hackernews: { name: 'Hacker News', icon: e('🟧'), desc: 'The site itself, live.', web: 'https://news.ycombinator.com' },
};
for (const a of Object.values(EXTRAS)) if (a.web) a.open = () => openBrowser(a.web);

const KEY = 'claw.installed';
export const installed = () => { try { return JSON.parse(localStorage.getItem(KEY)) || ['calculator', 'timer', 'whiteboard']; } catch { return []; } };
const setInstalled = (l) => localStorage.setItem(KEY, JSON.stringify(l));
export function openExtra(id, arg) { return EXTRAS[id]?.open?.(arg); }
export function findAppByName(name) {
  const n = name.toLowerCase().replace(/\s+/g, '');
  return Object.keys(EXTRAS).find((k) => k === n || EXTRAS[k].name.toLowerCase().replace(/\s+/g, '') === n);
}

// ================================================================== App Directory
export function openDirectory() {
  let p = findPanel('directory'); if (p) { focusPanel(p); return p; }
  p = createPanel({ app: 'directory', title: 'App Directory', icon: e('🛍'), w: Math.round(Math.min(980, W() * 0.6)), h: Math.round(Math.min(760, H() * 0.72)), html: '<div class="scroll dir"></div>' });
  const render = () => {
    const have = new Set(installed());
    const card = (id) => { const a = EXTRAS[id]; return `<div class="dcard"><span class="ic">${a.icon}</span><div class="dt"><b>${esc(a.name)}</b><small>${esc(a.desc)}</small></div>
      <button class="pillbtn ghost" data-open="${id}">Open</button><button class="pillbtn${have.has(id) ? ' ghost' : ''}" data-add="${id}">${have.has(id) ? 'Remove' : 'Add to Home'}</button></div>`; };
    const ids = Object.keys(EXTRAS);
    $('.dir', p.body).innerHTML = `<h3>Apps</h3>${ids.filter((i) => !EXTRAS[i].web).map(card).join('')}<h3>Web apps <small>open in the Browser</small></h3>${ids.filter((i) => EXTRAS[i].web).map(card).join('')}`;
    $$('[data-open]', p.body).forEach((b) => (b.onclick = () => openExtra(b.dataset.open)));
    $$('[data-add]', p.body).forEach((b) => (b.onclick = () => {
      const l = installed(), id = b.dataset.add;
      setInstalled(l.includes(id) ? l.filter((x) => x !== id) : [...l, id]);
      toast(l.includes(id) ? `Removed ${EXTRAS[id].name} from Home` : `Added ${EXTRAS[id].name} to Home`); render();
    }));
  };
  render();
  return p;
}

// ================================================================== Calculator
function openCalculator() {
  let p = findPanel('calculator'); if (p) { focusPanel(p); return p; }
  p = createPanel({ app: 'calculator', title: 'Calculator', icon: EXTRAS.calculator.icon, w: 380, h: 'auto', html: `
    <div class="calc"><div class="cdisp"><small></small><b>0</b></div><div class="ckeys">${['C', '±', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', '.', '⌫', '='].map((k) => `<button class="ck${'÷×−+='.includes(k) ? ' op' : ''}${k === 'C' ? ' fn' : ''}" data-k="${k}">${k}</button>`).join('')}</div></div>` });
  let expr = '';
  const show = (v, sub = '') => { $('.cdisp b', p.body).textContent = v || '0'; $('.cdisp small', p.body).textContent = sub; };
  const evalExpr = (s) => { const js = s.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-'); if (!/^[\d+\-*/.%() ]+$/.test(js)) return 'Error'; try { const v = Function(`"use strict";return (${js.replace(/%/g, '/100')})`)(); return Number.isFinite(v) ? String(+v.toFixed(10)) : 'Error'; } catch { return 'Error'; } };
  $('.ckeys', p.body).onclick = (ev) => {
    const k = ev.target.closest('[data-k]')?.dataset.k; if (!k) return;
    if (k === 'C') expr = ''; else if (k === '⌫') expr = expr.slice(0, -1);
    else if (k === '=') { const r = evalExpr(expr); show(r, `${expr} =`); expr = r === 'Error' ? '' : r; return; }
    else if (k === '±') expr = expr.startsWith('-') ? expr.slice(1) : `-${expr}`;
    else expr += k;
    show(expr);
  };
  return p;
}

// ================================================================== Timer + stopwatch
function beep() { try { const c = new AudioContext(), o = c.createOscillator(), g = c.createGain(); o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.setValueAtTime(0.25, c.currentTime); for (let i = 0; i < 6; i++) g.gain.setValueAtTime(i % 2 ? 0 : 0.25, c.currentTime + i * 0.25); o.start(); o.stop(c.currentTime + 1.5); } catch {} }
function openTimer(minutes) {
  let p = findPanel('timer');
  if (!p) {
    p = createPanel({ app: 'timer', title: 'Timer', icon: EXTRAS.timer.icon, w: 420, h: 'auto', html: `
      <div class="tmr"><div class="tabs"><button class="pillbtn" data-tab="timer">Timer</button><button class="pillbtn ghost" data-tab="sw">Stopwatch</button></div>
      <div class="big">05:00</div>
      <div class="presets">${[1, 3, 5, 10, 15, 25].map((m) => `<button class="pillbtn ghost" data-m="${m}">${m} min</button>`).join('')}</div>
      <div class="row"><button class="ib big" data-go>▶</button><button class="ib" data-reset>↺</button><button class="ib" data-lap hidden>⚑</button></div>
      <div class="laps"></div></div>` });
    const st = (p.t = { mode: 'timer', total: 300, left: 300, running: false, sw: 0, laps: [], last: 0 });
    const fmt = (s, cs) => { const m = Math.floor(s / 60), ss = Math.floor(s % 60); return `${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}${cs ? `.${String(Math.floor((s % 1) * 100)).padStart(2, '0')}` : ''}`; };
    const draw = () => {
      $('.big', p.body).textContent = st.mode === 'timer' ? fmt(Math.max(0, st.left)) : fmt(st.sw, true);
      $('[data-go]', p.body).textContent = st.running ? '❚❚' : '▶';
      $('.presets', p.body).hidden = st.mode !== 'timer'; $('[data-lap]', p.body).hidden = st.mode !== 'sw';
      $('.laps', p.body).innerHTML = st.mode === 'sw' ? st.laps.map((l, i) => `<div>Lap ${i + 1}<b>${fmt(l, true)}</b></div>`).join('') : '';
      $$('[data-tab]', p.body).forEach((b) => b.classList.toggle('ghost', b.dataset.tab !== st.mode));
    };
    const tick = () => {
      if (!st.running) return; const now = performance.now(), dt = (now - st.last) / 1000; st.last = now;
      if (st.mode === 'timer') { st.left -= dt; if (st.left <= 0) { st.running = false; st.left = 0; beep(); toast('⏱ Time is up'); } } else st.sw += dt;
      draw();
    };
    const iv = setInterval(tick, 50); p.onclose = () => clearInterval(iv);
    $$('[data-tab]', p.body).forEach((b) => (b.onclick = () => { st.mode = b.dataset.tab; st.running = false; draw(); }));
    $$('[data-m]', p.body).forEach((b) => (b.onclick = () => { st.total = st.left = +b.dataset.m * 60; st.running = false; draw(); }));
    $('[data-go]', p.body).onclick = () => { st.running = !st.running; st.last = performance.now(); if (st.mode === 'timer' && st.left <= 0) st.left = st.total; draw(); };
    $('[data-reset]', p.body).onclick = () => { st.running = false; if (st.mode === 'timer') st.left = st.total; else { st.sw = 0; st.laps = []; } draw(); };
    $('[data-lap]', p.body).onclick = () => { st.laps.unshift(st.sw); draw(); };
    p.draw = draw; draw();
  } else focusPanel(p);
  if (minutes) { Object.assign(p.t, { mode: 'timer', total: minutes * 60, left: minutes * 60, running: true, last: performance.now() }); p.draw(); toast(`⏱ ${minutes} minute timer started`); }
  return p;
}
export const startTimer = (m) => openTimer(m);

// ================================================================== Whiteboard (pinch-drag draws)
function openWhiteboard() {
  let p = findPanel('whiteboard'); if (p) { focusPanel(p); return p; }
  const w = Math.round(Math.min(1000, W() * 0.6)), h = Math.round(Math.min(640, H() * 0.6));
  p = createPanel({ app: 'whiteboard', title: 'Whiteboard', icon: EXTRAS.whiteboard.icon, w, h: h + 70, html: `
    <div class="wb-tools">${['#ffffff', '#d97757', '#8ab4f8', '#81c995', '#fdd663', '#f28b82', '#111111'].map((c, i) => `<button class="sw${i === 0 ? ' on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}
      <button class="pillbtn ghost" data-size>Thin</button><button class="pillbtn ghost" data-undo>Undo</button><button class="pillbtn ghost" data-clear>Clear</button></div>
    <canvas class="wb handle-drag" width="${w * 2}" height="${h * 2}"></canvas>` });
  const cv = $('canvas', p.body), g = cv.getContext('2d');
  let color = '#ffffff', size = 4, strokes = [], cur = null;
  const pt = (x, y) => { const r = cv.getBoundingClientRect(); return [((x - r.left) / r.width) * cv.width, ((y - r.top) / r.height) * cv.height]; };
  const redraw = () => { g.clearRect(0, 0, cv.width, cv.height); g.lineCap = g.lineJoin = 'round'; for (const s of strokes) { g.strokeStyle = s.c; g.lineWidth = s.w * 2; g.beginPath(); s.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); } };
  const start = (x, y) => { cur = { c: color, w: size, pts: [pt(x, y)] }; strokes.push(cur); };
  const move = (x, y) => { if (!cur) return; const q = pt(x, y), l = cur.pts[cur.pts.length - 1]; cur.pts.push([l[0] + (q[0] - l[0]) * 0.6, l[1] + (q[1] - l[1]) * 0.6]); redraw(); };
  cv._drag = { start, move, end: () => (cur = null) };
  cv.onpointerdown = (ev) => { start(ev.clientX, ev.clientY); const mv = (e2) => move(e2.clientX, e2.clientY), up = () => { cur = null; removeEventListener('pointermove', mv); removeEventListener('pointerup', up); }; addEventListener('pointermove', mv); addEventListener('pointerup', up); };
  $$('.sw', p.body).forEach((b) => (b.onclick = () => { color = b.dataset.c; $$('.sw', p.body).forEach((x) => x.classList.toggle('on', x === b)); }));
  $('[data-size]', p.body).onclick = (ev) => { size = size === 4 ? 10 : size === 10 ? 20 : 4; ev.target.textContent = size === 4 ? 'Thin' : size === 10 ? 'Medium' : 'Thick'; };
  $('[data-undo]', p.body).onclick = () => { strokes.pop(); redraw(); };
  $('[data-clear]', p.body).onclick = () => { strokes = []; redraw(); };
  return p;
}

// ================================================================== Photo Booth
function openPhotoBooth() {
  let p = findPanel('photobooth'); if (p) { focusPanel(p); return p; }
  p = createPanel({ app: 'photobooth', title: 'Photo Booth', icon: EXTRAS.photobooth.icon, w: 560, h: 'auto', html: `
    <div class="pb"><div class="pb-shot"><canvas width="1024" height="576"></canvas><div class="cd"></div></div>
    <div class="row"><button class="pillbtn" data-snap>📸 Take photo (3 s)</button><button class="pillbtn ghost" data-ask disabled>Ask Claude about it</button><button class="pillbtn ghost" data-save disabled>Save</button></div>
    <div class="strip"></div></div>` });
  const cv = $('canvas', p.body), g = cv.getContext('2d'); let shots = [];
  $('[data-snap]', p.body).onclick = async () => {
    const cd = $('.cd', p.body);
    for (let i = 3; i > 0; i--) { cd.textContent = i; await new Promise((r) => setTimeout(r, 1000)); }
    cd.textContent = ''; const cam = $('#cam');
    g.save(); g.translate(cv.width, 0); g.scale(-1, 1); g.drawImage(cam, 0, 0, cv.width, cv.height); g.restore();
    p.el.classList.add('flash'); setTimeout(() => p.el.classList.remove('flash'), 300);
    const url = cv.toDataURL('image/jpeg', 0.85); shots.unshift(url); shots = shots.slice(0, 8);
    $('.strip', p.body).innerHTML = shots.map((s) => `<img src="${s}">`).join('');
    $('[data-ask]', p.body).disabled = $('[data-save]', p.body).disabled = false;
  };
  $('[data-ask]', p.body).onclick = () => openLook('Describe this photo of me and what is around me.');
  $('[data-save]', p.body).onclick = () => { const a = document.createElement('a'); a.href = shots[0]; a.download = `claw-photo-${Date.now()}.jpg`; a.click(); toast('Saved to Downloads'); };
  return p;
}

// ================================================================== News (Hacker News)
async function openNews() {
  let p = findPanel('news'); if (p) { focusPanel(p); return p; }
  p = createPanel({ app: 'news', title: 'News', icon: EXTRAS.news.icon, w: 640, h: Math.round(Math.min(760, H() * 0.72)), html: '<div class="scroll news"><div class="hint">Loading top stories…</div></div>' });
  try {
    const ids = (await (await fetch('https://hacker-news.firebaseio.com/v0/topstories.json')).json()).slice(0, 30);
    const items = await Promise.all(ids.map((id) => fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`).then((r) => r.json()).catch(() => null)));
    $('.news', p.body).innerHTML = items.filter(Boolean).map((it, i) => `<a class="result web" data-href="${esc(it.url || `https://news.ycombinator.com/item?id=${it.id}`)}"><small>${i + 1} · ${esc(it.url ? new URL(it.url).hostname : 'news.ycombinator.com')} · ${it.score} points</small><b>${esc(it.title)}</b><span>${it.descendants || 0} comments · by ${esc(it.by)}</span></a>`).join('');
  } catch { $('.news', p.body).innerHTML = '<div class="hint">Couldn’t load the news.</div>'; }
  return p;
}

// ================================================================== Dictionary
function openDictionary(word) {
  let p = findPanel('dictionary');
  if (!p) {
    p = createPanel({ app: 'dictionary', title: 'Dictionary', icon: EXTRAS.dictionary.icon, w: 560, h: Math.round(Math.min(680, H() * 0.66)), html: '<form class="bar"><input placeholder="Look up a word" autocomplete="off"></form><div class="scroll dict"><div class="hint">Type or say “Claw, define serendipity”.</div></div>' });
    $('form', p.body).onsubmit = (ev) => { ev.preventDefault(); const v = $('input', p.body).value.trim(); if (v) lookUp(p, v); };
  } else focusPanel(p);
  if (word) { $('input', p.body).value = word; lookUp(p, word); }
  return p;
}
async function lookUp(p, word) {
  const box = $('.dict', p.body); box.innerHTML = '<div class="hint">Looking up…</div>';
  const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`).then((x) => x.json()).catch(() => null);
  if (!Array.isArray(r)) { box.innerHTML = `<div class="hint">No entry for “${esc(word)}”.</div>`; return; }
  const e0 = r[0], audio = e0.phonetics?.find((x) => x.audio)?.audio;
  box.innerHTML = `<div class="dword"><b>${esc(e0.word)}</b> <span>${esc(e0.phonetic || '')}</span>${audio ? `<button class="ib sm" data-say>🔊</button>` : ''}</div>` +
    e0.meanings.map((m) => `<div class="dpos">${esc(m.partOfSpeech)}</div><ol>${m.definitions.slice(0, 4).map((d) => `<li>${esc(d.definition)}${d.example ? `<em>“${esc(d.example)}”</em>` : ''}</li>`).join('')}</ol>`).join('');
  const say = $('[data-say]', box); if (say) say.onclick = () => new Audio(audio).play();
}
export const define = (w) => openDictionary(w);

// ================================================================== Translate (Claude)
const LANGS = ['Hindi', 'Marathi', 'Spanish', 'French', 'German', 'Japanese', 'English'];
function openTranslate() {
  let p = findPanel('translate'); if (p) { focusPanel(p); return p; }
  p = createPanel({ app: 'translate', title: 'Translate', icon: EXTRAS.translate.icon, w: 560, h: 'auto', html: `
    <div class="tr"><textarea placeholder="Text to translate"></textarea><div class="langs">${LANGS.map((l, i) => `<button class="pillbtn${i ? ' ghost' : ''}" data-l="${l}">${l}</button>`).join('')}</div>
    <button class="pillbtn" data-go>Translate with Claude</button></div>` });
  let lang = LANGS[0];
  $$('[data-l]', p.body).forEach((b) => (b.onclick = () => { lang = b.dataset.l; $$('[data-l]', p.body).forEach((x) => x.classList.toggle('ghost', x !== b)); }));
  $('[data-go]', p.body).onclick = () => { const t = $('textarea', p.body).value.trim(); if (t) newClaude(`Translate into ${lang}. Reply with only the translation, then one line of how to pronounce it:\n\n${t}`); };
  return p;
}

// ================================================================== World clock
function openClock() {
  let p = findPanel('worldclock'); if (p) { focusPanel(p); return p; }
  const cities = [['Here', Intl.DateTimeFormat().resolvedOptions().timeZone], ['London', 'Europe/London'], ['New York', 'America/New_York'], ['San Francisco', 'America/Los_Angeles'], ['Tokyo', 'Asia/Tokyo'], ['Dubai', 'Asia/Dubai'], ['Sydney', 'Australia/Sydney']];
  p = createPanel({ app: 'worldclock', title: 'World Clock', icon: EXTRAS.worldclock.icon, w: 460, h: 'auto', html: '<div class="clocks"></div>' });
  const draw = () => { const now = new Date(); $('.clocks', p.body).innerHTML = cities.map(([n, tz], i) => `<div class="cl${i ? '' : ' here'}"><span>${n}<small>${now.toLocaleDateString([], { timeZone: tz, weekday: 'short' })}</small></span><b>${now.toLocaleTimeString([], { timeZone: tz, hour: 'numeric', minute: '2-digit' })}</b></div>`).join(''); };
  draw(); const iv = setInterval(draw, 10000); p.onclose = () => clearInterval(iv);
  return p;
}
export { openApp };
