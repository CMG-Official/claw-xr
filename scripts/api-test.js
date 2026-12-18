// API smoke + security tests. Starts its own Claw on a spare port (default 4760, proxy 4761),
// so it never touches a Claw you already have running on 4747. Usage: npm run test:api
// Set CLAW_TEST_CLAUDE=1 to also send one tiny prompt to Claude Code on haiku (costs about a cent).
const { spawn } = require('child_process');
const path = require('path');
const PORT = Number(process.env.CLAW_TEST_PORT || 4760), B = `http://localhost:${PORT}`, P = `http://127.0.0.1:${PORT + 1}`;
const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, CLAW_PORT: String(PORT) }, stdio: 'ignore' });
const post = (p, body, origin = B) => fetch(`${B}/api/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`); };

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(B); break; } catch { await new Promise((r) => setTimeout(r, 150)); } }
  check('no Origin → 403', (await post('search', { q: 'x' }, null)).status === 403);
  check('foreign Origin → 403', (await post('search', { q: 'x' }, 'http://evil.example')).status === 403);
  check('proxy origin → 403', (await post('search', { q: 'x' }, P)).status === 403);
  check('GET /api → 403', (await fetch(`${B}/api/search`, { headers: { Origin: B } })).status === 403);
  check('unknown endpoint → 404', (await post('nope', {})).status === 404);
  check('page served', (await fetch(B)).status === 200);
  check('path traversal refused', (await fetch(`${B}/..%2fserver.js`)).status !== 200);
  const yt = await (await post('youtube', { q: 'lofi' })).json().catch(() => ({}));
  check('youtube search', yt.results?.length > 0, `${yt.results?.length || 0} results`);
  const s = await (await post('search', { q: 'mars colony' })).json().catch(() => ({}));
  check('web search', s.results?.length > 0, s.source);
  const pg = await (await post('page', { url: 'en.wikipedia.org/wiki/Mars' })).json().catch(() => ({}));
  check('reader page', pg.blocks?.length > 10, pg.title);
  const px = await fetch(`${P}/proxy?u=${encodeURIComponent('https://example.com')}`);
  check('proxy injects bridge', px.status === 200 && (await px.text()).includes('__CLAW_REAL__'));
  for (const u of ['http://localhost:4747/', 'http://127.0.0.1/', 'http://10.0.0.1/', 'http://192.168.1.1/', 'http://169.254.169.254/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://2130706433/', 'http://localtest.me/']) {
    const a = (await post('page', { url: u })).status, b = (await fetch(`${P}/proxy?u=${encodeURIComponent(u)}`)).status;
    check(`blocked ${u}`, a === 403 && b === 403, `page ${a}, proxy ${b}`);
  }
  check('log endpoint', (await post('log', { what: 'api-test' })).status === 200);
  if (process.env.CLAW_TEST_CLAUDE) {
    const t = await (await post('claude', { prompt: 'Reply with only the word pong.', model: 'haiku' })).text();
    check('claude (haiku)', /"type":"result"/.test(t) && /pong/i.test(t));
  }
})().catch((e) => { fails++; console.log('FAIL ', e.message); }).finally(() => {
  server.kill(); console.log(fails ? `\n${fails} failed` : '\nAll passed'); process.exit(fails ? 1 : 0);
});
