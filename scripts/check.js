// Syntax-checks every JavaScript file in Claw (server, bridge, browser modules, workers). Usage: npm run check
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const root = path.join(__dirname, '..');
const files = ['server.js', 'public/bridge.js', ...fs.readdirSync(path.join(root, 'public/js')).filter((f) => f.endsWith('.js')).map((f) => `public/js/${f}`), 'scripts/check.js', 'scripts/api-test.js'];
let bad = 0;
for (const f of files) {
  // Browser ES modules are checked as modules (the package itself is CommonJS, like server.js).
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  let target = path.join(root, f);
  if (/^\s*(import|export)\s/m.test(src)) { target = path.join(os.tmpdir(), `claw-check-${path.basename(f, '.js')}.mjs`); fs.writeFileSync(target, src); }
  try { execFileSync(process.execPath, ['--check', target], { stdio: 'pipe' }); console.log(`ok    ${f}`); }
  catch (e) { bad++; console.log(`FAIL  ${f}\n${String(e.stderr || e.message).trim()}`); }
}
console.log(bad ? `\n${bad} file(s) failed` : `\nAll ${files.length} files pass`);
process.exit(bad ? 1 : 0);
