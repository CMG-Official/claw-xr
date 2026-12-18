# Testing Claw

All checks run against a **separate** Claw on port 4760 (proxy 4761), so a Claw you already have open on 4747 is never touched.

## 1. Syntax check

```bash
npm run check
```

Runs `node --check` on the server, the proxy bridge, every browser module and both workers. Browser ES modules are checked as modules.

## 2. API and security tests

```bash
npm run test:api
```

Starts its own server on 4760, then checks:

- the API refuses calls with no `Origin`, a foreign `Origin`, the proxy's origin, or `GET`
- unknown endpoints return 404, and path traversal is refused
- YouTube search, web search (Brave, or Wikipedia as a fallback), the reader (`/api/page`) and the live-page proxy (`/proxy?u=`) work
- private and local addresses are refused by both the reader and the proxy: `localhost`, `127.x`, `10.x`, `192.168.x`, `169.254.x`, `[::1]`, `[::ffff:127.0.0.1]`, number tricks like `2130706433`, and names that resolve to a private address (e.g. `localtest.me`)
- `/api/log` accepts a small diagnostic post

To also send one tiny prompt to your Claude Code on **haiku** (about a cent):

```bash
CLAW_TEST_CLAUDE=1 npm run test:api
```

Use another port with `CLAW_TEST_PORT=4770`.

## 3. Driving the UI without a camera: `claw.simulate`

Start a test server and open it in Chrome (or the Claude desktop browser pane) at about 1440×900:

```bash
CLAW_PORT=4760 node server.js
```

Then, in the page's console:

```js
document.querySelector('#start').classList.add('gone'); // skip the start card (no camera needed)
let t = performance.now();
const hand = (id, o, frames = 1) => { for (let i = 0; i < frames; i++) claw.simulate(id, o, (t += 33)); };

claw.openLauncher();                                   // the app cluster
const r = document.querySelector('.orb-app[data-open=notes]').getBoundingClientRect();
const x = r.x + r.width / 2, y = r.y + r.height / 2;
hand('Right', { x, y }, 14);                           // ~14 frames to let the smoothing settle
hand('Right', { x, y, pinch: true }, 3);               // 3+ pinched frames = press
hand('Right', { x, y }, 2);                            // release = tap → Notes opens
```

`claw.simulate(id, { x, y, pinch, size, bend, direct }, t)` makes a synthetic hand whose ray lands on screen point `(x, y)`:

| Option | Meaning |
|---|---|
| `id` | `'Right'` or `'Left'` |
| `pinch` | thumb and index touching |
| `size` | hand size, 1 = normal. Shrinking it while dragging a panel (e.g. 0.7) = pushing it away → sends the panel behind you |
| `bend` | index fingertip bent down (a finger-dip press) |
| `t` | timestamp; advance by ~33 ms per frame |

Things worth covering: tapping buttons; dragging a panel by its grab bar or title pill; dragging to a screen edge and holding (trash); both hands pinching the same panel and moving apart (resize); both hands pinching empty space and pulling apart (draw a window); dragging with `size` shrinking (push behind) and the ⤓ button; the floating keyboard (keys, suggestions, autocorrect, typing with no box picked); finger-dip press (`bend`); every app on Home and in the App Directory.

Voice without a microphone:

```js
claw.command('open notes');
window.clawNative.onSpeech({ text: 'okay Claw, weather in Pune', final: true });
```

After each area, look at the console for errors. In the Claude app, only send real messages after switching the model to **Haiku** to keep the cost low.

Note: opening the Spotify app panel starts the real Spotify app on your Mac (through AppleScript).

## 4. Mac app build

```bash
CLAW_APP=/tmp/claw-test/Claw.app ./mac/build.sh
codesign --verify --verbose /tmp/claw-test/Claw.app
```

`CLAW_APP` builds somewhere else, so your installed `~/Applications/Claw.app` isn't replaced while it runs.

## Diagnostics

The page posts small diagnostics to `POST /api/log`; the server prints them (cut to 400 characters). In the Mac app they land in `~/Library/Logs/Claw.log`:

- `what: "pinch"`: every 4 s while hands are tracked: closest thumb–index distance, pinches, taps, missed taps and why
- `what: "cutout-gpu"` / `"cutout"`: person cut-out frame rate and timing while a panel is behind you
