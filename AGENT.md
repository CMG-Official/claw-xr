# AGENT.md: how Claw works

This file is for coding agents (and people) changing Claw. Read it before editing. The user-facing overview is in [README.md](README.md), and testing is in [TESTS.md](TESTS.md).

## Architecture and data flow

```
 webcam ─► <video #cam> ─► MediaPipe HandLandmarker (hands.js) ─► ray + gestures ─► panels / buttons (ui.js, apps.js…)
                      └─► ImageSegmenter (person.js) ─► <canvas #person-gl> between the two panel layers
 mic ─► Web Speech API (Chrome)  ┐
     └─► Apple Speech (Mac app) ─┴─► voice.js: wake word → command router → apps, or Claude
 page ──POST /api/*──► server.js (127.0.0.1:PORT) ──spawn──► claude -p --output-format stream-json ─► SSE back to the page
 Browser panel ─► <iframe> ─► proxy (127.0.0.1:PORT+1) ─► the real site, with bridge.js injected
```

- One Node process with no dependencies runs **two HTTP servers**: the app on `PORT` (default 4747) and the web-page proxy on `PORT + 1`.
- The page is plain ES modules (no build step), loaded from `public/`. MediaPipe and Leaflet load from CDNs at runtime.
- The Mac app (`mac/ClawApp.swift`) is a WKWebView around `http://localhost:4747/?app=mac` that starts `server.js` itself and adds native speech.

## File map

