// Claw — boot + wiring.
import { $, toast, setPill, onDepthChange } from './ui.js';
import { setPersonLayer } from './person.js';
import { initHands, simulate, setHandHooks, setDirect } from './hands.js';
import { initKeyboard, keyboardFor, toggleKeyboard } from './keyboard.js';
import * as A from './apps.js';
import * as V from './voice.js';

const cam = $('#cam');
A.initApps({ setDirect, speak: V.speak, keyboard: toggleKeyboard, onLook: (on) => V.caption(on ? 'Look is on — just ask' : '', on) });
initKeyboard({ onDictate: (f) => V.dictateInto(f), onToast: toast });

// Palm menu: round buttons that ride on your open palm (Quest-style hand menu).
const pm = document.createElement('div'); pm.id = 'palmmenu';
pm.innerHTML = '<button data-pm="home" title="Apps">⌂</button><button data-pm="talk" title="Talk">🎙</button><button data-pm="kbd" title="Keyboard">⌨</button><button data-pm="look" title="Look">👁</button>';
document.body.append(pm);
let pmOwner = null, pmAt = [0, 0];
pm.onclick = (e) => {
  const a = e.target.closest('[data-pm]')?.dataset.pm; if (!a) return;
  if (a === 'home') A.toggleLauncher(pmAt[0], pmAt[1] - 40);
  else if (a === 'talk') V.arm(!V.voice.armed, 'button');
  else if (a === 'kbd') toggleKeyboard();
  else if (a === 'look') A.openLook();
};
const handHooks = {
  palmMenu: (id, show, x, y) => {
    if (show) { if (pmOwner && pmOwner !== id) return; pmOwner = id; pmAt = [x, y]; pm.classList.add('on'); pm.style.transform = `translate3d(${x}px, ${y}px, 400px)`; }
    else if (pmOwner === id) { pmOwner = null; pm.classList.remove('on'); }
  },
  onPalm: (x, y) => A.openLauncher(x, y - 40),
  onTalk: (on) => { if (on) V.arm(true, 'fist'); else setTimeout(() => V.voice.by === 'fist' && V.arm(false), 1600); },
  onField: (el) => keyboardFor(el),
  onDrawWindow: (r) => A.newWindowAt(r),
};
// Panels behind you need the person cut-out; it runs only while one is back there.
onDepthChange((anyBack) => setPersonLayer(anyBack, cam).catch((e) => { console.error(e); toast('Could not load the person cut-out'); }));
setHandHooks(handHooks);

// System bar
$('#sys-home').onclick = () => A.toggleLauncher();
$('#sys-kbd').onclick = () => toggleKeyboard();
$('#sys-talk').onclick = () => V.arm(!V.voice.armed, 'button');
$('#tts-toggle').onclick = () => V.setTts(!V.voice.tts);
$('#look-close').onclick = () => A.closeLook();

// Space = push-to-talk, Esc = hush, ` = launcher
addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea')) return;
  if (e.code === 'Space' && !e.repeat) { e.preventDefault(); V.arm(true, 'space'); }
  if (e.code === 'Escape') V.hush();
  if (e.key === '`') A.toggleLauncher();
});
addEventListener('keyup', (e) => { if (e.code === 'Space' && V.voice.by === 'space') setTimeout(() => V.voice.by === 'space' && V.arm(false), 1800); });

// Camera + mic. In the Mac app they switch off while Claw is hidden.
let stream = null;
async function camOn() {
  stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720, facingMode: 'user' }, audio: true });
  cam.srcObject = new MediaStream(stream.getVideoTracks());
  V.initWave(new MediaStream(stream.getAudioTracks()));
}
Object.assign(window.clawNative, {
  sleep: () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; },
  wake: () => { if (!stream && $('#start').classList.contains('gone')) camOn().catch(console.error); },
});

$('#start-btn').onclick = async () => {
  const btn = $('#start-btn'); btn.disabled = true; btn.textContent = 'Starting camera…';
  try {
    await camOn();
    $('#start').classList.add('gone');
    V.initVoice();
    setPill('#st-ai', 'on');
    toast('Loading hand tracking…');
    A.openLauncher();
    await initHands(cam, handHooks);
    toast('Ready — raise a hand. Open palm = Home, fist = talk.');
  } catch (e) {
    console.error(e);
    btn.disabled = false; btn.textContent = 'Start Claw';
    alert(`Claw could not start: ${e.message || e}`);
  }
};

// In the Mac app the permissions are the app's own, so start straight away.
if (V.isNative) { $('#start-btn').textContent = 'Starting…'; setTimeout(() => $('#start-btn').click(), 300); }

// The Claude app's 🎙 button: dictate into its composer.
addEventListener('claw-dictate', (e) => V.dictateInto(e.detail.field || e.detail, e.detail.button));

// Console / test access.
window.claw = { command: V.command, open: A.openApp, simulate, ...A };
