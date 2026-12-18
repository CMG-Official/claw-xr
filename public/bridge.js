// Injected into every page the Claw browser shows (via the proxy on port 4748).
// Lets your hands drive the page: Claw posts tap / hover / scroll / typing messages; this script acts on them.
// Also keeps links and GET forms inside the proxy so pages keep showing in the panel.
(() => {
  const REAL = window.__CLAW_REAL__ || document.baseURI;
  const viaProxy = (u) => {
    try { const a = new URL(u, document.baseURI); if (!/^https?:$/.test(a.protocol)) return null; return `${location.origin}/proxy?u=${encodeURIComponent(a.href)}`; } catch { return null; }
  };
  const tell = (m) => parent.postMessage({ claw: 1, ...m }, '*');
  const go = (u) => { const p = viaProxy(u); if (p) location.href = p; };

  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented) return;
    const href = a.getAttribute('href') || '';
    if (href.startsWith('#') || /^(javascript|mailto|tel):/i.test(href)) return;
    e.preventDefault(); go(a.href);
  }, true);
  document.addEventListener('submit', (e) => {
    const f = e.target; if ((f.method || 'get').toLowerCase() !== 'get') return;
    e.preventDefault();
    const u = new URL(f.getAttribute('action') || REAL, document.baseURI);
    u.search = new URLSearchParams(new FormData(f)).toString();
    go(u.href);
  }, true);
  window.open = (u) => { if (u) go(u); return null; };

  let hov = null;
  const mark = (el) => {
    if (hov === el) return;
    if (hov) { hov.style.outline = hov.__o || ''; }
    hov = el;
    if (el) { el.__o = el.style.outline; el.style.outline = '3px solid #2d7ff9'; el.style.outlineOffset = '2px'; }
  };
  const clickable = (el) => el && el.closest && el.closest('a, button, input, textarea, select, label, summary, [role=button], [onclick], [contenteditable=""], [contenteditable=true]');
  const scrollerAt = (el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 4) return n;
    }
    return document.scrollingElement || document.documentElement;
  };
  const fire = (el, type, x, y) => {
    const Ev = type.startsWith('pointer') ? PointerEvent : MouseEvent;
    el.dispatchEvent(new Ev(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type.endsWith('down') ? 1 : 0 }));
  };
  const field = () => { const a = document.activeElement; return a && (a.matches('input:not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]), textarea') || a.isContentEditable) ? a : null; };
  const report = () => { const f = field(); tell({ type: 'fieldvalue', value: f ? (f.value ?? f.textContent ?? '') : '' }); };

  addEventListener('message', (e) => {
    const d = e.data; if (!d || d.claw !== 1) return;
    if (d.type === 'hover') mark(clickable(document.elementFromPoint(d.x, d.y)));
    else if (d.type === 'tap') {
      const el = document.elementFromPoint(d.x, d.y); if (!el) return;
      for (const t of ['pointerdown', 'mousedown']) fire(el, t, d.x, d.y);
      const f = el.closest('input, textarea, [contenteditable]');
      if (f) f.focus();
      for (const t of ['pointerup', 'mouseup']) fire(el, t, d.x, d.y);
      el.click();
      if (f && field()) tell({ type: 'field', value: f.value ?? f.textContent ?? '' });
    } else if (d.type === 'scroll') {
      const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      scrollerAt(el).scrollBy({ left: d.dx, top: d.dy });
    } else if (d.type === 'type') {
      const f = field(); if (!f) return;
      if (f.isContentEditable) document.execCommand('insertText', false, d.text);
      else { const s = f.selectionStart ?? f.value.length, en = f.selectionEnd ?? s; f.setRangeText(d.text, s, en, 'end'); f.dispatchEvent(new InputEvent('input', { bubbles: true, data: d.text, inputType: 'insertText' })); }
      report();
    } else if (d.type === 'key') {
      const f = field(); if (!f) return;
      if (d.key === 'Backspace') {
        if (f.isContentEditable) document.execCommand('delete');
        else { let s = f.selectionStart ?? f.value.length; const en = f.selectionEnd ?? s; if (s === en && s > 0) s--; f.setRangeText('', s, en, 'end'); f.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' })); }
      } else if (d.key === 'Enter') {
        for (const t of ['keydown', 'keypress', 'keyup']) f.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        if (f.form && f.tagName !== 'TEXTAREA') f.form.requestSubmit ? f.form.requestSubmit() : f.form.submit();
      }
      report();
    } else if (d.type === 'back') history.back();
  });
  const hello = () => tell({ type: 'nav', url: REAL, title: document.title || REAL });
  // Once per page load (the Browser's ‹ button counts loads to know when to step back inside the page).
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', hello, { once: true }); else hello();
})();
