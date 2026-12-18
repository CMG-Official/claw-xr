// The Claude app: a full chat client on top of your Claude Code.
// Chats are saved (and resumable — each keeps its Claude Code session), searchable, with a model picker,
// photo/file attachments, rich formatting (code blocks with Copy, tables), and per-message actions.
import { $, $$, W, H, esc, toast, setPill, streamClaude, createPanel, focusPanel, findPanel, panels } from './ui.js';

const KEY = 'claw.chats';
const MODELS = [['', 'Default'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']];
const STARTERS = ['Explain photosynthesis like I have an exam tomorrow', 'What’s new in tech today?', 'Plan a 30-minute workout I can do at home', 'Write a short poem about monsoon rain'];
const loadChats = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const saveChats = (c) => { try { localStorage.setItem(KEY, JSON.stringify(c.slice(0, 80))); } catch { /* storage full: drop oldest */ localStorage.setItem(KEY, JSON.stringify(c.slice(0, 30))); } };
const uid = () => Math.random().toString(36).slice(2, 10);
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`; };

// ---------------------------------------------------------------- markdown (code blocks, tables, lists, headings)
export function richMd(src) {
  const inline = (s) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a data-href="$2">$1</a>');
  const out = []; const lines = src.split('\n'); let i = 0, list = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^```\s*([\w+-]*)/);
    if (fence) {
      closeList(); const code = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
      i++;
      out.push(`<div class="codeblock"><div class="cb-head"><span>${esc(fence[1] || 'code')}</span><button class="cb-copy" data-tap>Copy</button></div><pre><code>${esc(code.join('\n'))}</code></pre></div>`);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || '')) {
      closeList(); const row = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = row(line); i += 2; const body = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) body.push(row(lines[i++]));
      out.push(`<div class="tbl"><table><thead><tr>${head.map((h) => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const ul = line.match(/^\s*[-*•]\s+(.*)/), ol = line.match(/^\s*\d+[.)]\s+(.*)/);
    if (ul || ol) { const t = ul ? 'ul' : 'ol'; if (list !== t) { closeList(); out.push(`<${t}>`); list = t; } out.push(`<li>${inline((ul || ol)[1])}</li>`); i++; continue; }
    closeList();
    const h = line.match(/^(#{1,4})\s+(.*)/);
    if (h) out.push(`<h${Math.min(4, h[1].length + 1)}>${inline(h[2])}</h${Math.min(4, h[1].length + 1)}>`);
    else if (/^>\s?/.test(line)) out.push(`<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`);
    else if (/^---+$/.test(line.trim())) out.push('<hr>');
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    i++;
  }
  closeList();
  return out.join('');
}
const plainText = (s) => s.replace(/```[\s\S]*?```/g, ' (code) ').replace(/\*\*|`|#+\s|\[([^\]]+)\]\([^)]+\)/g, (m, t) => t || '').replace(/^\s*[-*•]\s+/gm, '');

// ---------------------------------------------------------------- the app
let hooks = {};
export function initClaude(h) { hooks = h; }

export function newClaude(prompt, { chatId } = {}) {
  const w = Math.round(Math.min(1120, W() * 0.64)), h = Math.round(Math.min(780, H() * 0.76));
  const p = createPanel({ app: 'claude', title: 'Claude', icon: '<svg viewBox="0 0 24 24"><g stroke="#d97757" stroke-width="2.6" stroke-linecap="round"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4"/></g></svg>', w, h, html: `
    <div class="cl-app">
      <aside class="cl-side">
        <button class="pillbtn cl-new">＋ New chat</button>
        <input class="cl-search" placeholder="Search chats" autocomplete="off">
        <div class="cl-list scroll"></div>
      </aside>
      <main class="cl-main">
        <div class="cl-top"><button class="ib sm cl-toggle" title="Chats">☰</button><span class="cl-title">New chat</span>
          <button class="pillbtn ghost cl-model" title="Model">Default</button></div>
        <div class="scroll chat cl-chat"></div>
        <div class="cl-atts"></div>
        <form class="cl-composer">
          <textarea rows="1" placeholder="Reply to Claude…" data-enter-send></textarea>
          <div class="cl-tools">
            <button type="button" class="ib sm" data-a="photo" title="Attach a photo from the camera">📷</button>
            <button type="button" class="ib sm" data-a="file" title="Attach a file">📎</button>
            <button type="button" class="ib sm" data-a="mic" title="Dictate">🎙</button>
            <span class="cl-hint">Web search is on</span>
            <button type="submit" class="ib big cl-send" title="Send">↑</button>
          </div>
          <input type="file" hidden multiple accept="image/*,.pdf,.txt,.md,.csv,.json,.js,.ts,.py,.html,.css">
        </form>
      </main>
    </div>` });
  const $p = (s) => $(s, p.body);
  const chatEl = $p('.cl-chat'), ta = $p('textarea'), send = $p('.cl-send');
  let chats = loadChats(), chat = null, ctrl = null, pending = [];

  const persist = () => { chat.updated = Date.now(); chats = [chat, ...loadChats().filter((c) => c.id !== chat.id)]; saveChats(chats); renderList(); };
  const renderList = () => {
    const q = $p('.cl-search').value.trim().toLowerCase();
    const list = loadChats().filter((c) => !q || c.title.toLowerCase().includes(q) || c.msgs.some((m) => m.text.toLowerCase().includes(q)));
    $p('.cl-list').innerHTML = list.length ? list.map((c) => `<button class="cl-item${chat && c.id === chat.id ? ' on' : ''}" data-id="${c.id}"><b>${esc(c.title)}</b><small>${ago(c.updated)}</small><span class="cl-del" data-del="${c.id}" title="Delete">×</span></button>`).join('') : '<div class="hint">No chats yet</div>';
  };
  const setModel = (m) => { chat.model = m; $p('.cl-model').textContent = MODELS.find(([k]) => k === m)?.[1] || 'Default'; };
  const open = (c) => {
    chat = c; p.setTitle(c.title === 'New chat' ? 'Claude' : `Claude · ${c.title}`); $p('.cl-title').textContent = c.title; setModel(c.model || '');
    chatEl.innerHTML = '';
    if (!c.msgs.length) {
      chatEl.innerHTML = `<div class="cl-empty"><div class="orb"></div><h2>What can I help with?</h2><div class="cl-starters">${STARTERS.map((s) => `<button class="pillbtn ghost" data-starter="${esc(s)}">${esc(s)}</button>`).join('')}</div><div class="hint">Say “Claw, …”, make a fist to talk, or type below.</div></div>`;
    } else for (const m of c.msgs) chatEl.append(renderMsg(m));
    chatEl.scrollTop = chatEl.scrollHeight; renderList();
  };
  const fresh = () => open({ id: uid(), title: 'New chat', model: chat?.model || '', sessionId: null, msgs: [], updated: Date.now() });

  function renderMsg(m) {
    const el = document.createElement('div');
    if (m.role === 'user') {
      el.className = 'msg user';
      el.innerHTML = `${(m.atts || []).map((a) => (a.thumb ? `<img class="att" src="${a.thumb}">` : `<span class="att-f">📄 ${esc(a.name)}</span>`)).join('')}<div>${esc(m.text)}</div><div class="m-act"><button data-act="edit">Edit</button><button data-act="copy">Copy</button></div>`;
    } else {
      el.className = 'msg ai';
      el.innerHTML = `<div class="steps">${(m.steps || []).map((s) => `<div class="step done"><span>${esc(s.label)}</span><span class="d">${esc(s.detail || '')}</span></div>`).join('')}</div><div class="text">${richMd(m.text || '')}</div>${m.error ? `<div class="err">${esc(m.error)}</div>` : ''}
        <div class="m-act"><button data-act="copy">Copy</button><button data-act="retry">Retry</button><button data-act="speak">Read aloud</button>${m.cost != null ? `<span class="meta">$${m.cost.toFixed(3)}${m.model ? ` · ${m.model}` : ''}</span>` : ''}</div>`;
    }
    el._m = m; return el;
  }

  async function ask(text, atts = []) {
    if (ctrl) { toast('Claude is still answering'); return; }
    if (!chat) fresh();
    if (!chat.msgs.length) { $p('.cl-empty')?.remove(); chat.title = text.slice(0, 48) || 'Photo'; $p('.cl-title').textContent = chat.title; p.setTitle(`Claude · ${chat.title}`); }
    const um = { role: 'user', text, atts: atts.map((a) => ({ name: a.name, thumb: a.thumb })) };
    chat.msgs.push(um); chatEl.append(renderMsg(um));
    const am = { role: 'assistant', text: '', steps: [], model: chat.model || '' }; chat.msgs.push(am);
    const el = renderMsg(am); el.querySelector('.m-act').hidden = true; chatEl.append(el);
    const textEl = $('.text', el), stepsEl = $('.steps', el);
    textEl.innerHTML = '<div class="thinking">Thinking</div>';
    chatEl.scrollTop = chatEl.scrollHeight;
    ctrl = new AbortController(); send.textContent = '■'; send.title = 'Stop'; setPill('#st-ai', 'busy'); persist();
    let started = false;
    try {
      await streamClaude('claude', { prompt: text, sessionId: chat.sessionId, model: chat.model || undefined, attachments: atts.map((a) => ({ name: a.name, data: a.data })) }, (ev) => {
        if (ev.type === 'session') chat.sessionId = ev.sessionId;
        else if (ev.type === 'turn') { if (am.text) am.text += '\n\n'; }
        else if (ev.type === 'text') { am.text += ev.text; started = true; textEl.innerHTML = richMd(am.text); }
        else if (ev.type === 'tool') {
          am.steps.push({ label: ev.label, detail: ev.detail });
          stepsEl.insertAdjacentHTML('beforeend', `<div class="step"><span>${esc(ev.label)}</span><span class="d">${esc(ev.detail)}</span></div>`);
          if (!started) textEl.innerHTML = '<div class="thinking">Working</div>';
        } else if (ev.type === 'result') {
          chat.sessionId = ev.sessionId || chat.sessionId; am.cost = ev.cost;
          if (ev.result && !am.text) am.text = ev.result;
        } else if (ev.type === 'error') am.error = ev.message;
        if (chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < 200) chatEl.scrollTop = chatEl.scrollHeight;
      }, ctrl.signal);
      setPill('#st-ai', 'on');
    } catch (e) { am.error = e.name === 'AbortError' ? 'Stopped' : 'Lost connection to the Claw server.'; setPill('#st-ai', e.name === 'AbortError' ? 'on' : 'bad'); }
    ctrl = null; send.textContent = '↑'; send.title = 'Send';
    el.replaceWith(renderMsg(am)); persist();
    if (am.text && !am.error) hooks.speak?.(am.text);
  }

  // ---- composer
  const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(160, ta.scrollHeight)}px`; };
  ta.addEventListener('input', grow);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $p('form').requestSubmit(); } });
  $p('form').onsubmit = (e) => {
    e.preventDefault();
    if (ctrl) { ctrl.abort(); return; }
    const v = ta.value.trim(); if (!v && !pending.length) return;
    const atts = pending; pending = []; renderAtts(); ta.value = ''; grow();
    ask(v, atts);
  };
  const renderAtts = () => { $p('.cl-atts').innerHTML = pending.map((a, i) => `<span class="chip-att">${a.thumb ? `<img src="${a.thumb}">` : '📄'} ${esc(a.name.slice(0, 22))}<button type="button" data-rm="${i}">×</button></span>`).join(''); };
  $p('.cl-atts').onclick = (e) => { const i = e.target.closest('[data-rm]')?.dataset.rm; if (i != null) { pending.splice(+i, 1); renderAtts(); } };
  $p('[data-a=photo]').onclick = () => {
    const cam = $('#cam'), c = document.createElement('canvas'), wv = Math.min(1280, cam.videoWidth || 1280);
    c.width = wv; c.height = Math.round(wv * ((cam.videoHeight || 720) / (cam.videoWidth || 1280)));
    const g = c.getContext('2d'); g.translate(c.width, 0); g.scale(-1, 1); g.drawImage(cam, 0, 0, c.width, c.height);
    const data = c.toDataURL('image/jpeg', 0.85);
    pending.push({ name: `camera-${new Date().toLocaleTimeString().replace(/\W/g, '')}.jpg`, data, thumb: data }); renderAtts(); toast('📷 Photo attached');
  };
  const fileIn = $p('input[type=file]');
  $p('[data-a=file]').onclick = () => fileIn.click();
  fileIn.onchange = () => {
    for (const f of fileIn.files) {
      if (f.size > 10e6) { toast(`${f.name} is over 10 MB`); continue; }
      const r = new FileReader(); r.onload = () => { pending.push({ name: f.name, data: r.result, thumb: f.type.startsWith('image/') ? r.result : null }); renderAtts(); }; r.readAsDataURL(f);
    }
    fileIn.value = '';
  };
  $p('[data-a=mic]').onclick = () => { ta.focus(); dispatchEvent(new CustomEvent('claw-dictate', { detail: { field: ta, button: $p('[data-a=mic]') } })); };

  // ---- top bar + sidebar
  $p('.cl-model').onclick = () => { const i = MODELS.findIndex(([k]) => k === (chat.model || '')); setModel(MODELS[(i + 1) % MODELS.length][0]); if (chat.msgs.length) persist(); toast(`Model: ${$p('.cl-model').textContent}`); };
  $p('.cl-toggle').onclick = () => p.el.classList.toggle('cl-collapsed');
  $p('.cl-new').onclick = () => { if (ctrl) ctrl.abort(); fresh(); ta.focus(); };
  $p('.cl-search').addEventListener('input', renderList);
  $p('.cl-list').onclick = (e) => {
    const del = e.target.closest('[data-del]')?.dataset.del;
    if (del) { saveChats(loadChats().filter((c) => c.id !== del)); if (chat?.id === del) fresh(); else renderList(); return; }
    const id = e.target.closest('[data-id]')?.dataset.id; if (!id || ctrl) return;
    const c = loadChats().find((x) => x.id === id); if (c) open(c);
  };
  chatEl.addEventListener('click', (e) => {
    const st = e.target.closest('[data-starter]'); if (st) return ask(st.dataset.starter);
    const cp = e.target.closest('.cb-copy'); if (cp) { navigator.clipboard?.writeText(cp.closest('.codeblock').querySelector('code').textContent); cp.textContent = 'Copied'; setTimeout(() => (cp.textContent = 'Copy'), 1200); return; }
    const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
    const msgEl = e.target.closest('.msg'), m = msgEl._m;
    if (act === 'copy') { navigator.clipboard?.writeText(m.text); toast('Copied'); }
    else if (act === 'speak') hooks.speak?.(plainText(m.text), true);
    else if (act === 'edit') { ta.value = m.text; grow(); ta.focus(); hooks.keyboardFor?.(ta); }
    else if (act === 'retry') { const i = chat.msgs.indexOf(m), prevUser = chat.msgs.slice(0, i).reverse().find((x) => x.role === 'user'); if (prevUser) ask(`Please answer this again, differently and better: ${prevUser.text}`); }
  });

  p.ask = (text) => ask(text);
  p.busy = () => !!ctrl;
  p.cancel = () => ctrl?.abort();
  p.setListening = (on) => $p('.orb')?.classList.toggle('live', on);
  p.onclose = () => ctrl?.abort();

  const existing = chatId && loadChats().find((c) => c.id === chatId);
  if (existing) open(existing); else fresh();
  if (prompt) ask(prompt);
  return p;
}

export function claudeTarget(forceNew) {
  const f = [...panels].find((q) => q.el.classList.contains('focused'));
  if (f?.app === 'chooser') { const r = f.rect; f.close(); const q = newClaude(); hooks.fitTo?.(q, r); return q; }
  if (!forceNew && f?.app === 'claude') return f;
  const any = findPanel('claude');
  if (!forceNew && any) { focusPanel(any); return any; }
  return newClaude();
}
