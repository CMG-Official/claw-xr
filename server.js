// Claw — local server. Serves the XR-style UI and gives it: your Claude Code (`claude -p`), camera vision,
// YouTube search, web search + reader pages, and Spotify control. No dependencies: `node server.js`.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const dns = require('dns').promises;
const net = require('net');

const PORT = Number(process.env.CLAW_PORT || 4747);
const HOST = '127.0.0.1';
const PUBLIC = path.join(__dirname, 'public');
const WORKSPACE = path.join(__dirname, 'workspace');
const LOOK_DIR = path.join(WORKSPACE, '.look');
const CLAUDE = process.env.CLAW_CLAUDE_BIN || 'claude';
const MODEL = process.env.CLAW_MODEL || ''; // e.g. "sonnet" for faster replies; empty = your Claude Code default
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
fs.mkdirSync(LOOK_DIR, { recursive: true });

const ALLOWED_ORIGINS = new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]);
const SYSTEM = [
  'You are Claw, a voice assistant inside a camera-passthrough, hand-gesture computer interface (like Android XR or Jarvis).',
  'The user speaks to you; your reply appears in a small floating panel and the first sentences are read aloud.',
  'Start with a one-line answer, then at most a few short bullet points. No tables, no long code unless asked.',
  'Use web search when the question needs fresh facts.',
  `Files you create go in ${WORKSPACE}.`,
].join(' ');

let vendorCache = null;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

function readBody(req, limit = 1e5) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > limit) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
const decode = (s) => String(s)
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const stripTags = (s) => decode(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// ---------- Claude Code bridge ----------
function shortInput(input = {}) {
  return String(input.query || input.url || input.pattern || input.file_path || input.path || input.description || '').slice(0, 80);
}
const TOOL_LABEL = { WebSearch: 'Searching the web', WebFetch: 'Reading a page', Read: 'Looking', Glob: 'Looking for files', Grep: 'Searching files', Write: 'Writing a file', Edit: 'Editing a file', TodoWrite: 'Planning' };

function runClaude(req, res, prompt, sessionId, model) {
  const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--append-system-prompt', SYSTEM, '--permission-mode', 'acceptEdits',
    '--allowedTools', 'WebSearch', 'WebFetch', 'Read', 'Glob', 'Grep', 'TodoWrite'];
  const m = ['opus', 'sonnet', 'haiku'].includes(model) ? model : MODEL;
  if (m) args.push('--model', m);
  if (sessionId && /^[0-9a-f-]{36}$/i.test(sessionId)) args.push('--resume', sessionId);

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (type, data) => res.write(`data: ${JSON.stringify({ type, ...data })}\n\n`);
  const child = spawn(CLAUDE, args, { cwd: WORKSPACE, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = '', finished = false, stderr = '';
  const done = () => { if (!finished) { finished = true; res.end(); } };

  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.parent_tool_use_id) continue; // ignore sub-agent chatter
      if (m.type === 'system' && m.subtype === 'init') send('session', { sessionId: m.session_id });
      else if (m.type === 'stream_event') {
        const e = m.event;
        if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') send('text', { text: e.delta.text });
        else if (e.type === 'message_start') send('turn', {});
      } else if (m.type === 'assistant') {
        for (const c of m.message?.content || []) {
          if (c.type === 'tool_use' && c.name !== 'ToolSearch') send('tool', { name: c.name, label: TOOL_LABEL[c.name] || c.name, detail: c.name === 'Read' ? '' : shortInput(c.input) });
        }
      } else if (m.type === 'result' || ('total_cost_usd' in m && m.session_id)) {
        send('result', { result: m.result, sessionId: m.session_id, cost: m.total_cost_usd, isError: !!m.is_error });
      }
    }
  });
  child.stderr.on('data', (c) => { stderr += c; });
  child.on('error', (err) => { send('error', { message: `Could not start Claude Code (${err.code}). Is "claude" on your PATH?` }); done(); });
  child.on('close', (code) => { if (code) send('error', { message: stderr.trim().split('\n').slice(-2).join(' ') || `claude exited ${code}` }); send('end', {}); done(); });
  res.on('close', () => { if (!finished && child.exitCode === null) child.kill('SIGTERM'); });
}

