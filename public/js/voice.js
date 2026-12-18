// Voice: always-listening speech recognition with the wake word "Claw", push-to-talk (fist / Space),
// dictation into text fields, spoken replies, and the command router.
import { $, $$, toast, setPill, plain, panels, focused, closePanel, layout, setDepth } from './ui.js';
import * as X from './extras.js';
import * as A from './apps.js';
import { toggleKeyboard, showKeyboard, hideKeyboard, typeText } from './keyboard.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voice = { on: false, armed: false, by: null, speaking: false, tts: true, dictate: null };
// "Claw" as speech engines tend to write it. It may come a word or two into the sentence ("okay so claw, …").
const WAKE_WORD = String.raw`(?:claw|claws|claw's|clause|claus|klaus|klaw|clau|claude|clawed|clod|clot|cloth|plaw|chlor|clo|clough|craw|crawl|claude's|cloud)`;
const WAKE = new RegExp(String.raw`^\s*(?:(?:hey|ok|okay|yo|so|um|uh|and)[\s,]+){0,2}${WAKE_WORD}\b[\s,.!:-]*`, 'i');

// Inside the Claw Mac app, speech-to-text and spoken replies run natively (Apple Speech + AVSpeech).
const NATIVE = window.webkit?.messageHandlers?.claw;
export const isNative = !!NATIVE;
const post = (m) => NATIVE?.postMessage(m);
function transcript(text, final) {
  if (voice.speaking) return;
  if (final) heard(text.trim());
  else if (text) caption(text, voice.armed || voice.dictate || A.looking() || WAKE.test(text));
}
window.clawNative = {
  onSpeech: ({ text, final }) => transcript(text, final),
  onSpeaking: (on) => { if (on) voice.speaking = true; else setTimeout(() => (voice.speaking = false), 300); },
  onState: (s) => setPill('#st-mic', s === 'on' ? 'on' : s === 'denied' ? 'bad' : null),
  command: (c) => command(c),
};
export function hush() { if (NATIVE) post({ type: 'hush' }); else speechSynthesis.cancel(); }

export function initVoice() {
  if (NATIVE) { post({ type: 'listen', on: true }); return; }
  if (!SR) { setPill('#st-mic', 'bad'); toast('No speech recognition in this browser — use Chrome. Hands and keyboard still work.'); return; }
  const rec = new SR();
  rec.continuous = true; rec.interimResults = true; rec.lang = navigator.language || 'en-US';
  rec.onstart = () => setPill('#st-mic', 'on');
  rec.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { setPill('#st-mic', 'bad'); voice.on = false; toast('Speech recognition was blocked'); } };
  rec.onend = () => { setPill('#st-mic', null); if (voice.on) setTimeout(() => { try { rec.start(); } catch {} }, 250); };
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) transcript(r[0].transcript, true); else interim += r[0].transcript;
    }
    if (interim) transcript(interim, false);
  };
  voice.on = true; try { rec.start(); } catch {}
}

let capT;
export function caption(text, live) {
  const c = $('#caption'); c.textContent = text; c.classList.toggle('armed', !!live);
  clearTimeout(capT); capT = setTimeout(() => { c.textContent = voice.armed ? 'Listening…' : ''; }, 3500);
}
export function arm(on, by) {
  voice.armed = on; voice.by = on ? by : null;
  $$('.panel[data-app=claude]').forEach((el) => el._panel.setListening?.(false));
  document.body.classList.toggle('talking', on);
  if (on) { if (focused?.app === 'claude') focused.setListening(true); caption('Listening…', true); }
}
export function dictateInto(field, button) {
  voice.dictate = field; button?.classList.add('dictating');
  caption('Dictating — speak now', true);
  clearTimeout(voice.dictT); voice.dictT = setTimeout(() => { if (voice.dictate === field) { voice.dictate = null; button?.classList.remove('dictating'); caption('', false); } }, 12000);
}

