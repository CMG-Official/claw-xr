// Floating virtual keyboard. Pinch a key to type into the last text field you picked.
// It is a normal panel: grab its bar to move it, use two hands to resize it.
import { $, $$, createPanel, findPanel, focusPanel, layout, W, H, esc } from './ui.js';

const LAYOUTS = {
  abc: [['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '⌫'], ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', '↵'], ['⇧', 'z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '?'], ['123', '🎤', ' ', '@', '⌄']],
  num: [['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '⌫'], ['-', '/', ':', ';', '(', ')', '₹', '&', '"', '↵'], ['#', '=', '+', '*', '%', '!', "'", '_', ',', '.', '?'], ['abc', '🎤', ' ', '.com', '⌄']],
};
const FN = new Set(['⌫', '↵', '⇧', '123', 'abc', '🎤', '⌄', '.com']);
let field = null, kb = null, shift = false, mode = 'abc', hooks = {};

export function initKeyboard(h) {
  hooks = h;
  // Remember the last text field the user picked inside a panel.
  document.addEventListener('focusin', (e) => {
    if (e.target.matches('input:not([type=range]), textarea') && !e.target.closest('[data-app=keyboard]')) { field = e.target; preview(); }
  });
}
export function keyboardFor(el) { field = el; showKeyboard(); dock(); }
// Sit right under the window that owns the text box, tilted back like a keyboard on a desk; follow that window.
function dock() {
  const f = live(); if (!f || !kb || kb.closed) return;
  const owner = (f.remote ? f.frame : f).closest('.panel')?._panel;
  if (!owner || owner === kb) return;
  if (kb.dockTo && kb.dockTo !== owner) kb.dockTo.onLayout = null;
  kb.dockTo = owner;
  kb.s = 1.05; kb.tiltX = 12;
  const place = () => {
    if (kb.closed || owner.closed) return;
    const kh = kb.el.offsetHeight * kb.s * 0.93; // tilted back, it looks a little shorter
    let r = owner.el.getBoundingClientRect();
    // Not enough room below? Lift the window, and if it's still too tall, shrink it a little
    // (restored when the keyboard closes) so the keyboard fits underneath — like Quest does.
    if (r.bottom + kh + 96 > H()) {
      const room = H() - 96 - kh - 60, natural = r.height / owner.s;
      if (natural * owner.s > room) { owner.kbScale ??= owner.s; owner.s = Math.max(0.55, room / natural); layout(owner, true); r = owner.el.getBoundingClientRect(); }
      owner.y += 60 - r.top; layout(owner, true); r = owner.el.getBoundingClientRect();
    }
    kb.x = r.left + r.width / 2 - kb.w / 2;
    kb.y = Math.min(r.bottom - 4, H() - kh - 96);
    layout(kb, true);
  };
  owner.onLayout = place; place();
}
export function typeText(text) { insert(text); }
export function refreshPreview() { preview(); }

export function showKeyboard() {
  if (kb && !kb.closed) { kb.el.classList.remove('minimized'); focusPanel(kb); preview(); return kb; }
  kb = createPanel({ app: 'keyboard', title: 'Keyboard', icon: '⌨', w: 940, h: 'auto', x: W() / 2 - 470, y: H() - 330, cls: 'kbd',
    html: '<div class="kb-preview"><span class="kb-field"></span><span class="kb-text"></span><i class="caret"></i></div><div class="kb-sugg"><button tabindex="-1"></button><button tabindex="-1"></button><button tabindex="-1"></button></div><div class="kb-rows"></div>' });
  $$('.kb-sugg button', kb.body).forEach((b) => { b.addEventListener('mousedown', (e) => e.preventDefault()); b.onclick = () => b.textContent && applySuggestion(b.textContent); });
  loadWords();
  render(); preview(); autoShift();
  kb.y = Math.max(60, H() - kb.el.offsetHeight - 150); layout(kb); // sit above the system bar
  return kb;
}
export function hideKeyboard() {
  const o = kb?.dockTo;
  if (o && !o.closed) { o.onLayout = null; if (o.kbScale != null) { o.s = o.kbScale; o.kbScale = null; layout(o, true); } }
  kb?.close();
}
export function toggleKeyboard() { kb && !kb.closed ? hideKeyboard() : showKeyboard(); }

function render() {
  const rows = $('.kb-rows', kb.body); rows.innerHTML = '';
  for (const row of LAYOUTS[mode]) {
    const r = document.createElement('div'); r.className = 'kb-row';
    for (const k of row) {
      const b = document.createElement('button');
      b.className = `key${k === ' ' ? ' space' : ''}${FN.has(k) ? ' fn' : ''}${k === '↵' ? ' enter' : ''}`;
      b.dataset.k = k;
      b.textContent = k === ' ' ? 'space' : shift && k.length === 1 ? k.toUpperCase() : k;
      if (k === '⇧' && shift) b.classList.add('on');
      b.tabIndex = -1;
      b.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the text field
      b.addEventListener('click', (e) => { if (e.detail !== 0 || !b._handled) press(k); b._handled = false; });
      // Hand input: act on pinch-down, repeat backspace while held.
      b._press = () => { b.classList.add('pressed'); b._handled = true; press(k); if (k === '⌫') b._rep = setTimeout(function rep() { press('⌫'); b._rep = setTimeout(rep, 70); }, 450); };
      b._release = () => { b.classList.remove('pressed'); clearTimeout(b._rep); b._handled = false; };
      r.append(b);
    }
    rows.append(r);
  }
}

function press(k) {
  if (k === '⇧') { shift = !shift; return render(); }
  if (k === '123' || k === 'abc') { mode = k === '123' ? 'num' : 'abc'; return render(); }
  if (k === '⌄') return hideKeyboard();
  if (k === '🎤') { if (field) hooks.onDictate?.(field); return; }
  if (k === '⌫') return backspace();
  if (k === '↵') { learnCurrent(); return enter(); }
  if (k === ' ' || /^[,.?!;:]$/.test(k)) { if (k === ' ') autocorrect(); learnCurrent(); }
  insert(shift && k.length === 1 ? k.toUpperCase() : k);
  if (shift) { shift = false; render(); }
  autoShift();
}

// A field can also be a text box inside a live web page (see apps.js remoteField): it has insert/backspace/enter.
function live() {
  if (field && !(field.remote ? field.frame.isConnected : field.isConnected)) field = null;
  // No box picked? Use the text box of the window you're looking at (or any open one).
  if (!field) {
    const f = document.querySelector('.panel.focused:not([data-app=keyboard]) textarea, .panel.focused:not([data-app=keyboard]) input:not([type=file]):not([type=range])')
      || document.querySelector('.panel:not([data-app=keyboard]):not(.minimized) textarea, .panel:not([data-app=keyboard]):not(.minimized) input:not([type=file]):not([type=range])');
    if (f) field = f;
  }
  return field;
}
function insert(text) {
  const f = live(); if (!f) { hooks.onToast?.('Pick a text field first'); return; }
  if (f.remote) { f.insert(text); return preview(); }
  const s = f.selectionStart ?? f.value.length, e = f.selectionEnd ?? f.value.length;
  f.setRangeText(text, s, e, 'end');
  f.dispatchEvent(new Event('input', { bubbles: true }));
  preview();
}
function backspace() {
  const f = live(); if (!f) return;
  if (undoAutocorrect()) return;
  if (f.remote) { f.backspace(); return preview(); }
  let s = f.selectionStart ?? f.value.length; const e = f.selectionEnd ?? s;
  if (s === e && s > 0) s -= 1;
  f.setRangeText('', s, e, 'end'); f.dispatchEvent(new Event('input', { bubbles: true })); preview();
}
function enter() {
  const f = live(); if (!f) return;
  if (f.remote) { f.enter(); return preview(); }
  if (f.tagName === 'TEXTAREA' && !('enterSend' in f.dataset)) return insert('\n');
  if (f.form) f.form.requestSubmit(); else f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  preview();
}
function preview() {
  if (!kb || kb.closed) return;
  const f = live();
  const owner = f && (f.remote ? f.frame : f).closest('.panel')?._panel;
  $('.kb-field', kb.body).textContent = f ? `${(owner?.title || 'Text').slice(0, 28)} ›` : 'Pinch a text field to type into it';
  $('.kb-text', kb.body).textContent = f ? f.value.slice(-80) : '';
  suggest();
}

// ---------------------------------------------------------------- type intelligence
// Suggestions (completions, corrections, next word), gentle autocorrect on space, sentence auto-capitals.
// Uses a 10,000-word English frequency list plus the words and word pairs you type (kept on this Mac).
let RANK = new Map(), WORDS = [], learned = {}, pairs = {}, lastAuto = null, wordsLoading = null;
try { learned = JSON.parse(localStorage.getItem('claw.learned')) || {}; pairs = JSON.parse(localStorage.getItem('claw.pairs')) || {}; } catch {}
function loadWords() {
  if (WORDS.length || wordsLoading) return;
  const use = (txt) => { WORDS = txt.split(/\s+/).filter((w) => /^[a-z']+$/.test(w)); WORDS.forEach((w, i) => RANK.set(w, i)); suggest(); };
  const cached = localStorage.getItem('claw.words');
  if (cached) return use(cached);
  wordsLoading = fetch('https://raw.githubusercontent.com/first20hours/google-10000-english/master/google-10000-english-usa-no-swears.txt')
    .then((r) => r.text()).then((t) => { try { localStorage.setItem('claw.words', t); } catch {} use(t); }).catch(() => {});
}
const plainField = () => { const f = live(); return f && !f.remote && (f.type === 'url' || f.type === 'email' || f.closest?.('[data-app=browser] .bar')); };
function ctx() {
  const f = live(); if (!f) return null;
  const v = f.value || '', pos = f.remote ? v.length : (f.selectionStart ?? v.length), before = v.slice(0, pos);
  const cur = (before.match(/[A-Za-z']+$/) || [''])[0];
  const prev = (before.slice(0, before.length - cur.length).match(/([A-Za-z']+)[^A-Za-z']*$/) || [])[1];
  return { f, before, cur, prev: prev?.toLowerCase(), pos };
}
const known = (w) => RANK.has(w) || learned[w];
const score = (w) => (learned[w] || 0) * 400 + (RANK.has(w) ? 10000 - RANK.get(w) : 0);
function edits1(w) {
  const a = 'abcdefghijklmnopqrstuvwxyz', out = [];
  for (let i = 0; i <= w.length; i++) {
    const L = w.slice(0, i), R = w.slice(i);
    if (R) out.push(L + R.slice(1));
    if (R.length > 1) out.push(L + R[1] + R[0] + R.slice(2));
    for (const c of a) { if (R) out.push(L + c + R.slice(1)); out.push(L + c + R); }
  }
  return out;
}
function correction(w) {
  const lw = w.toLowerCase();
  if (lw.length < 3 || known(lw)) return null;
  let best = null;
  for (const c of edits1(lw)) if (known(c) && (!best || score(c) > score(best))) best = c;
  return best;
}
const matchCase = (src, w) => (src && src[0] === src[0].toUpperCase() && src[0] !== src[0].toLowerCase() ? w[0].toUpperCase() + w.slice(1) : w);
function suggest() {
  if (!kb || kb.closed) return;
  const btns = $$('.kb-sugg button', kb.body);
  const c = ctx(); let list = [];
  if (c && !plainField()) {
    const lc = c.cur.toLowerCase();
    if (lc) {
      const comp = [...new Set([...Object.keys(learned).filter((w) => w.startsWith(lc)), ...WORDS.filter((w) => w.startsWith(lc)).slice(0, 60)])]
        .filter((w) => w !== lc).sort((x, y) => score(y) - score(x));
      // Still typing a real word? Show completions. Only offer a fix when nothing starts like this.
      const fix = comp.length ? null : correction(lc);
      list = [...(fix ? [fix] : []), ...(known(lc) ? [lc] : []), ...comp].filter((w, i, a) => a.indexOf(w) === i).slice(0, 3).map((w) => matchCase(c.cur, w));
    } else {
      const next = Object.entries(pairs[c.prev] || {}).sort((x, y) => y[1] - x[1]).map(([w]) => w);
      const start = !c.before.trim() || /[.!?]\s*$/.test(c.before);
      list = [...next, ...(start ? ['I', 'The', 'What', 'Can'] : ['the', 'and', 'to', 'a'])].filter((w, i, a) => a.indexOf(w) === i).slice(0, 3);
      if (start) list = list.map((w) => w[0].toUpperCase() + w.slice(1));
    }
  }
  btns.forEach((b, i) => { b.textContent = list[i] || ''; b.classList.toggle('best', i === 0 && !!list[0]); });
}
function replaceCurrent(word, trailing = ' ') {
  const c = ctx(); if (!c) return;
  if (c.f.remote) { for (let i = 0; i < c.cur.length; i++) c.f.backspace(); c.f.insert(word + trailing); return preview(); }
  c.f.setRangeText(word + trailing, c.pos - c.cur.length, c.pos, 'end');
  c.f.dispatchEvent(new Event('input', { bubbles: true })); preview();
}
function applySuggestion(w) { const c = ctx(); if (!c) return; const prevW = c.prev; replaceCurrent(w); learn(w.toLowerCase(), prevW); lastAuto = null; autoShift(); }
function autocorrect() {
  if (plainField()) return;
  const c = ctx(); if (!c || !c.cur) return;
  const fix = correction(c.cur); if (!fix) return;
  const to = matchCase(c.cur, fix);
  replaceCurrent(to, '');
  lastAuto = { from: c.cur, to };
}
function undoAutocorrect() {
  if (!lastAuto) return false;
  const c = ctx(); const a = lastAuto; lastAuto = null;
  if (!c || !c.before.endsWith(`${a.to} `)) return false;
  const f = c.f;
  if (f.remote) { for (let i = 0; i < a.to.length + 1; i++) f.backspace(); f.insert(a.from); }
  else { f.setRangeText(a.from, c.pos - a.to.length - 1, c.pos, 'end'); f.dispatchEvent(new Event('input', { bubbles: true })); }
  learn(a.from.toLowerCase()); preview(); return true;
}
function learn(w, prev) {
  if (!w || w.length < 2) return;
  learned[w] = (learned[w] || 0) + 1;
  if (prev) { pairs[prev] ||= {}; pairs[prev][w] = (pairs[prev][w] || 0) + 1; }
  try { localStorage.setItem('claw.learned', JSON.stringify(learned)); localStorage.setItem('claw.pairs', JSON.stringify(pairs)); } catch {}
}
function learnCurrent() { if (plainField()) return; const c = ctx(); if (c?.cur) learn(c.cur.toLowerCase(), c.prev); }
function autoShift() {
  if (!kb || kb.closed || mode !== 'abc' || plainField()) return;
  const c = ctx(); if (!c) return;
  const want = !c.before.trim() || /[.!?]\s+$/.test(c.before);
  if (want !== shift) { shift = want; render(); }
}
document.addEventListener('input', (e) => { if (e.target === field) preview(); });
