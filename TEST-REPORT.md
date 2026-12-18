# Claw test report: 18 Dec 2026

All tests ran against a separate server on port 4760 (proxy 4761). The Claw running on 4747/4748 wasn't touched.

## Results

| Area | Result |
|---|---|
| Syntax check (`npm run check`, 15 files) | Pass |
| API Origin checks (no Origin, foreign Origin, proxy origin, GET) | Pass: all 403 |
| Bad JSON / unknown endpoint / path traversal | Pass: 400 / 404 / 403 |
| YouTube search | Pass (16 results) |
| Web search | Pass (Brave gave nothing, Wikipedia fallback used) |
| Reader `/api/page`: en.wikipedia.org, motocite.com, example.com | Pass |
| Proxy (4761): en.wikipedia.org, motocite.com, example.com, with bridge injected | Pass |
| Blocked addresses: localhost, 127.x, 10.x, 192.168.x, 172.16.x, 169.254.x, `[::1]`, 0.0.0.0, `.local`, `2130706433`, `0x7f000001`, `127.1`, `[::ffff:127.0.0.1]`, `localtest.me` | Pass after fix (the last two failed before) |
| `/api/claude` on haiku with a text attachment | Pass: read the attachment and answered correctly ($0.014) |
| `/api/log` size cap | Pass (bodies over 100 KB are refused) |
| Mac app build (`CLAW_APP=<temp> ./mac/build.sh`) | Pass: builds and the signature verifies; Swift 6 `Sendable` warnings only |
| `npm run test:api` (repeatable suite) | Pass: 21/21 |

## Bugs found and fixed

- `server.js`: the reader and proxy could reach local or private addresses through IPv4-mapped IPv6 (`[::ffff:127.0.0.1]`), host names that resolve to private IPs (`localtest.me`), and unchecked redirects. They now resolve DNS, block private ranges and re-check every redirect (`safeFetch`).
- `public/bridge.js`: each proxied page reported its load twice, so the Browser's ‹ button could step out of the panel's page history. It now reports once per load.
- `public/js/apps.js`: messages with a `"null"` origin threw in the YouTube message listener. Now guarded.
- `mac/ClawApp.swift`: camera and mic were granted to `localhost`/`127.0.0.1` on any port, including the web-page proxy. Now only Claw's own port.
- `mac/build.sh`: an outdated comment said it built into `dist/`; it now documents `~/Applications` and `CLAW_APP`.

## Not tested

- **Browser UI tests** (`claw.simulate` hand gestures, every app, keyboard, voice router, theme, Settings). Testing was stopped by request before this step. TESTS.md describes how to run them.
- Real camera and hands, real microphone and speech, the person cut-out on a live camera, and the Mac app's native speech can't be exercised in an automated run.
- The installed `~/Applications/Claw.app` wasn't rebuilt, so as not to replace the running app.