function heard(text) {
  if (!text) return;
  if (voice.dictate) { // keyboard mic → type what you said
    const f = voice.dictate; voice.dictate = null;
    document.querySelectorAll('.dictating').forEach((b) => b.classList.remove('dictating'));
    const add = (f.value && !/\s$/.test(f.value) ? ' ' : '') + text;
    if (f.remote) f.insert(add);
    else if (f.isConnected) {
      const s = f.selectionStart ?? f.value.length, e = f.selectionEnd ?? s;
      f.setRangeText(add, s, e, 'end'); f.dispatchEvent(new Event('input', { bubbles: true })); f.focus();
    }
    return caption(text, true);
  }
  const woke = WAKE.test(text);
  if (A.looking() && !woke) { caption(text, true); if (!lookCommand(text.toLowerCase())) A.askLook(text); return; }
  if (!woke && !voice.armed) return caption(text, false);
  const cmd = text.replace(WAKE, '').trim();
  caption(cmd || 'Listening…', true);
  if (!cmd) return arm(true, 'wake'); // "Claw" alone → the next sentence is the command
  if (voice.by !== 'fist') arm(false);
  command(cmd);
}
function lookCommand(c) {
  if (/^(stop|close|exit|quit|end)( looking| look)?\.?$|^stop looking/.test(c)) { A.closeLook(); return true; }
  return false;
}