| File | What it does |
|---|---|
| `server.js` | Static files; `/api/claude`, `/api/look`, `/api/youtube`, `/api/search`, `/api/page`, `/api/spotify`, `/api/log`; `/vendor/vision_bundle.js` (MediaPipe's CJS bundle passed through for the worker); the proxy on `PORT+1`; SSRF guard (`blockedHost`, `privateIp`, `publicUrl`, `safeFetch`) |
| `public/index.html` | Fixed layers: `#cam`, `#panels-back`, `#person`, `#person-gl`, `#panels`, `#trash`, top bar, `#look`, `#voicebar`, `#ghost`, `#cursors`, `#toast`, `#start` |
| `public/style.css` | All styling. Glass (dark) theme by default; `body.theme-light` is the light theme. `body.no-handfx` hides the hand outlines |
| `public/js/main.js` | Boot: camera and mic, `initHands`, palm menu, system bar, key shortcuts, `window.clawNative.sleep/wake`, `window.claw` |
| `public/js/hands.js` | Hand tracking, the ray, pinch detection, every gesture mode, finger-dip press, hand-outline rendering, `simulate()`, pinch diagnostics |
| `public/js/ui.js` | `$`, `$$`, `toast`, `md`, `api`, `streamClaude`, and the panel system: `createPanel`, `layout`, `focusPanel`, `closePanel`, `minimize`, `setDepth`, `onDepthChange` |
| `public/js/apps.js` | Core apps and the app registry (`ICON`, `NAMES`, `openApp`); app cluster `#orbit` (`openLauncher`); Settings (`openSettings`); Look; YouTube; Browser; Maps; Notes; Weather; Spotify; `newWindowAt`/`fitTo` |
| `public/js/claude.js` | The Claude app (`newClaude`, `claudeTarget`, `richMd`) |
| `public/js/extras.js` | `EXTRAS` registry, App Directory, Calculator, Timer, Whiteboard, Photo Booth, News, Dictionary, Translate, World Clock, web apps |
| `public/js/keyboard.js` | Floating keyboard panel, docking under the owner window, predictions, autocorrect, learning (localStorage) |
| `public/js/voice.js` | Speech recognition, wake word, `command()` router, TTS (`speak`), `window.clawNative` callbacks |
| `public/js/person.js` | GPU person cut-out; falls back to `person-worker.js` + `segworker.js` |
| `public/bridge.js` | Injected into every proxied page |
| `mac/ClawApp.swift`, `mac/build.sh` | Menu-bar app and its build |
| `scripts/check.js`, `scripts/api-test.js` | `npm run check`, `npm run test:api` |

## Hand interaction model (`hands.js`)

**Tracking.** `HandLandmarker`, VIDEO mode, 2 hands, GPU delegate with CPU fallback. Detections are filtered: duplicates (two palms very close) and specks (`size < 0.035`) are dropped. Hand identity follows each palm from frame to frame rather than the model's left/right label, which can flip. A new hand needs 4 frames in a row before it can act. A hand unseen for 300 ms is `lost()`, and an active pinch is released.

**Screen mapping.** `ar(p)` maps a normalized landmark to screen pixels for the **mirrored, object-fit: cover** camera, so drawings sit on the real hand.

**The ray.** Origin = palm centre (`palmOf`: wrist + 4 knuckles), smoothed with One-Euro filters. Pivot = a virtual shoulder at `RAY.pivotX × W` (mirrored for the left hand), `RAY.pivotY × H`. The vector `(palm − pivot) × RAY.reach` is rotated by hand lean (wrist→middle knuckle angle × `RAY.tilt`) and capped at `RAY.maxLen × screen diagonal`. Only the palm and knuckles steer, so closing the fingers doesn't move the cursor. While the fingers are closing (`strength > 0.55`) the cursor is held still. During a pinch the cursor follows palm movement × 1.45 from the pinch point. The side (left or right shoulder) is a decaying vote of handedness labels. **Direct mode** (Settings → "Direct grab", `claw.direct` in localStorage) puts the cursor on the fingertips when they're over a panel.

**Pinch.** Uses the 3-D world distance between thumb and index tips (`wl[4]`, `wl[8]`, metres) plus the 2-D ratio `d2(tip4, tip8) / d2(wrist, indexKnuckle)`:
- closed when `dist < 0.022`, or `dist < PINCH_ON (0.034) && ratio < 0.5`, or `dist < 0.05 && ratio < 0.23` (2-D only: `ratio < 0.2`)
- open when `(dist > 0.055 && ratio > 0.3) || ratio > 0.45` (2-D only: `ratio > 0.32`)
- 2 closed frames to start, and hysteresis to end

**Gestures** (when not pinching): `palm` (4 fingers out, spread > 0.85, thumb apart), `scroll` (index + middle out), `fist` (all curled), otherwise `point`.

**Targeting.** `pick(x, y)` = `elementFromPoint` + `closest(TAPPABLE)`, with a ring of offsets (14 to 26 px) to snap to nearby buttons, but never away from grab handles (`[data-move]`, `.handle-drag`). The press uses `aim()`, where the cursor was about 90 ms ago, before the fingers closed.

**Modes** (`h.down.mode`, set on pinch-down):

| Mode | When | Behaviour |
|---|---|---|
| `pending` | pinch started on a target or panel body | becomes a **tap** on release if the cursor moved < 110 px or the pinch was < 400 ms; becomes a drag after moving > `TAP_SLOP` (55 px) and 280 ms |
| `key` | pinched a `.key` | `_press()` now, `_release()` on pinch-up (backspace repeats) |
| `move` | grab bar, title pill (`[data-move]`) or empty panel body | drag panel; edges (100 px) or centre off-screen = **trash**; fast throw (`|vx| > 3.2`) closes; hand size ratio < 0.8 for 160 ms = **push behind** (`setDepth(p, true)`), > 1.2 = bring forward |
| `scroll` | drag inside `.scroll` | scrollTop/Left × 1.6 |
| `custom` | drag inside `.handle-drag` with `el._drag = {start, move, end}` | maps, sliders, whiteboard |
| `frame` | pinched a proxied `iframe` | tap or scroll messages to `bridge.js` |
| `scale` | second hand pinches a panel already held by the other | two-hand **resize** (`p.s` 0.4 to 2.2) |
| `air` | pinch in empty space | if the other hand is also `air` → `draw` |
| `draw` | two `air` hands | ghost rect `#ghost`; on release ≥ 150 × 100 → `hooks.onDrawWindow(r)` → `newWindowAt` |
| `none` | dragged from nothing | ignored |

**Finger-dip press** (`typing()`): bend = `d2(tip8, knuckle5) / d2(knuckle5, wrist)`. A drop of > 0.3 from the recent peak (260 ms window) with < 45 px drift presses the `PRESSABLE` element under the fingertip at the peak. Not while pinching, and with a 250 ms cooldown.

**Palm:** after 180 ms → `hooks.palmMenu` (round buttons on the palm). After 1.3 s with one hand → `hooks.onPalm` → app cluster. **Fist** held 450 ms → `hooks.onTalk(true)`.

**Hooks** (`setHandHooks`, set in `main.js`): `palmMenu`, `onPalm`, `onTalk`, `onField`, `onDrawWindow`, `onDepth`.

## Panel system (`ui.js`)

- `createPanel({ app, title, icon, w, h, x, y, html, cls, chrome })` returns a panel object `p`: `{ el, body (.surface), app, title, x, y, w, h, s (scale), back, close(), focus(), setTitle(), onclose, onLayout }`. It adds the title pill (⤓ depth, – minimize, × close) when `chrome`, and a bottom `.grabbar`. Without `x`/`y` it picks a free spot (`freeSpot`). The panel is clamped on screen and gets `el._panel = p`.
- `layout(p, quiet)` writes position, curvature (`rotateY` from horizontal position, `tiltX`) and scale (× 0.88 when behind), then calls `p.onLayout` unless `quiet`.
- `setDepth(p, back)` moves the element between `#panels` and `#panels-back`, and calls the `onDepthChange` hook (any panel behind?). `main.js` uses it to switch the person cut-out on or off.
- **Docking:** the keyboard sets `owner.onLayout = place` so it follows the window it types into, lifting or shrinking the owner if there's no room (`owner.kbScale` restores it).
- Minimized panels become `.chip`s in `#chips`. `findPanel(app)` returns the newest panel of an app.
- Mouse also works: drag by chrome, ctrl+wheel to scale.

## Apps: registry and how to add one

- **Core apps** live in `apps.js`: add an icon to `ICON`, a name to `NAMES`, a `case` in `openApp`, and an `openX()` that uses `findPanel` (single instance) + `createPanel`. Core apps show in the app cluster, in Settings, and (if listed) in the "New window" chooser in `newWindowAt`.
- **Extra apps** live in `extras.js`: add `{ name, icon, desc, open }` to `EXTRAS` (or `{ web: 'https://…' }` for a web app, which opens in the Browser). They appear in the **App Directory**. Users pin them with "Add to Home" (`claw.installed` in localStorage; defaults are calculator, timer and whiteboard). `openApp` falls through to `openExtra`, and the voice router finds them by name (`findAppByName`).
- Give hand-draggable controls the class `handle-drag` and `el._drag = { start(x, y), move(x, y), end() }`. Scrollable areas use the class `scroll`. Links use `data-href` (they open in the Browser panel).

## Voice (`voice.js`)

- Chrome: `webkitSpeechRecognition`, continuous and interim, restarted on end. Mac app: native transcripts arrive through `window.clawNative.onSpeech({ text, final })`.
- `WAKE` matches "Claw" and common misspellings (claws, clause, klaus, claude, cloud…) with up to two filler words ("okay so claw"). A command runs when the wake word is heard, while armed (fist, Space, 🎙, or "Claw" alone), or anything at all while Look is on.
- Dictation: `dictateInto(field)` sends the next final transcript into that field.
- **Router:** `command(cmd)` is an ordered list of regexes, from system and Look, through media, places, weather, notes, web and apps, to panels. The first match wins. **Anything unmatched goes to Claude**: `claudeTarget().ask(cmd)`. To add a command, add a regex line before the generic `open …` and close rules (order matters), call an app function, and `return`.
- `speak(text)` reads the first 2 sentences (≤ 280 characters), using AVSpeech in the Mac app or `speechSynthesis` in Chrome. `voice.speaking` mutes recognition so Claw doesn't hear itself.

## Claude bridge

`POST /api/claude { prompt, sessionId?, model?: 'opus'|'sonnet'|'haiku', attachments?: [{ name, data: dataURL }] }`

- The server spawns `claude -p <prompt> --output-format stream-json --verbose --include-partial-messages --append-system-prompt <SYSTEM> --permission-mode acceptEdits --allowedTools WebSearch WebFetch Read Glob Grep TodoWrite [--model m] [--resume sessionId]` with `cwd = workspace/`. **No Bash.**
- Attachments (≤ 6, ≤ 10 MB each) are saved to `workspace/attachments/<time>-<name>` and listed in the prompt for the Read tool.
- The response is Server-Sent Events, one JSON object per `data:` line:
  - `session {sessionId}`: save it to resume the chat
  - `turn`: a new assistant message started
  - `text {text}`: streamed text delta
  - `tool {name, label, detail}`: a tool is running (shown as a step)
  - `result {result, sessionId, cost, isError}`
  - `error {message}`
  - `end`
- Sub-agent events are dropped. The client reads them with `streamClaude(path, body, onEvent, signal)` in `ui.js`. Aborting the fetch kills the child process.
- `POST /api/look { image: 'data:image/jpeg;base64,…', prompt, sessionId }` saves the frame to `workspace/.look/` (pruned after 10 min) and asks Claude to describe it in one or two spoken sentences.

## Person cut-out (`person.js`)

Runs only while at least one panel is behind you. MediaPipe `ImageSegmenter` (selfie model, GPU, drawn into `#person-gl`) produces a confidence mask as a WebGL texture. A small custom shader draws `camera × smoothstep(0.45, 0.7, mask)`. The mask and the picture come from the same frame, scheduled with `requestVideoFrameCallback`. If the multiclass model is slow it switches to selfie. If WebGL2 or the GPU fails it falls back to `person-worker.js`: segmentation in `segworker.js` (a classic worker that loads `/vendor/vision_bundle.js`, trying multi/GPU → selfie/GPU → selfie/CPU), masks drawn onto the 2-D canvas `#person`, stale masks (> 220 ms) faded out, and a stuck worker restarted.

## Mac app bridge

- **Page → native:** `window.webkit.messageHandlers.claw.postMessage(m)` (`isNative` in voice.js), with `{type:'listen', on}`, `{type:'speak', text}`, `{type:'hush'}`, `{type:'hide'}`.
- **Native → page:** `window.clawNative.onSpeech({text, final})`, `.onSpeaking(bool)`, `.onState('on'|'off'|'denied')`, `.command(text)`, `.sleep()` (stop camera and mic), `.wake()`. The menu's Look… calls `window.claw.openLook(text)`.
- The app starts `node server.js` (paths baked into Info.plist `ClawRoot` / `ClawNode` by `build.sh` at build time), logs to `~/Library/Logs/Claw.log`, and grants camera and mic only to `localhost`/`127.0.0.1` on `PORT`. Main-frame links to other hosts open in the default browser.

## Proxy and `bridge.js` protocol

- `GET http://127.0.0.1:PORT+1/proxy?u=<url>` checks the URL with `safeFetch`, strips CSP, X-Frame-Options, refresh `<meta>` and `<base>`, then injects `<base href=final>` + `window.__CLAW_REAL__` + `bridge.js`. Non-HTML responses redirect to the real URL.
- **Claw → page** (`postMessage({claw:1, …}, '*')`, `frameMsg` in hands.js): `hover {x, y}`, `tap {x, y}`, `scroll {dx, dy}`, `type {text}`, `key {key:'Backspace'|'Enter'}`, `back`.
- **Page → Claw:** `nav {url, title}` (once per page load; the Browser's ‹ button counts these to step back inside the frame), `field {value}` (a text box was tapped → floating keyboard with a remote field), `fieldvalue {value}`.
- The bridge rewrites link clicks, GET form submits and `window.open` to stay in the proxy. Claw accepts these messages only from the proxy origin and only from its own iframes.

## Testing

- `claw.simulate('Right'|'Left', { x, y, pinch, size, bend, direct }, t)` builds a synthetic hand whose ray lands on `(x, y)`. Advance `t` by 33 ms per frame, use about 14 frames to settle and 3+ pinched frames to press. Hide `#start` first. See TESTS.md.
- `window.claw` = `{ command, open, simulate, …apps.js exports }`. Use `claw.command('open notes')` or `window.clawNative.onSpeech({ text: 'okay Claw, open notes', final: true })`.
- Diagnostics: the page posts `{what:'pinch'|'cutout'|'cutout-gpu', …}` to `/api/log`; the server prints up to 400 characters. Request bodies are capped (100 KB for most endpoints, 4 MB for look, 16 MB for claude).

## Conventions

- **No dependencies.** Plain Node and browser modules, no build step. CDN imports are pinned (`@mediapipe/tasks-vision@0.10.14`, `leaflet@1.9.4`).
- **Security stays on:** every `/api/*` is POST with an Origin check; the proxy stays on its own origin; reader and proxy fetches go through `safeFetch`; Claude's tool list has no Bash. Don't add endpoints that bypass these.
- **Don't break the running app.** The user's Claw runs from `~/Applications/Claw.app` on 4747/4748. Test with `CLAW_PORT=4760` and build with `CLAW_APP=/tmp/…/Claw.app`.
- **Build outside iCloud:** `~/Documents` is iCloud-synced and its extended attributes break `codesign`, so the app is built in `~/Applications`. Keep `build.sh` computing paths at build time and never hard-code personal paths.
- `workspace/` holds the user's files and is never committed. Move files to the Trash instead of deleting them.
- Style: compact modern JS, small focused functions, comments that say *why*. UI text is short and friendly.

## Known limitations

- Hand tracking quality depends on light and camera angle. Pinch thresholds are tuned for one webcam (watch the `pinch` diagnostics).
- Hand gestures can only be tested with `claw.simulate` here; real camera and hand behaviour needs a person in front of a webcam.
- Sites that need sign-in or heavy JS (Gmail, X) often break in the proxy, and cookies don't persist.
- The SSRF guard resolves DNS before fetching, so a DNS-rebinding race between the check and the fetch is still possible in theory.
- Web search scrapes Brave and falls back to Wikipedia when rate-limited; YouTube search scrapes the results page. Both can break when those pages change.
- Chrome speech recognition sends audio to Google; it is on-device only in the Mac app.
- Spotify control uses AppleScript (macOS only) and opens the Spotify app.
- Each Claude answer runs a full Claude Code process, so it is slower and costs more than a plain API call. Use the model picker or `CLAW_MODEL`.