// Attachments for the Claude app (photos, screenshots, text, PDFs): saved in workspace/attachments for Claude to read.
const ATTACH_DIR = path.join(WORKSPACE, 'attachments');
function saveAttachments(list) {
  if (!Array.isArray(list)) return [];
  fs.mkdirSync(ATTACH_DIR, { recursive: true });
  const out = [];
  for (const a of list.slice(0, 6)) {
    const m = String(a?.data || '').match(/^data:([\w/+.-]+);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) continue;
    const buf = Buffer.from(m[2], 'base64'); if (buf.length > 10e6) continue;
    const name = String(a.name || 'file').replace(/[^\w.-]+/g, '_').slice(-60) || 'file';
    const file = path.join(ATTACH_DIR, `${Date.now()}-${name}`);
    fs.writeFileSync(file, buf); out.push(file);
  }
  return out;
}

// Look: save a camera frame, ask Claude Code about it.
function look(req, res, body) {
  const m = String(body.image || '').match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return json(res, 400, { error: 'no image' });
  for (const f of fs.readdirSync(LOOK_DIR)) if (Date.now() - fs.statSync(path.join(LOOK_DIR, f)).mtimeMs > 10 * 60e3) fs.rmSync(path.join(LOOK_DIR, f), { force: true });
  const file = path.join(LOOK_DIR, `frame-${Date.now()}.jpg`);
  fs.writeFileSync(file, Buffer.from(m[1], 'base64'));
  const q = String(body.prompt || 'What am I looking at?').slice(0, 2000);
  const prompt = `Read the image at ${file}. It is what my camera sees right now. Answer about it like a friend standing next to me, in one or two short spoken sentences (no lists, no markdown). My question: ${q}`;
  runClaude(req, res, prompt, body.sessionId);
}

// ---------- YouTube search (no API key: reads the results page) ----------
async function youtube(res, q) {
  const html = await (await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=en&gl=IN`, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' } })).text();
  const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!m) return json(res, 502, { error: 'YouTube did not answer' });
  const out = [];
  (function walk(o) {
    if (!o || typeof o !== 'object' || out.length >= 16) return;
    if (o.videoRenderer?.videoId) {
      const v = o.videoRenderer, t = (x) => x?.simpleText || x?.runs?.map((r) => r.text).join('') || '';
      out.push({ id: v.videoId, title: t(v.title), channel: t(v.ownerText), length: t(v.lengthText), views: t(v.viewCountText), age: t(v.publishedTimeText),
        about: t(v.detailedMetadataSnippets?.[0]?.snippetText) || t(v.descriptionSnippet) });
      return;
    }
    for (const k in o) walk(o[k]);
  })(JSON.parse(m[1]));
  json(res, 200, { results: out });
}

// ---------- Web search (Brave Search results page) ----------
async function search(res, q) {
  const html = await (await fetch(`https://search.brave.com/search?q=${encodeURIComponent(q)}`, { headers: { 'User-Agent': UA, Accept: 'text/html', 'Accept-Language': 'en' } })).text();
  // Results live in the page's data blob; links are Brave redirects, which the reader follows.
  const str = (s) => { try { return JSON.parse(`"${s}"`); } catch { return s; } };
  const results = [];
  const re = /\{title:"((?:[^"\\]|\\.)*)",url:"((?:\/go\/|https?:)[^"]+)",full_title:[^,]*,description:"((?:[^"\\]|\\.)*)"([\s\S]{0,600}?)type:"search_result"/g;
  let m;
  while ((m = re.exec(html)) && results.length < 10) {
    const host = m[4].match(/long_name:"([^"]+)"/)?.[1] || '';
    results.push({ title: stripTags(str(m[1])), url: m[2].startsWith('/') ? `https://search.brave.com${m[2]}` : m[2], host, snippet: stripTags(str(m[3])) });
  }
  if (results.length) return json(res, 200, { source: 'Brave Search', results });
  // Brave rate-limits automated use; Wikipedia's search API is the dependable fallback.
  const w = await (await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=10&srsearch=${encodeURIComponent(q)}`, { headers: { 'User-Agent': 'Claw/1.0 (local assistant)' } })).json();
  json(res, 200, { source: 'Wikipedia', results: (w.query?.search || []).map((r) => ({ title: r.title, host: 'en.wikipedia.org',
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`, snippet: stripTags(r.snippet) })) });
}