// ---------- command router: quick local actions first, everything else goes to Claude
export function command(cmd) {
  const c = cmd.toLowerCase().replace(/[.!?]+$/, '').trim();
  let m;
  if (!/^(go )?home$|launcher|apps|app drawer|menu/.test(c)) A.closeLauncher();
  if (/^(stop talking|be quiet|shut up|quiet|silence)$/.test(c)) return hush();
  if (/^(cancel|stop|stop that|never ?mind)$/.test(c)) { hush(); $$('.panel[data-app=claude]').forEach((el) => el._panel.cancel?.()); return; }
  if (/^(go )?home$|^(show |open )?(the )?(apps|app drawer|launcher|home screen|menu)$/.test(c)) return A.toggleLauncher();
  if (/^(show |open )?(the )?keyboard$/.test(c)) return showKeyboard();
  if (/^(open |show )?(the )?settings$/.test(c)) return A.openSettings();
  if (/^(hide|close) (the )?keyboard$/.test(c)) return hideKeyboard();
  if (NATIVE && /^(hide|go away|minimi[sz]e|hide claw|close claw|sleep)$/.test(c)) return post({ type: 'hide' });
  if (/^(light|bright) (mode|look|theme)$/.test(c)) return A.setTheme('light');
  if (/^(dark|glass) (mode|look|theme)$/.test(c)) return A.setTheme('glass');
  if (/^(replies|voice) (on|off)$|^(mute|unmute)( replies)?$/.test(c)) return setTts(/on|unmute/.test(c));

  // Look (camera vision)
  if (/^stop looking|^(close|exit) look$/.test(c)) return A.closeLook();
  if ((m = c.match(/^(?:look|look at this|start looking|open look)(?:[, ]+(.+))?$/))) return A.openLook(m[1] && cmd.slice(cmd.toLowerCase().indexOf(m[1])));
  if (/^(what('s| is| am i (looking at|holding|seeing))|what do you see|can you see|is this|are these|how does this look|read this|which|identify)\b/.test(c)
      && /\b(this|these|that|those|i'?m holding|looking at|you see|in front|here|my hand)\b/.test(c)) return A.openLook(cmd);

  // Media
  if ((m = c.match(/^play (.+?) on youtube$|^youtube (.+)$|^(?:search )?youtube (?:for )?(.+)$/))) {
    const q = m[1] || m[2] || m[3];
    return m[1] ? A.playOnYouTube(q) : A.openYouTube(q);
  }
  if (/^(play|resume)( (the )?video)?$/.test(c) && A.ytControl('play')) return;
  if (/^pause( (the )?video)?$/.test(c) && A.ytControl('pause')) return;
  if (/^(skip|go) (forward|ahead)|^forward$/.test(c) && A.ytControl('fwd')) return;
  if (/^(go )?back( 10 seconds)?$|^rewind$/.test(c) && A.ytControl('back')) return;
  if (/^(play|resume)( (some |the |my )?(music|songs?|spotify))?$/.test(c)) return A.openSpotify(), A.spotify('play'), toast('▶ Spotify');
  if (/^pause( (the )?(music|song|spotify))?$|^stop (the )?(music|song)$/.test(c)) return A.spotify('pause'), toast('❚❚ Spotify');
  if (/^(next|skip)( (the )?(song|track))?( please)?$/.test(c)) return A.spotify('next'), toast('⏭ Next song');
  if (/^(previous|last)( (song|track))?$|^go back a song$/.test(c)) return A.spotify('prev'), toast('⏮ Previous song');

  // Places, weather, notes, web
  if ((m = c.match(/^(?:where(?:'s| is)|show (?:me )?(.+?) on (?:the |a )?map|map of|find (.+?) on (?:the )?map|take me to|navigate to)\s*(.*)$/)) && (m[1] || m[2] || m[3])) return A.openMaps(m[1] || m[2] || m[3]);
  if ((m = c.match(/^(?:what(?:'s| is) the )?weather(?: like)?(?: (?:in|at|for) (.+?))?(?: today| now| tomorrow)?$/))) {
    const p = A.openWeather(m[1]); setTimeout(() => p.summary && speak(p.summary), 2500); return;
  }
  if ((m = c.match(/^(?:take a note|make a note|note down|write down|new note)[,:]?\s*(?:that\s+)?(.*)$/))) return A.openNotes(m[1] ? cmd.slice(cmd.length - m[1].length) : undefined);
  if ((m = c.match(/^(?:go to|open|visit) ((?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+\S*)$/))) return A.openBrowser(m[1]);
  if ((m = c.match(/^(?:search(?: the web)? for|google|look up|search) (.+)$/))) return A.openBrowser(m[1]);

  // Apps and panels
  if ((m = c.match(/^(?:open|show|launch|start)(?: the| my)? (claude|look|youtube|browser|chrome|web|maps?|notes?|weather|spotify|music|keyboard|app (?:directory|store)|apps? store)(?: app)?$/))) {
    const k = { chrome: 'browser', web: 'browser', map: 'maps', note: 'notes', music: 'spotify', 'app directory': 'directory', 'app store': 'directory', 'apps store': 'directory' }[m[1]] || m[1];
    return A.openApp(k);
  }
  if ((m = c.match(/^(?:open|show|launch|start)(?: the| my)? (.+?)(?: app)?$/)) && X.findAppByName(m[1])) return A.openApp(X.findAppByName(m[1]));
  if ((m = c.match(/^(?:set (?:a )?timer for|timer for|start (?:a )?)\s*(\d+) ?(?:min|minute|minutes)(?: timer)?$/))) return X.startTimer(+m[1]);
  if ((m = c.match(/^(?:define|what does (.+?) mean|meaning of)\s*(.*)$/)) && (m[1] || m[2])) return X.define(m[1] || m[2]);
  if (/^(make (it|this) )?(bigger|larger)$|^zoom in$/.test(c) && focused) { focused.s = Math.min(2.2, focused.s * 1.2); return layout(focused); }
  if (/^(make (it|this) )?smaller$|^zoom out$/.test(c) && focused) { focused.s = Math.max(0.4, focused.s / 1.2); return layout(focused); }
  if (/^(send (it|this) (back|behind( me)?)|put (it|this) behind me)$/.test(c) && focused) return setDepth(focused, true);
  if (/^(bring (it|this) (forward|to (the )?front|back( to (the )?front)?))$/.test(c)) { const b = [...panels].reverse().find((q) => q.back); return b && setDepth(b, false); }
  if (/^shuffle( on| off)?$/.test(c)) return A.spotify('shuffle');
  if ((m = c.match(/^(?:set )?volume (?:to )?(\d+)(?: percent)?$/))) return A.spotify('volume', +m[1]);
  if (/^volume up$|^louder$/.test(c)) return A.spotify('status').then((r) => r && A.spotify('volume', (r.volume || 50) + 15));
  if (/^volume down$|^quieter$/.test(c)) return A.spotify('status').then((r) => r && A.spotify('volume', (r.volume || 50) - 15));
  if ((m = c.match(/^play (.+?) (?:playlist )?on spotify$|^play (?:the )?(.+?) playlist$/))) {
    const want = (m[1] || m[2]).replace(/ playlist$/, '');
    const hit = A.PLAYLISTS.find(([n]) => n.toLowerCase().includes(want));
    if (hit) { A.openSpotify(); A.spotify('playuri', hit[1]); return toast(`▶ ${hit[0]}`); }
  }
  if (/^(new|open( a)?( new)?) (claude|chat|window|panel|claude window)$/.test(c)) return A.newClaude();
  if (/^close (all|everything|all (windows|panels|apps))$/.test(c)) return [...panels].forEach((p) => closePanel(p));
  if (/^close( (this|that|it|the|window|panel|app|this window|this panel|that window))*$/.test(c)) return focused && closePanel(focused);
  if ((m = cmd.match(/^(?:in )?(?:a )?new (?:window|panel|chat),?\s+(.+)/i))) return A.newClaude(m[1]);

  A.claudeTarget().ask(cmd);
}

// ---------- spoken replies
export function setTts(on) { voice.tts = on; $('#tts-toggle').classList.toggle('off', !on); if (!on) hush(); }
export function speak(text, force = false) {
  if (!voice.tts && !force) return;
  let t = plain(text).replace(/\s+/g, ' ').trim();
  t = (t.match(/[^.!?]+[.!?]+/g) || [t]).slice(0, 2).join(' ').slice(0, 280);
  if (NATIVE) return post({ type: 'speak', text: t });
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(t);
  u.rate = 1.05; u.voice = speechSynthesis.getVoices().find((v) => /Daniel|Samantha|Google UK English Male/.test(v.name)) || null;
  u.onstart = () => (voice.speaking = true); u.onend = u.onerror = () => setTimeout(() => (voice.speaking = false), 300);
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

// ---------- waveform under the caption
let waveCtx = null, waving = false;
export function initWave(stream) {
  waveCtx?.close(); const ctx = (waveCtx = new AudioContext()), an = ctx.createAnalyser(); an.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(an);
  const data = new Uint8Array(an.fftSize), cv = $('#wave'), g = cv.getContext('2d');
  let level = 0, ph = 0;
  if (waving) return; waving = true;
  (function draw() {
    requestAnimationFrame(draw);
    an.getByteTimeDomainData(data);
    let s = 0; for (const v of data) s += ((v - 128) / 128) ** 2;
    level += (Math.min(1, Math.sqrt(s / data.length) * 6) - level) * 0.2; ph += 0.07;
    g.clearRect(0, 0, cv.width, cv.height);
    const hot = voice.armed || voice.dictate || A.looking();
    for (const [col, k, off] of [['rgba(255,255,255,.95)', 1, 0], ['rgba(147,197,253,.75)', 0.7, 1.7], [hot ? 'rgba(217,119,87,.8)' : 'rgba(196,181,253,.6)', 0.5, 3.1]]) {
      g.beginPath(); g.strokeStyle = col; g.lineWidth = 1.6; g.shadowColor = col; g.shadowBlur = 8;
      for (let x = 0; x <= cv.width; x += 3) {
        const u = x / cv.width, env = Math.sin(Math.PI * u) ** 2;
        const y = cv.height / 2 + Math.sin(u * 14 + ph * (1 + off * 0.2) + off) * env * (3 + level * 24) * k * (hot ? 1.4 : 1);
        x ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
    }
  })();
}
