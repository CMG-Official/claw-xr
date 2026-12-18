# Claw

**A hand-tracked, voice-driven spatial computer for macOS, powered by your own Claude Code.**

Claw turns your Mac into something like Android XR or a Meta Quest without the headset. Your webcam is the background, apps float in the room as glassy panels, your hands are the pointer (a Quest-style ray from your palm), and you talk to it with "Claw, …". The thinking is done by the [Claude Code](https://docs.claude.com/en/docs/claude-code) CLI already signed in on your Mac. Everything runs on a small local server, with no dependencies.

### Features

- **Hand tracking** (MediaPipe, two hands): ray pointer, pinch to tap, drag, scroll, two-hand resize, finger-dip presses, trash zone, palm menu
- **Spatial panels** that curve toward you, and can be **sent behind you** (a GPU person cut-out draws you in front of them)
- **Draw a window in the air** with both hands, then fill it with an app or a question
- **Voice**: wake word "Claw", push-to-talk (fist or Space), dictation, spoken replies
- **Claude app**: saved, resumable chats, model picker (Default / Opus / Sonnet / Haiku), photo and file attachments, rich markdown
- **Look**: ask about what the camera sees ("what am I holding?")
- **Apps**: YouTube, Browser (real live websites), Maps, Notes, Weather, Spotify, Calculator, Timer, Whiteboard, Photo Booth, News, Dictionary, Translate, World Clock, plus web apps from the App Directory
- **Floating keyboard** with predictive text and autocorrect; it docks under the window you're typing in
- **Mac menu-bar app** with native on-device speech and a global hotkey (⌃⌥Space)

## Requirements

- macOS 13 or later, a webcam and a microphone
- Node.js 20 or later
- [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in (`claude` on your `PATH`)
- Either the Claw Mac app (needs Xcode Command Line Tools to build) or Google Chrome

## Install and run

### Let your coding agent install it

Paste this into Claude Code (or any coding agent that can run commands on your Mac):

```text
Install Claw from https://github.com/CMG-Official/claw-xr on this Mac and get it running.

1. Check the requirements and tell me about anything missing instead of guessing:
   - macOS 13 or later (`sw_vers`)
   - Node.js 20 or later (`node --version`); if it's missing, offer to install it with Homebrew
   - Claude Code installed and signed in (`claude --version`; if `claude -p "say ok"` fails, ask me to run `claude` and sign in)
   - Xcode Command Line Tools (`xcode-select -p`); if they're missing, run `xcode-select --install` and wait for me
2. Clone the repo into ~/claw-xr (not into an iCloud-synced folder such as ~/Documents or ~/Desktop) and cd into it.
   If ~/claw-xr already exists, run `git pull` there instead.
3. Run `npm run check` and then `npm run test:api`. Both must pass. Don't run `CLAW_TEST_CLAUDE=1`; it costs money.
4. Build the Mac app with `./mac/build.sh`. It installs to ~/Applications/Claw.app. If a Claw is already running,
   ask me before replacing it.
5. Open it with `open ~/Applications/Claw.app`, then tell me to allow Camera, Microphone and Speech Recognition when
   macOS asks, and that ⌃⌥Space shows or hides Claw.
6. If I'd rather use Chrome than the app: run `npm start` in the background and tell me to open
   http://localhost:4747 in Chrome and press Start Claw.

Don't change any code, don't run anything with sudo, and don't delete files (move them to the Trash).
When you're done, tell me what you installed, the test results, and where the log is (~/Library/Logs/Claw.log).
```

### Or install it yourself

```bash
git clone https://github.com/CMG-Official/claw-xr.git
cd claw-xr
```

### Option A: Mac menu-bar app (recommended)

```bash
./mac/build.sh
open ~/Applications/Claw.app
```

The app lives in the menu bar (✋ icon, no Dock icon) and starts the server itself. It is built into `~/Applications` because iCloud-synced folders break code signing. Set `CLAW_APP=/path/Claw.app` to build somewhere else.

- **⌃⌥Space** (or the menu) shows or hides Claw full-screen. Camera and mic switch off while it's hidden.
- Menu: Ask Claw…, Look…, Open Workspace Folder, Restart Server, Show Log, Quit.
- ⌘W hides, ⌘Q quits, and "Claw, hide" tucks it away.
- To start it at login: System Settings → General → Login Items → add Claw.

### Option B: In Chrome

```bash
npm start
```

Open http://localhost:4747 in **Chrome**, press **Start Claw**, and allow the camera and microphone.

Settings come from environment variables: `CLAW_PORT` (default 4747; the web-page proxy uses the next port), `CLAW_MODEL` (e.g. `sonnet` as the default model), `CLAW_CLAUDE_BIN` (path to `claude`).

## Hand gestures

| Do this | It does |
|---|---|
| Aim your hand | A ray comes from your palm, pivoting at your shoulder (like Quest). Tilt your hand to steer it. Pinching doesn't move it, and it snaps onto nearby buttons. |
| **Pinch** (thumb + index) | Tap. A quick pinch counts even if your hand wobbles. |
| Pinch a panel's title pill or bottom bar, and move | Move the panel |
| …drag it to a screen edge (it turns red), let go | Close it (trash) |
| …push your hand away from you | Send the panel **behind you**. Pull back to bring it forward. The ⤓ button does the same. |
| Hold a panel with one hand, pinch it with the other, pull apart | Resize it |
| Pinch-drag inside a list, page, map or website | Scroll or pan |
| Two fingers up, move | Scroll |
| Open palm | Palm menu (Home, Talk, Keyboard, Look); hold about 1.3 s (one hand) to open the app cluster |
| Fist, hold | Talk without the wake word |
| Pinch a text box | Floating keyboard |
| Dip your index finger on a key or button | Press it (a blue dot shows what your fingertip is on) |
| Both hands pinch in empty space, pull apart, let go | Draw a **new window** there |

Keyboard shortcuts: hold **Space** to talk, **`** opens Home, **Esc** stops speech.

## Voice commands

Say **"Claw, …"** first (or make a fist, or hold Space):

| Say | Does |
|---|---|
| `home` · `open settings` · `keyboard` · `hide keyboard` | System |
| `open notes` · `open calculator` · `open app directory` | Open any app by name |
| `play lofi on youtube` · `youtube cats` · `pause` · `skip forward` | YouTube |
| `play music` · `next song` · `volume 40` · `play lofi beats playlist` | Spotify |
| `where is the Eiffel Tower` · `show me Pune on the map` | Maps |
| `weather in Pune` | Weather (read aloud) |
| `take a note buy milk` | Notes |
| `search for mars colony` · `go to bbc.com` | Browser |
| `look` · `what am I holding?` · `stop looking` | Look (camera vision) |
| `set a timer for 5 minutes` · `define serendipity` | Timer, Dictionary |
| `new window` · `new chat` · `close this` · `close all` | Panels |
| `make it bigger` · `smaller` · `send it behind me` · `bring it forward` | Panel size and depth |
| `light mode` · `dark mode` · `mute` · `unmute` · `stop talking` | Look and speech |
| `hide` (Mac app) | Hide Claw |
| anything else | Asked to Claude in the focused (or a new) Claude window |

## Apps

| App | Notes |
|---|---|
| Claude | Full chat client on Claude Code: saved chats with search, each its own resumable session; model picker; camera photo and file attachments; code blocks with Copy, tables |
| Look | Sends a camera frame to Claude Code with your question; big captions; no wake word needed while it's on |
| YouTube | Search grid and embedded player with Claw's own controls |
| Browser | Real websites through a local proxy, controlled by hand; Reader mode; web search |
| Maps | OpenStreetMap and satellite, pinch-drag to pan, place search |
| Notes, Weather, Spotify | Notes stay in the browser's storage; weather from Open-Meteo; Spotify is controlled through AppleScript |
| App Directory | Calculator, Timer, Whiteboard, Photo Booth, News (Hacker News), Dictionary, Translate, World Clock, and web apps (Wikipedia, Lichess, Desmos, Excalidraw, motocite, Hacker News); "Add to Home" pins them |

## Privacy and security

- **Local only.** The server listens on `127.0.0.1` only. Camera frames, hand tracking and the person cut-out run in the page on your Mac.
- **API locked to Claw's own page.** Every `/api/*` call must be a `POST` from `http://localhost:PORT` or `http://127.0.0.1:PORT`. Other websites can't drive your Claude Code through localhost.
- **Websites run on a separate origin.** Live pages are fetched by a proxy on `PORT + 1`, which is a different origin, so a page shown in Claw can't reach `/api`. The Mac app gives camera and mic only to Claw's own port.
- **No access to your network.** The reader and proxy only fetch public `http(s)` addresses. Host names are resolved and refused if they point at your Mac or a private network, and every redirect is checked again.
- **What goes to Claude Code:** your prompts, attachments you add, and Look/photo frames. Claude runs `claude -p` in `workspace/` with web search/fetch and read-only file tools (Read, Glob, Grep), with **no shell**. Attachments and Look frames are saved in `workspace/` (Look frames are deleted after 10 minutes). That folder is git-ignored.
- **Speech:** in Chrome, speech-to-text uses the browser's speech service, which sends audio to Google. In the Mac app it uses Apple Speech, **on-device** when your Mac supports it, and replies use macOS voices.
- Web search scrapes Brave Search (Wikipedia as fallback); YouTube search reads the public results page; maps, weather, news and dictionary use their public APIs.

## Troubleshooting

- **No camera or mic (Mac app):** System Settings → Privacy & Security → Camera / Microphone / Speech Recognition → turn on Claw. If you rebuilt the app and it stopped asking, run `tccutil reset Camera top.istejas.claw` (and the same for `Microphone` and `SpeechRecognition`).
- **No camera or mic (Chrome):** click the camera icon in the address bar and allow both. Use `localhost`, not your LAN IP.
- **"Could not start Claude Code":** make sure `claude` works in a terminal and you're signed in. The Mac app looks in `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`; otherwise set `CLAW_CLAUDE_BIN`.
- **Logs:** Mac app: `~/Library/Logs/Claw.log` (menu → Show Log). Chrome: the terminal running `npm start`. Pinch and cut-out diagnostics are logged every few seconds.
- **Port in use:** `CLAW_PORT=4750 npm start` (the proxy uses 4751).
- **Hand ray feels off:** tune `RAY` at the top of `public/js/hands.js` (shoulder pivot, reach, tilt).
- **Some sites won't load in Browser:** sign-in-heavy sites (Gmail, X) block this; try Reader mode.

## Project structure

```
server.js             Local server: static files, /api/*, Claude Code bridge, proxy on PORT+1
public/
  index.html, style.css
  bridge.js           Injected into proxied pages: hand taps, scroll, typing
  js/main.js          Boot and wiring, palm menu, window.claw
  js/hands.js         Hand tracking and every gesture; claw.simulate test hook
  js/ui.js            Panels, layout and curvature, depth layers, helpers
  js/apps.js          App cluster, Settings, Look, YouTube, Browser, Maps, Notes, Weather, Spotify
  js/claude.js        Claude app
  js/extras.js        App Directory and extra apps
  js/keyboard.js      Floating keyboard, predictions, autocorrect
  js/voice.js         Wake word, command router, speech, Mac bridge
  js/person.js        GPU person cut-out (falls back to person-worker.js + segworker.js)
mac/ClawApp.swift     Menu-bar app (WKWebView, Apple Speech, hotkey)
mac/build.sh          Builds and ad-hoc signs Claw.app
scripts/              check.js (syntax), api-test.js (API and security tests)
workspace/            Your files: attachments, camera frames, Claude's output (git-ignored)
```

Developer docs: [AGENT.md](AGENT.md) (architecture), [TESTS.md](TESTS.md) (how to test).

```bash
npm run check       # syntax-check every JS file
npm run test:api    # API and security tests on a separate port
npm run build:mac   # build the Mac app
```

## License

[MIT](LICENSE)