// ---------- Reader: turns a web page into clean blocks the panel can render ----------
function blockedHost(h) {
  return /^(localhost|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$)/i.test(h) || /\.(local|localhost|internal)$/i.test(h);
}
// SSRF guard: a page or proxy fetch may only reach public addresses. The host name is resolved and every
// address checked (so names that point at 127.0.0.1 or the LAN are refused), and each redirect is checked again.
function privateIp(ip) {
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    const v4 = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (v4) return privateIp(v4[1]);
    const hx = l.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hx) { const a = parseInt(hx[1], 16), b = parseInt(hx[2], 16); return privateIp(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`); }
    return l === '::' || l === '::1' || /^f[cd]/.test(l) || /^fe[89ab]/.test(l) || l.startsWith('64:ff9b:');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}
async function publicUrl(u) {
  if (!/^https?:$/.test(u.protocol) || blockedHost(u.hostname)) return false;
  const h = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(h) ? [{ address: h }] : await dns.lookup(h, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error(`could not find ${h}`);
  return !addrs.some((x) => privateIp(x.address));
}
const BLOCKED = 'blocked host';
async function safeFetch(raw, opts = {}) {
  let u = new URL(raw);
  for (let hop = 0; hop < 8; hop++) {
    if (!(await publicUrl(u))) throw new Error(BLOCKED);
    const r = await fetch(u, { ...opts, redirect: 'manual' });
    const loc = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (!loc) return { r, url: u.href };
    r.body?.cancel().catch(() => {});
    u = new URL(loc, u);
  }
  throw new Error('too many redirects');
}
async function page(res, raw) {
  let url; try { url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return json(res, 400, { error: 'bad url' }); }
  if (!/^https?:$/.test(url.protocol) || blockedHost(url.hostname)) return json(res, 403, { error: BLOCKED });
  let r, finalUrl;
  try { ({ r, url: finalUrl } = await safeFetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' }, signal: AbortSignal.timeout(12000) })); }
  catch (e) { return json(res, e.message === BLOCKED ? 403 : 502, { error: e.message }); }
  const xfo = r.headers.get('x-frame-options'), csp = r.headers.get('content-security-policy') || '';
  const fa = csp.match(/frame-ancestors([^;]*)/i);
  const frameable = !xfo && (!fa || /\*|localhost/.test(fa[1]));
  if (!/text\/html/.test(r.headers.get('content-type') || '')) return json(res, 200, { url: finalUrl, frameable, title: finalUrl, blocks: [{ t: 'p', x: 'This is not a web page Claw can show as text.' }] });
  let html = (await r.text()).slice(0, 3e6);
  const title = stripTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || finalUrl);
  html = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|svg|nav|footer|header|form|aside|button|select|iframe|template)\b[\s\S]*?<\/\1>/gi, '');
  const main = html.match(/<(main|article)\b[\s\S]*<\/\1>/i)?.[0] || html.match(/<body\b[\s\S]*<\/body>/i)?.[0] || html;
  const abs = (u) => { try { return new URL(decode(u), finalUrl).href; } catch { return null; } };
  const blocks = [];
  const re = /<(h[1-4]|p|li|pre|blockquote|figcaption)\b[^>]*>([\s\S]*?)<\/\1>|<img\b([^>]*)>/gi;
  let m;
  while ((m = re.exec(main)) && blocks.length < 400) {
    if (m[3] !== undefined) {
      const src = (m[3].match(/\b(?:data-src|src)="([^"]+)"/i) || [])[1];
      const w = +(m[3].match(/\bwidth="(\d+)"/i) || [])[1] || 999;
      const u = src && abs(src);
      if (u && /^https?:/.test(u) && !/\.svg(\?|$|\/)|sprite|logo|icon|pixel|placeholder|1x1|\/\d{1,2}px-/i.test(u) && w >= 120) blocks.push({ t: 'img', src: u });
      continue;
    }
    // keep links as  \u0001url\u0002text\u0003
    const inner = m[2].replace(/<a\b[^>]*href="([^"#][^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, h, t) => { const u = abs(h); const tx = stripTags(t); return u && /^https?:/.test(u) && tx ? `\u0001${u}\u0002${tx}\u0003` : tx; });
    const text = stripTags(inner.replace(/\u0001|\u0002|\u0003/g, (c) => ` ${c} `)).replace(/\s?([\u0001\u0002\u0003])\s?/g, '$1');
    const tag = m[1].toLowerCase();
    if (!text || (tag === 'p' && text.length < 2)) continue;
    blocks.push({ t: tag[0] === 'h' ? 'h' : tag === 'li' ? 'li' : tag === 'pre' ? 'pre' : 'p', x: text });
  }
  json(res, 200, { url: finalUrl, frameable, title, blocks });
}

// ---------- Live pages: a proxy on its own origin (port +1) ----------
// The Claw browser shows real websites inside a panel. Most sites refuse to be framed, so pages are fetched
// here, their frame-blocking headers dropped, and a small bridge script injected so your hands can tap,
// scroll and type in them. It runs on a *different* origin from Claw itself, so a page shown in Claw can
// never reach Claw's /api (and your Claude Code).
const PROXY_PORT = PORT + 1;
const BRIDGE = fs.readFileSync(path.join(PUBLIC, 'bridge.js'), 'utf8');
async function proxy(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname !== '/proxy' || req.method !== 'GET') { res.writeHead(404); return res.end(); }
  let target; try { target = new URL(url.searchParams.get('u') || ''); } catch { res.writeHead(400); return res.end('bad url'); }
  if (!/^https?:$/.test(target.protocol) || blockedHost(target.hostname)) { res.writeHead(403); return res.end('blocked'); }
  let r;
  let final;
  try { ({ r, url: final } = await safeFetch(target, { headers: { 'User-Agent': UA, 'Accept-Language': 'en', Accept: 'text/html,*/*' }, signal: AbortSignal.timeout(15000) })); }
  catch (e) {
    if (e.message === BLOCKED) { res.writeHead(403); return res.end('blocked'); }
    res.writeHead(502, { 'Content-Type': 'text/html' }); return res.end(`<p style="font:16px system-ui;padding:24px">Couldn't load ${decode(target.href).replace(/</g, '&lt;')}</p>`);
  }
  const type = r.headers.get('content-type') || '';
  if (!/text\/html|application\/xhtml/.test(type)) { res.writeHead(302, { Location: final }); return res.end(); }
  let html = await r.text();
  html = html.replace(/<meta[^>]+http-equiv=["']?(content-security-policy|x-frame-options|refresh)["']?[^>]*>/gi, '').replace(/<base\b[^>]*>/gi, '');
  const inject = `<base href="${final.replace(/"/g, '&quot;')}"><script>window.__CLAW_REAL__=${JSON.stringify(final)};${BRIDGE.replace(/<\/script/gi, '<\\/script')}</script>`;
  html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + inject) : inject + html;
  res.writeHead(r.status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.end(html);
}
http.createServer((req, res) => proxy(req, res).catch(() => { try { res.writeHead(500); res.end(); } catch {} })).listen(PROXY_PORT, HOST);

// ---------- Spotify (macOS, AppleScript) ----------
function osa(script) {
  return new Promise((resolve) => execFile('osascript', ['-e', script], { timeout: 4000 }, (err, out) => resolve(err ? null : out.trim())));
}
async function spotify(res, action, value) {
  const cmds = { playpause: 'playpause', play: 'play', pause: 'pause', next: 'next track', prev: 'previous track', launch: 'launch' };
  const num = Number(value);
  if (cmds[action]) await osa(`tell application "Spotify" to ${cmds[action]}`);
  else if (action === 'shuffle') await osa('tell application "Spotify" to set shuffling to not shuffling');
  else if (action === 'repeat') await osa('tell application "Spotify" to set repeating to not repeating');
  else if (action === 'volume' && Number.isFinite(num)) await osa(`tell application "Spotify" to set sound volume to ${Math.round(Math.max(0, Math.min(100, num)))}`);
  else if (action === 'seek' && Number.isFinite(num)) await osa(`tell application "Spotify" to set player position to ${Math.max(0, num).toFixed(1)}`);
  else if (action === 'playuri' && /^spotify:(playlist|album|track|artist):[A-Za-z0-9]{10,40}$/.test(String(value))) {
    await osa('tell application "Spotify" to launch');
    await osa(`tell application "Spotify" to play track "${value}"`);
  }
  const running = await osa('application "Spotify" is running');
  if (running !== 'true') return json(res, 200, { running: false });
  const sep = '|::|';
  const out = await osa(`tell application "Spotify" to return (name of current track) & "${sep}" & (artist of current track) & "${sep}" & (player state as string) & "${sep}" & (player position as string) & "${sep}" & (duration of current track as string) & "${sep}" & (artwork url of current track) & "${sep}" & (album of current track) & "${sep}" & (shuffling as string) & "${sep}" & (repeating as string) & "${sep}" & (sound volume as string)`);
  if (!out) return json(res, 200, { running: true, state: 'stopped' });
  const [name, artist, state, pos, dur, art, album, shuf, rep, vol] = out.split(sep);
  json(res, 200, { running: true, name, artist, album, state, position: parseFloat(pos) || 0, duration: (parseFloat(dur) || 0) / 1000, artwork: art,
    shuffling: shuf === 'true', repeating: rep === 'true', volume: parseInt(vol, 10) || 0 });
}

// ---------- HTTP ----------
http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) {
    // Only Claw's own page may use the API: other websites can't drive your Claude Code through localhost.
    if (req.method !== 'POST' || !ALLOWED_ORIGINS.has(req.headers.origin)) return json(res, 403, { error: 'forbidden' });
    let body; try { body = await readBody(req, url.pathname === '/api/look' ? 4e6 : url.pathname === '/api/claude' ? 16e6 : 1e5); } catch { return json(res, 400, { error: 'bad body' }); }
    try {
      switch (url.pathname) {
        case '/api/claude': {
          let prompt = String(body.prompt || '').trim().slice(0, 12000);
          const files = saveAttachments(body.attachments);
          if (files.length) prompt = `${prompt || 'Take a look at the attached file(s).'}\n\nAttached (read them with your Read tool):\n${files.map((f) => `- ${f}`).join('\n')}`;
          return prompt ? runClaude(req, res, prompt, body.sessionId, body.model) : json(res, 400, { error: 'empty prompt' });
        }
        case '/api/look': return look(req, res, body);
        case '/api/log': console.log(new Date().toISOString().slice(11, 19), 'page:', JSON.stringify(body).slice(0, 400)); return json(res, 200, { ok: true });
        case '/api/youtube': return await youtube(res, String(body.q || '').slice(0, 200));
        case '/api/search': return await search(res, String(body.q || '').slice(0, 300));
        case '/api/page': return await page(res, String(body.url || ''));
        case '/api/spotify': return await spotify(res, String(body.action || 'status'), body.value);
        default: return json(res, 404, { error: 'not found' });
      }
    } catch (e) { return json(res, 502, { error: e.message }); }
  }
  // MediaPipe's worker build, passed through with a JavaScript content type (the CDN's type blocks importScripts).
  if (url.pathname === '/vendor/vision_bundle.js') {
    try {
      vendorCache ||= await (await fetch('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.cjs')).text();
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'max-age=86400' }); return res.end(vendorCache);
    } catch { res.writeHead(502); return res.end(); }
  }
  const file = path.normalize(path.join(PUBLIC, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(PORT, HOST, () => console.log(`Claw is running → http://localhost:${PORT}  (open it in Chrome)`));
