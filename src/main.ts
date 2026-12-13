import * as THREE from 'three';
import { Client, type Room } from '@colyseus/sdk';
import { Renderer3D } from './render.ts';
import { loadModels, makeModel, type ModelName } from './models.ts';
import { startMiraclePreviews } from './gallery.ts';
import { Input, IS_TOUCH, AIM_DEAD } from './input.ts';
// @ts-ignore plain JS module (Web Audio synth)
import { initAudio, sfx, setMuted, isMuted, setMusicLevel } from './audio.js';
import { MIRACLES, PLAYER, PLAYER_COLORS, EXTRACT_SECONDS, ENEMY_NAMES, ENEMY_INFO, MIRACLE_INFO, ENEMY, MiracleKind, FLASK, MAPS, LENGTHS, DIFFICULTIES, TUTORIAL_STEPS, WEAPONS, WeaponKind, PICKUP, THROW, type Dir } from '../shared/constants.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const show = (id: string, on: boolean) => $(id).classList.toggle('hidden', !on);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const ARROW: Record<Dir, string> = { U: '▲', D: '▼', L: '◀', R: '▶' };

document.body.classList.toggle('touch', IS_TOUCH);

const client = new Client(import.meta.env.DEV ? `${location.origin}/colyseus` : location.origin);
const render = new Renderer3D($<HTMLCanvasElement>('c'));
const input = new Input();
let room: Room<any> | null = null;
let myId = '';
const EMPTY = { phase: 'lobby', map: 0, t: 0, stage: 0, extract: 0, players: new Map(), enemies: new Map(), props: new Map(), shots: new Map(), miracles: new Map(), objectives: new Map() };
(window as any).__game = { get room() { return room; }, render, input };

// ------------------------------------------------------------------ landing
let color = localStorage.getItem('ha_color') || PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)];
const nameEl = $<HTMLInputElement>('name');
nameEl.value = localStorage.getItem('ha_name') || '';
const codeEl = $<HTMLInputElement>('code');
const urlCode = new URLSearchParams(location.search).get('code');
if (urlCode) codeEl.value = urlCode.toUpperCase().slice(0, 4);

function drawSwatches() {
  $('colors').innerHTML = '';
  for (const c of PLAYER_COLORS) {
    const b = document.createElement('button');
    b.style.background = c; b.className = c === color ? 'on' : ''; b.setAttribute('aria-label', 'colour ' + c);
    b.onclick = () => { color = c; localStorage.setItem('ha_color', c); drawSwatches(); sfx.ui(); };
    $('colors').appendChild(b);
  }
}
drawSwatches();

const profile = () => {
  const name = nameEl.value.trim() || 'Ascender';
  localStorage.setItem('ha_name', name);
  return { name, color };
};

interface RoomInfo { roomId: string; code: string; host: string; phase: string; players: number; max: number; locked: boolean }
let roomList: RoomInfo[] = [];
async function refreshRooms() {
  if (room) return;
  try {
    roomList = await (await fetch('/api/rooms')).json();
    const el = $('rooms');
    if (!roomList.length) { el.innerHTML = '<div class="empty">No open lobbies. Be the first to ascend.</div>'; return; }
    el.innerHTML = '';
    for (const r of roomList) {
      const b = document.createElement('button');
      const open = r.phase === 'lobby' && r.players < r.max;
      b.className = 'room'; b.disabled = !open;
      b.innerHTML = `<span><b>${esc(r.code)}</b> &nbsp;${esc(r.host || '…')}'s squad</span><span>${open ? `${r.players}/${r.max}` : r.phase === 'lobby' ? 'full' : 'in mission'}</span>`;
      b.onclick = () => join(r.roomId);
      el.appendChild(b);
    }
  } catch { /* server not up yet */ }
}
setInterval(refreshRooms, 2000);

function landErr(msg: string) { $('landErr').textContent = msg; }

let joining = false;
function setJoining(on: boolean) {
  joining = on;
  for (const id of ['create', 'join']) $(id).classList.toggle('busy', on);
  $('create').textContent = on ? 'Ascending to lobby…' : 'Create Lobby';
}
/** Rejects if the join has not completed in time; a late-arriving room is closed so no ghost lobby lingers. */
function withTimeout(p: Promise<Room<any>>, ms: number): Promise<Room<any>> {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => { done = true; reject(new Error('timeout')); }, ms);
    p.then((r) => { if (done) r.leave(); else { done = true; clearTimeout(timer); resolve(r); } },
      (e) => { if (!done) { done = true; clearTimeout(timer); reject(e); } });
  });
}

async function enter(make: () => Promise<Room<any>>) {
  if (joining || room) return;
  landErr('');
  initAudio();
  setJoining(true);
  if (IS_TOUCH) goFullscreen();
  try {
    let r: Room<any>;
    try { r = await withTimeout(make(), 7000); }
    catch (e: any) {
      if (e?.message !== 'timeout') throw e;
      landErr('Still connecting… retrying.');
      r = await withTimeout(make(), 9000);   // one automatic retry
      landErr('');
    }
    room = r; myId = r.sessionId;
    if ((r as any).reconnection) { (r as any).reconnection.maxRetries = 60; (r as any).reconnection.minUptime = 1000; }   // keep trying for the whole 3-minute seat hold
    r.onMessage('fx', onFx);
    r.onMessage('toast', (m: string) => toast(m));
    r.onLeave(() => {
      if (room !== r) return;
      const code = r.state?.code ?? '', wasPractice = !!r.state?.tutorial && soloPractice;
      room = null; lastPhase = ''; setScreen('landing'); refreshRooms();
      if (leftOnPurpose || wasPractice || !code) landErr('');
      else { codeEl.value = code; landErr(`Disconnected. Tap Join to return to lobby ${code}.`); }
      leftOnPurpose = false;
    });
    r.onError((_c: number, m?: string) => console.warn('room error', m));
    (r as any).onDrop?.(() => toast('Connection lost — reconnecting…', 'red'));
    (r as any).onReconnect?.(() => toast('Reconnected'));
    history.replaceState(null, '', location.pathname);
  } catch (e: any) {
    landErr(e?.message === 'timeout' ? 'Could not reach the server. Check your connection and try again.'
      : e?.message?.includes('locked') || e?.message?.includes('full') ? 'That lobby is full or already in a mission.' : 'Could not join: ' + (e?.message ?? e));
  } finally { setJoining(false); }
}
let soloPractice = false, leftOnPurpose = false;
$('practice').onclick = () => { soloPractice = true; enter(() => client.create('heaven', { ...profile(), practice: true })).then(() => { if (!room) soloPractice = false; }); };
const join = (roomId: string) => enter(() => client.joinById(roomId, profile()));
$('create').onclick = () => { soloPractice = false; return enter(() => client.create('heaven', profile())); };
$('join').onclick = async () => {
  const code = codeEl.value.trim().toUpperCase();
  if (code.length !== 4) return landErr('Enter a 4-letter lobby code.');
  await refreshRooms();
  const r = roomList.find((x) => x.code === code);
  if (!r) return landErr(`No lobby with code ${code}.`);
  join(r.roomId);
};
codeEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('join').click(); });
nameEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameEl.blur(); });

// ------------------------------------------------------------------ lobby
$('leave').onclick = () => { const r = room; room = null; r?.leave(); lastPhase = ''; setScreen('landing'); refreshRooms(); };
$('ready').onclick = () => { const me = room?.state.players.get(myId); room?.send('ready', !me?.ready); sfx.ui(); };
$('ascend').onclick = () => { room?.send('start'); sfx.ui(); };
$('train').onclick = () => { room?.send('start', { tutorial: true }); sfx.ui(); };
$('tutSkip').onclick = () => { room?.send('tskip'); sfx.ui(); };
$('tutEnd').onclick = () => { room?.send('lobby'); sfx.ui(); };

// ---- Training Grounds: one line of instruction per step, worded for the device in hand
const TUT: Record<(typeof TUTORIAL_STEPS)[number], { title: string; touch: string; desk: string }> = {
  move: { title: 'Move', touch: 'Drag the <b>left stick</b> and walk into the green ring.', desk: 'Use <b>W A S D</b> to walk into the green ring.' },
  dive: { title: 'Dive', touch: 'Tap <b>Dive</b> twice. It launches you where you are moving — great for dodging, terrible near edges.', desk: 'Press <b>Space</b> twice. It launches you where you are moving — great for dodging, terrible near edges.' },
  shoot: { title: 'Aim and fire', touch: 'Hold the <b>right stick</b> toward the cherubs: it aims and fires for as long as you hold it. It reloads itself when the magazine runs dry.', desk: 'Aim with the <b>mouse</b> and hold the <b>left button</b> to shoot the cherubs. <b>R</b> reloads.' },
  flask: { title: 'Ambrosia Flask', touch: 'You are hurt. Tap <b>Flask</b> to heal to full at once. In a mission the next flask then takes a few seconds to be ready.', desk: 'You are hurt. Press <b>Q</b> to heal to full at once. In a mission the next flask then takes a few seconds to be ready.' },
  wrath: { title: 'Miracle: Wrath Bomb', touch: 'Tap <b>Miracle</b> and tap <b>◀ ▶ ◀</b>. Then drag on the right side to move the ring onto the cherubs, and let go to throw.', desk: 'Point at the cherubs, hold <b>Shift</b> and tap <b>◀ ▶ ◀</b> (arrows or A D A).' },
  shock: { title: 'Miracle: Holy Shockwave', touch: 'Cherubs all over you! Tap <b>Miracle</b> and tap <b>▼ ▼</b>. No aiming: it goes off around you and flings them away without hurting you.', desk: 'Cherubs all over you! Hold <b>Shift</b> and tap <b>▼ ▼</b>. No aiming: it goes off around you and flings them away without hurting you.' },
  smite: { title: 'Miracle: Smite Beam', touch: 'Tap <b>Miracle</b>, dial <b>▲ ▶ ▼ ▼</b>, drag the ring onto the golem and let go. Then get out of the red circle!', desk: 'Point at the golem, hold <b>Shift</b>, dial <b>▲ ▶ ▼ ▼</b>, then get out of the red circle!' },
  dome: { title: 'Miracle: Sanctuary Dome', touch: 'The seraphim are spitting orbs. Dial <b>▼ ◀ ▲ ▶</b>, drop it close to yourself and stand inside the dome.', desk: 'The seraphim are spitting orbs. Hold <b>Shift</b>, dial <b>▼ ◀ ▲ ▶</b> near yourself and stand inside the dome.' },
  bell: { title: 'Miracle: Resurrection Bell', touch: 'Dial <b>▶ ▶ ▶</b> and place it. The bell revives fallen teammates and crushes whatever is under it — try the cherubs.', desk: 'Hold <b>Shift</b> and dial <b>▶ ▶ ▶</b>. The bell revives fallen teammates and crushes whatever is under it — try the cherubs.' },
  beacon: { title: 'Ascension Beacon', touch: 'Stand in the blue ring until the beacon lights. In a mission, enemies inside the ring stall it.', desk: 'Stand in the blue ring until the beacon lights. In a mission, enemies inside the ring stall it.' },
  free: { title: 'Free practice', touch: 'Training complete! Small waves keep coming and nobody can die here. Tap <b>End training</b> when ready.', desk: 'Training complete! Small waves keep coming and nobody can die here. Click <b>End training</b> when ready.' },
};
let lastTut = -2;
function drawTutorial(st: any) {
  const on = !!st.tutorial;
  const key = on ? st.tstep : -1;
  if (key === lastTut) return;
  lastTut = key;
  show('tut', on); $('topmid').classList.toggle('training', on); document.body.classList.toggle('training', on);
  show('mercies', !on);
  if (!on) return;
  const step = TUT[TUTORIAL_STEPS[st.tstep]];
  $('tutHint').innerHTML = `<small>Training ${st.tstep + 1}/${TUTORIAL_STEPS.length} · ${step.title}</small>${IS_TOUCH ? step.touch : step.desk}`;
  show('tutSkip', st.tstep < TUTORIAL_STEPS.length - 1);
}
$('toLobby').onclick = () => { room?.send('lobby'); sfx.ui(); };
$('mute').onclick = () => { initAudio(); setMuted(!isMuted()); $('mute').classList.toggle('off', isMuted()); };
// ---- invite link: works on plain http too (the async clipboard API needs https)
async function copyText(text: string): Promise<boolean> {
  try { if (navigator.clipboard && isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch { /* fall through */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-999px;top:0;opacity:0';
  document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}
async function invite() {
  const code = room?.state.code; if (!code) return;
  const url = `${location.origin}/?code=${code}`;
  const btn = $('share');
  const flash = (msg: string) => { btn.textContent = msg; btn.classList.add('on'); setTimeout(() => { btn.textContent = 'Copy invite'; btn.classList.remove('on'); }, 1800); };
  if (IS_TOUCH && navigator.share) {
    try { await navigator.share({ title: 'Heavenascenders', text: `Join my lobby ${code}`, url }); return; } catch { /* cancelled or unsupported: copy instead */ }
  }
  if (await copyText(url)) { flash('Copied ✓'); toast('Invite link copied'); sfx.ui(); }
  else { flash(code); toast(`Share this code: ${code}`); }
}
$('lobbyCode').onclick = invite;
$('share').onclick = invite;

// ---- full screen: a button, plus automatic re-entry on the first tap after coming back.
// iPad Safari only has the webkit-prefixed API before iPadOS 16.4. iPhone has none at all:
// there the only way out of the browser bars is a Home Screen web app, so the button explains that.
const docEl = document.documentElement as any, doc = document as any;
const fsElement = () => document.fullscreenElement ?? doc.webkitFullscreenElement;
const fsRequest = docEl.requestFullscreen ? () => docEl.requestFullscreen({ navigationUI: 'hide' })
  : docEl.webkitRequestFullscreen ? () => docEl.webkitRequestFullscreen() : null;
const fsExit = () => (document.exitFullscreen ? document.exitFullscreen() : doc.webkitExitFullscreen?.());
const IS_IPHONE = /iPhone|iPod/.test(navigator.userAgent);
const STANDALONE = (navigator as any).standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
let wantFs = false;
function goFullscreen() {
  wantFs = true;
  if (fsElement() || !fsRequest) return;
  Promise.resolve(fsRequest())
    .then(() => (window.screen.orientation as any)?.lock?.('landscape')).catch(() => {});
}
$('fsBtn').onclick = (e) => {
  e.stopPropagation();
  if (!fsRequest) { toast('For full screen on iPhone: tap Share, then Add to Home Screen, and start the game from the new icon.', '', 7000); return; }
  if (fsElement()) { wantFs = false; Promise.resolve(fsExit()).catch(() => {}); } else goFullscreen();
};
if (!fsRequest && (!IS_IPHONE || STANDALONE)) $('fsBtn').classList.add('hidden');
document.addEventListener('pointerdown', (e) => {
  if (wantFs && IS_TOUCH && !fsElement() && !(e.target as HTMLElement).closest?.('#fsBtn')) goFullscreen();
}, true);

// ---- how to play: one overlay, reachable from every screen
$('helpMir').innerHTML = MIRACLES.map((m) => `<tr><td>${m.name}</td><td>${m.combo.map((d) => ARROW[d]).join('')}</td><td>${m.blurb}</td></tr>`).join('');
// Leaving from the menu takes two taps, so a stray touch mid-fight cannot throw you out.
let quitArmed = 0;
function drawQuit() {
  const st = room?.state, armed = Date.now() < quitArmed;
  show('quitBtn', !!room);
  $('quitBtn').textContent = armed ? 'Tap again to leave' : st?.phase === 'lobby' ? 'Leave lobby' : st?.tutorial ? 'Leave training' : 'Leave mission';
  $('quitBtn').classList.toggle('armed', armed);
}
$('quitBtn').onclick = () => {
  if (Date.now() < quitArmed) { quitArmed = 0; soloPractice = false; show('help', false); $('leave').click(); return; }
  quitArmed = Date.now() + 3000; drawQuit(); setTimeout(drawQuit, 3050); sfx.ui();
};
addEventListener('keydown', (e) => { if (e.code === 'Escape') $('helpBtn').click(); });
const mirsVisible = () => !$('help').classList.contains('hidden') && !$('helpMirs').classList.contains('hidden');
$('helpBtn').onclick = () => { show('help', $('help').classList.contains('hidden')); quitArmed = 0; drawQuit(); sfx.ui(); if (mirsVisible()) startMiraclePreviews($('helpMirs'), mirsVisible); };
$('helpClose').onclick = () => show('help', false);

// ---- enemy gallery: portraits are rendered once from the real models, on first open
let foesBuilt = false;
function portrait(name: ModelName, r: THREE.WebGLRenderer, glow?: string): string {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8fa6c8, 1.5));
  const sun = new THREE.DirectionalLight(0xfff2d6, 2.2); sun.position.set(3, 6, 5); scene.add(sun);
  const m = makeModel(name, glow ? { glow } : undefined); m.rotation.y = -0.55; scene.add(m);
  const box = new THREE.Box3().setFromObject(m), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const rad = Math.max(size.x, size.y, size.z) * 0.62;
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  const dist = rad / Math.tan((15 * Math.PI) / 180);
  cam.position.set(c.x, c.y + dist * 0.32, c.z + dist); cam.lookAt(c);
  r.render(scene, cam);
  return r.domElement.toDataURL('image/png');
}
function buildFoes() {
  if (foesBuilt) return;
  foesBuilt = true;
  let r: THREE.WebGLRenderer | null = null;
  try { r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); r.setSize(256, 256, false); r.setClearColor(0x000000, 0); } catch { r = null; }
  const maxHp = Math.max(...ENEMY.map((e) => e.hp)), maxSp = Math.max(...ENEMY.map((e) => e.speed));
  $('helpFoes').innerHTML = ENEMY_INFO.map((f, i) => {
    let img = '';
    try { if (r) img = `<img alt="" src="${portrait(f.model as ModelName, r)}"/>`; } catch { /* portrait is optional */ }
    const e = ENEMY[i];
    return `<div class="foe"><div class="foepic">${img}</div><div class="foetxt">
      <div class="foehead"><b>${ENEMY_NAMES[i]}</b><span class="role">${f.role}</span><span class="threat" title="Threat">${'◆'.repeat(f.threat)}<i>${'◆'.repeat(4 - f.threat)}</i></span></div>
      <div class="foestats"><span>Health ${e.hp}<u><s style="width:${Math.max(4, (e.hp / maxHp) * 100)}%"></s></u></span><span>Speed<u><s style="width:${(e.speed / maxSp) * 100}%"></s></u></span></div>
      <p>${f.does}</p><p class="tip"><b>Counter:</b> ${f.tip}</p></div></div>`;
  }).join('');
  $('helpMirs').innerHTML = MIRACLE_INFO.map((f, i) => {
    const m = MIRACLES[i];
    return `<div class="foe mir"><div class="foepic live" style="background: radial-gradient(circle at 50% 40%, #fff, ${m.color})"><canvas data-miracle="${i}"></canvas></div><div class="foetxt">
      <div class="foehead"><b>${m.name}</b><span class="role">${f.role}</span><span class="combo">${m.combo.map((d) => ARROW[d]).join('')}</span></div>
      <div class="foestats"><span class="plain">Cooldown ${m.cooldown}s</span><span class="plain">Radius ${m.radius} m</span>${f.dmg ? `<span class="plain">Damage ${f.dmg}</span>` : m.duration ? `<span class="plain">Lasts ${m.duration}s</span>` : ''}</div>
      <p>${f.does}</p><p class="tip"><b>Use it:</b> ${f.tip}</p></div></div>`;
  }).join('') + `<p class="galnote">Thrown Miracles land where the ring shows and stick there, flying over blocks and pillars. Their blasts hurt teammates as much as enemies. Only the Holy Shockwave is safe for friends.</p>`;
  r?.dispose();
}
$('helpTabs').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
  const tab = (b as HTMLElement).dataset.tab;
  $('helpTabs').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  if (tab !== 'how') buildFoes();
  show('helpFoes', tab === 'foes'); show('helpMirs', tab === 'mirs'); show('helpHow', tab === 'how'); sfx.ui();
  if (tab === 'mirs') startMiraclePreviews($('helpMirs'), mirsVisible);
}));
$('help').addEventListener('pointerdown', (e) => { if (e.target === $('help')) show('help', false); });

// ---- host mission options
$('mapSeg').insertAdjacentHTML('beforeend', MAPS.map((m) => `<button>${m.name.replace(/^The /, '')}</button>`).join(''));
for (const seg of document.querySelectorAll<HTMLElement>('#opts .seg')) {
  [...seg.children].forEach((b, i) => (b as HTMLElement).onclick = () => {
    if (room?.state.hostId !== myId) return;
    room.send('opts', { [seg.dataset.opt!]: i }); sfx.ui();
  });
}

let lobbyKey = '';
function drawLobby(st: any) {
  const parts: string[] = [];
  st.players.forEach((p: any, id: string) => parts.push(`${id}|${p.name}|${p.color}|${p.ready}`));
  const key = parts.join(';') + st.hostId + st.code + st.length + st.difficulty + st.mapPick;
  if (key === lobbyKey) return;
  lobbyKey = key;
  $('lobbyCode').textContent = st.code;
  let html = '', n = 0, allReady = true;
  st.players.forEach((p: any, id: string) => {
    n++;
    const host = id === st.hostId;
    if (!host && !p.ready) allReady = false;
    html += `<div class="slot full"><div class="halo" style="border-color:${esc(p.color)}"></div><div class="nm">${esc(p.name)}${id === myId ? ' (you)' : ''}</div><div class="st ${host ? 'h' : p.ready ? 'r' : ''}">${host ? '★ Host' : p.ready ? 'Ready' : 'Not ready'}</div></div>`;
  });
  for (let i = n; i < 4; i++) html += '<div class="slot">Awaiting<br/>Ascender…</div>';
  $('slots').innerHTML = html;
  const amHost = st.hostId === myId;
  const me = st.players.get(myId);
  for (const seg of document.querySelectorAll<HTMLElement>('#opts .seg')) {
    const val = st[seg.dataset.opt!];
    seg.classList.toggle('ro', !amHost);
    [...seg.children].forEach((b, i) => b.classList.toggle('on', i === val));
  }
  const len = LENGTHS[st.length] ?? LENGTHS[1], dif = DIFFICULTIES[st.difficulty] ?? DIFFICULTIES[1];
  show('ascend', amHost); show('ready', !amHost); show('train', amHost);
  $('ready').textContent = me?.ready ? 'Ready ✓' : 'Ready up';
  $('ready').classList.toggle('on', !!me?.ready);
  $<HTMLButtonElement>('ascend').disabled = !allReady; $<HTMLButtonElement>('train').disabled = !allReady;
  $('lobbyHint').textContent = amHost
    ? (allReady ? `${n === 1 ? 'Solo ascension (fewer foes).' : n + ' Ascenders assembled.'} ${len.beacons} beacons, ${dif.name.toLowerCase()} resistance.` : 'Waiting for everyone to ready up…')
    : `Waiting for the host to Ascend… (${len.name}, ${dif.name}, ${MAPS[st.mapPick - 1]?.name ?? 'random map'})`;
}

// ------------------------------------------------------------------ HUD
const mirEls: { el: HTMLElement; arrows: HTMLElement[]; cd: HTMLElement }[] = [];
for (const m of MIRACLES) {
  const el = document.createElement('div'); el.className = 'mir';
  el.innerHTML = `<div class="n" style="color:${m.kind === MiracleKind.Smite ? '#b07a00' : '#1b2a4a'}">${m.name}</div><div class="a">${m.combo.map((d) => `<u>${ARROW[d]}</u>`).join('')}</div><div class="cd hidden"></div>`;
  $('miracles').appendChild(el);
  mirEls.push({ el, arrows: [...el.querySelectorAll('u')] as HTMLElement[], cd: el.querySelector('.cd') as HTMLElement });
}

function toast(msg: string, cls = '', ms = 2600) {
  const el = document.createElement('div'); el.className = 'toast ' + cls; el.textContent = msg;
  el.style.animationDuration = ms + 'ms';
  const box = $('toasts'); box.appendChild(el);
  while (box.children.length > 3) box.firstChild!.remove();
  setTimeout(() => el.remove(), ms);
}

let combo: Dir[] = [];
function drawCombo() {
  const s = combo.join('');
  mirEls.forEach((m, i) => {
    const def = MIRACLES[i];
    const match = def.combo.join('').startsWith(s);
    m.el.classList.toggle('dim', input.dialing && s.length > 0 && !match);
    m.el.classList.toggle('hot', input.dialing && s.length > 0 && match);
    m.arrows.forEach((a, j) => a.classList.toggle('on', input.dialing && match && j < s.length));
  });
  $('miracles').classList.toggle('dialing', input.dialing);
  $('padarrows').textContent = combo.map((d) => ARROW[d]).join('');
}
let pendingKind = -1;   // touch: dialed and waiting for the aiming drag
input.onDialChange = () => { combo = []; pendingKind = -1; drawCombo(); };
input.onThrow = () => {
  if (room && pendingKind >= 0) { const t = throwTarget(); room.send('miracle', [pendingKind, t.x, t.z]); }
  input.setDial(false);
};
input.onDir = (d) => {
  if (!room) return;
  combo.push(d);
  const s = combo.join('');
  const matches = MIRACLES.filter((m) => m.combo.join('').startsWith(s));
  if (!matches.length) {
    // a wrong direction is ignored, not punished: what you have dialed so far stays
    combo.pop(); sfx.deny();
    const pad = $('swipepad'); pad.classList.remove('buzz'); void pad.offsetWidth; pad.classList.add('buzz');
    drawCombo(); return;
  }
  sfx.comboKey(combo.length);
  const full = matches.find((m) => m.combo.length === combo.length);
  if (full) {
    const me = room.state.players.get(myId);
    const cd = me ? me['cd' + full.kind] - render.clock : 0;
    if (cd > 0) { toast(`${full.name} recharging (${Math.ceil(cd)}s)`); sfx.deny(); }
    else if (full.kind === MiracleKind.Shock) room.send('miracle', [full.kind, render.myPos.x, render.myPos.z]);
    else if (IS_TOUCH && !input.hasMouseAim) {
      // no cursor to aim with: the pad now places the miracle, and lifting the finger throws it
      combo = []; drawCombo();
      pendingKind = full.kind; $('aimName').textContent = full.name;
      input.startAim();
      return;
    }
    else {
      const t = miracleTarget();
      room.send('miracle', [full.kind, t.x, t.z]);
    }
    combo = [];
    if (IS_TOUCH) input.setDial(false);
  }
  drawCombo();
};
input.onDive = () => room?.send('dive');
input.onReload = () => room?.send('reload');
input.onFlask = () => room?.send('flask');
input.onFirstGesture = () => initAudio();

const aimPt = new THREE.Vector3();
let aimX = 0, aimZ = 1;
/** Where a miracle thrown at the cursor lands: the server clamps the range the same way. */
function miracleTarget() {
  if (input.hasMouseAim && render.screenToGround(input.mouseX, input.mouseY, aimPt)) {
    const dx = aimPt.x - render.myPos.x, dz = aimPt.z - render.myPos.z, d = Math.hypot(dx, dz);
    if (d < 0.01) return { x: render.myPos.x + aimX * THROW.min, z: render.myPos.z + aimZ * THROW.min };
    const k = Math.min(THROW.max, Math.max(THROW.min, d)) / d;
    return { x: render.myPos.x + dx * k, z: render.myPos.z + dz * k };
  }
  return { x: render.myPos.x + aimX * 10, z: render.myPos.z + aimZ * 10 };
}
/** Touch aiming: the drag's direction and length place the miracle. Without a drag it goes 8 m the way you face. */
function throwTarget() {
  const l = Math.hypot(input.throwX, input.throwZ);
  if (l < AIM_DEAD) return { x: render.myPos.x + aimX * 8, z: render.myPos.z + aimZ * 8 };
  const d = THROW.min + (THROW.max - THROW.min) * Math.min(1, l);
  return { x: render.myPos.x + (input.throwX / l) * d, z: render.myPos.z + (input.throwZ / l) * d };
}

let teamKey = '';
const markerEls: HTMLElement[] = [];
function marker(i: number, wx: number, wz: number, cls: string, glyph: string) {
  let el = markerEls[i];
  if (!el) { el = document.createElement('div'); $('markers').appendChild(el); markerEls[i] = el; }
  const p = render.project(wx, 1.5, wz);
  const m = 46, w = innerWidth, h = innerHeight;
  const inside = !p.behind && p.x > m && p.x < w - m && p.y > m + 44 && p.y < h - m;
  if (inside) { el.style.display = 'none'; return; }
  let dx = p.x - w / 2, dy = p.y - h / 2;
  if (p.behind) { dx = -dx; dy = -dy; }
  const sc = Math.min((w / 2 - m) / Math.abs(dx || 1), (h / 2 - m - 16) / Math.abs(dy || 1));
  el.className = 'mk ' + cls; el.style.display = '';
  el.style.left = w / 2 + dx * sc + 'px'; el.style.top = Math.max(96, h / 2 + dy * sc + 8) + 'px';
  el.innerHTML = `<b style="transform:rotate(${Math.atan2(dy, dx)}rad)">${glyph}</b>`;
}

let lastAmmo = -1, lastHp = -1, lastObj = '', lastWave = -1, lastMerc = -1, lastFlask = -1, hurtUntil = 0;
function drawHud(st: any) {
  const me = st.players.get(myId);
  if (!me) return;
  const now = render.clock;
  if (me.hp !== lastHp) {
    lastHp = me.hp;
    $('hpbar').style.width = (me.hp / PLAYER.hp) * 100 + '%';
    $('hpbar').classList.toggle('low', me.hp <= 35);
    $('hptext').textContent = String(me.hp);
  }
  const reloading = me.reloadUntil > now;
  // a picked-up weapon shows its seconds left where the magazine count normally is
  const wLeft = me.weapon ? Math.max(0, Math.ceil(me.weaponUntil - now)) : -1;
  const ammoKey = me.weapon ? 1000 + me.weapon * 100 + wLeft : me.ammo;
  if (ammoKey !== lastAmmo) {
    lastAmmo = ammoKey;
    $('ammoN').textContent = me.weapon ? wLeft + 's' : String(me.ammo);
    $('ammoOf').textContent = me.weapon ? ' ' + WEAPONS[me.weapon].name : '/' + PLAYER.mag;
    $('ammo').classList.toggle('empty', !me.weapon && me.ammo === 0);
    $('ammo').classList.toggle('special', !!me.weapon); $('ammo').classList.toggle('mg', me.weapon === WeaponKind.MachineGun);
  }
  ($('reloadbar').firstElementChild as HTMLElement).style.width = reloading ? Math.min(100, (1 - (me.reloadUntil - now) / PLAYER.reload) * 100) + '%' : '0%';
  if (me.flasks !== lastFlask) {
    lastFlask = me.flasks; $('flaskN').textContent = String(me.flasks);
  }
  // greyed out while there is none left or the last one is still wearing off; the bar fills as the next gets ready
  const flaskWait = me.flaskAt - now, flaskOff = me.flasks === 0 || flaskWait > 0;
  $('flask').classList.toggle('none', flaskOff); $('btnFlask').classList.toggle('none', flaskOff);
  ($('drinkbar').firstElementChild as HTMLElement).style.width = flaskWait > 0 && me.flasks > 0 ? Math.min(100, (1 - flaskWait / FLASK.cooldown) * 100) + '%' : '0%';
  $('vignette').style.opacity = performance.now() < hurtUntil ? '1' : me.alive && me.hp <= 30 ? '0.45' : '0';

  // objective
  let done = 0, total = 0, prog = 0;
  st.objectives.forEach((o: any) => { total++; if (o.active) done++; else prog = Math.max(prog, o.progress); });
  let obj: string, bar: number;
  drawTutorial(st);
  if (st.tutorial) { obj = `Training ${st.tstep + 1}/${TUTORIAL_STEPS.length}: ${TUT[TUTORIAL_STEPS[st.tstep]].title}`; bar = Math.max(prog, st.tstep / (TUTORIAL_STEPS.length - 1)); }
  else if (st.stage === 0) { obj = `Activate Ascension Beacons  ${done}/${total}`; bar = prog; }
  else { obj = `HOLD THE GOLDEN BEAM  ${Math.ceil((1 - st.extract) * EXTRACT_SECONDS)}s`; bar = st.extract; }
  if (obj !== lastObj) { lastObj = obj; $('objective').textContent = obj; }
  ($('objbar').firstElementChild as HTMLElement).style.width = bar * 100 + '%';
  if (st.wave !== lastWave) { lastWave = st.wave; $('wave').textContent = st.tutorial ? 'Training Grounds' : 'Wave ' + st.wave; }
  if (st.mercies !== lastMerc) { lastMerc = st.mercies; $('mercies').textContent = 'Mercies ' + ('✦'.repeat(st.mercies) || '—'); }

  // team
  const tp: string[] = [];
  st.players.forEach((p: any, id: string) => tp.push(`${id}|${p.name}|${p.color}|${p.alive}|${Math.ceil(p.hp / 10)}`));
  const tk = tp.join(';');
  if (tk !== teamKey) {
    teamKey = tk;
    let html = '';
    st.players.forEach((p: any, id: string) => {
      if (id === myId && st.players.size > 1) return;
      if (st.players.size === 1) return;
      html += `<div class="tm ${p.alive ? '' : 'dead'}"><i style="background:${esc(p.color)}"></i><span class="nm">${esc(p.name)}</span>${p.alive ? `<span class="bar"><b style="width:${p.hp}%"></b></span>` : '<span>✝</span>'}</div>`;
    });
    $('team').innerHTML = html;
  }

  // miracles cooldowns
  mirEls.forEach((m, i) => {
    const left = me['cd' + i] - now;
    m.cd.classList.toggle('hidden', left <= 0);
    if (left > 0) m.cd.textContent = Math.ceil(left) + 's';
  });

  // dead banner
  show('deadmsg', !me.alive && st.phase === 'playing');
  if (!me.alive) {
    let anyAlive = false;
    st.players.forEach((p: any) => { if (p.alive) anyAlive = true; });
    $('deadsub').textContent = anyAlive ? `A teammate can ring the Resurrection Bell  ${MIRACLES[MiracleKind.Bell].combo.map((d) => ARROW[d]).join('')}` : st.mercies >= 0 ? 'Divine Mercy inbound…' : '';
  }

  // off-screen objective markers
  let mi = 0;
  if (st.tutorial && st.markR > 0) marker(mi++, st.markX, st.markZ, 'blue', '➤');
  if (st.stage === 0) st.objectives.forEach((o: any) => { if (!o.active) marker(mi++, o.x, o.z, 'blue', '➤'); });
  else marker(mi++, 0, 0, '', '➤');
  for (let i = mi; i < markerEls.length; i++) markerEls[i].style.display = 'none';
}

function drawSummary(st: any) {
  const win = st.result === 'win';
  $('sumTitle').innerHTML = win ? 'Ascension <span>Complete</span>' : 'Cast <span>Down</span>';
  $('sumTag').textContent = win
    ? 'Order has been restored. Please rate your rapture.'
    : 'The clouds remain unmanaged. Heavenly Resources will be in touch.';
  const rows: any[] = [];
  st.players.forEach((p: any) => rows.push(p));
  const top = (k: string) => { const m = Math.max(...rows.map((r) => r[k])); return m > 0 ? m : -1; };
  const tk = top('kills'), tf = top('ff'), tfa = top('falls'), tr = top('revives');
  let html = '<tr><th>Ascender</th><th>Kills</th><th>Friendly fire</th><th>Deaths</th><th>Falls</th><th>Revives</th></tr>';
  for (const p of rows) {
    const award = p.kills === tk ? 'Employee of the Aeon' : p.ff === tf ? 'Under review by Heavenly Resources' : p.falls === tfa ? 'Gravity enthusiast' : p.revives === tr ? 'Bell ringer' : p.deaths === 0 ? 'Immaculate' : '';
    html += `<tr><td><i style="background:${esc(p.color)}"></i>${esc(p.name)}${p.extracted ? ' ✦' : ''}<span class="award">${award}</span></td><td>${p.kills}</td><td>${p.ff}</td><td>${p.deaths}</td><td>${p.falls}</td><td>${p.revives}</td></tr>`;
  }
  $('sumTable').innerHTML = html;
}

// ------------------------------------------------------------------ fx → audio + juice
function vol(x: number, z: number) {
  const d = Math.hypot(x - render.myPos.x, z - render.myPos.z);
  return Math.max(0.12, 1 - d / 55);
}
const ffToastAt = new Map<string, number>();
function onFx(m: [string, number, number, number, number | string]) {
  const [type, x, z, a, b] = m;
  render.fx(type, x, z, a, b);
  const v = vol(x, z);
  const st = room?.state;
  const nameOf = (id: any) => st?.players.get(id)?.name ?? 'Someone';
  switch (type) {
    case 'boom': sfx.boom(v, a >= 7); if (b === MiracleKind.Bell) sfx.bell(v); break;
    case 'hit': if (a === 2) sfx.shield(v * 0.6); else if (a !== 4) sfx.hit(v * 0.5); break;
    case 'pickup': sfx.chime(b === myId ? 1 : v * 0.5); if (b === myId) { sfx.reload(1); toast(`${WEAPONS[a].name}! ${PICKUP.duration} seconds`, 'gold'); } break;
    case 'edie': a === 2 ? sfx.crumble(v) : sfx.pop(v); if (a === 0) sfx.squeal(v * 0.8); if (a === 2) toast(`${ENEMY_NAMES[2]} toppled!`); break;
    case 'efall': sfx.fall(v * 0.6); break;
    case 'pdie': sfx.die(v); toast(b === myId ? 'You were de-ascended' : `${nameOf(b)} was de-ascended`, 'red'); break;
    case 'pfall': sfx.fall(v); toast(b === myId ? 'You fell off Heaven' : `${nameOf(b)} fell off Heaven`, 'red'); break;
    case 'phit': if (b === myId) { sfx.hurt(1); hurtUntil = performance.now() + 220; render.shake(0.35 + Math.min(0.6, a / 60)); } break;
    case 'ff': {
      const nowMs = performance.now(), key = String(b);
      if (nowMs - (ffToastAt.get(key) ?? 0) < 4000) break;
      ffToastAt.set(key, nowMs);
      toast(b === myId ? '⚠ You hit a teammate!' : `⚠ Friendly fire: ${nameOf(b)}`);
      break;
    }
    case 'break': sfx.crumble(v); break;
    case 'thud': sfx.thud(v); break;
    case 'bonk': sfx.impact(v); break;
    case 'charge': sfx.charge(v); sfx.roar(v); break;
    case 'weave': sfx.weave(v); sfx.hum(v); break;
    case 'bite': sfx.squeak(v * 0.7); sfx.giggle(v); break;
    case 'spawn': if (a === 0) sfx.giggle(v * 0.7); break;
    case 'flask': sfx.drink(b === myId ? 1 : v * 0.6); sfx.flaskDone(b === myId ? 1 : v * 0.6); if (b === myId) toast('Ambrosia! Fully healed'); break;
    case 'dive': sfx.dive(v); break;
    case 'reload': if (b === myId) sfx.reload(1); break;
    case 'throw': sfx.throw_(v); break;
    case 'arm': sfx.chime(v); if (a === MiracleKind.Smite) sfx.beamCharge(v, MIRACLES[1].telegraph); if (a === MiracleKind.Dome) sfx.dome(v); break;
    case 'beacon': sfx.beacon(); toast('Ascension Beacon activated!', 'gold'); break;
    case 'wave': if (!room?.state.tutorial) sfx.wave(); break;
    case 'tdone': sfx.chime(1); toast('Nicely done ✓', 'gold'); break;
    case 'tstep': sfx.ui(); break;
    case 'guard': toast('Beacon guardians incoming — hold the ring!'); break;
    case 'extract': sfx.horn(); toast('THE GOLDEN BEAM DESCENDS — hold the centre!', 'gold'); break;
    case 'mercy': toast(`Divine Mercy! Squad revived (${a} left)`, 'gold'); sfx.chime(1); break;
    case 'revive': sfx.revive(v); break;
    case 'win': sfx.horn(); sfx.win(); break;
    case 'lose': sfx.lose(); break;
    case 'fizz': sfx.deny(); break;
  }
}

// ------------------------------------------------------------------ screens + loop
type Screen = 'loading' | 'landing' | 'lobby' | 'game' | 'summary';
let screen: Screen = 'loading';
function setScreen(s: Screen) {
  screen = s;
  show('loading', s === 'loading'); show('landing', s === 'landing'); show('lobby', s === 'lobby'); show('hud', s === 'game'); show('summary', s === 'summary');
  show('touch', IS_TOUCH && s === 'game');
  input.enabled = s === 'game';
  if (s !== 'game') input.setDial(false);
  if (s !== 'game') { document.body.classList.remove('training'); lastTut = -2; }
  render.menuMode = s === 'landing' || s === 'lobby' || s === 'loading';
  if (s === 'landing') refreshRooms();
  if (s === 'game') { lastAmmo = lastHp = lastWave = lastMerc = lastFlask = -1; lastObj = ''; teamKey = ''; }
  lobbyKey = '';
}

let lastPhase = '';
let lastMusic = -1;
let endAt = 0;
const knownShots = new Set<string>();
let lastShotSfx = 0, lastSend = 0, lastFire = false;
let last = performance.now();

function frame(tNow: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (tNow - last) / 1000);
  last = tNow;
  const st = room?.state?.players ? room.state : null;

  if (st) {
    if (st.phase !== lastPhase) {
      lastPhase = st.phase;
      if (st.phase === 'lobby') {
        if (soloPractice) { soloPractice = false; $('leave').click(); return; }   // solo training ends back at the title screen
        setScreen('lobby');
      }
      else if (st.phase === 'playing') { setScreen('game'); lastTut = -2; toast(st.tutorial ? 'Welcome to the Training Grounds' : `${MAPS[st.map]?.name ?? 'Ascend'}: activate the beacons!`, 'gold'); sfx.horn(); }
      else if (st.phase === 'ended') { endAt = tNow + (st.result === 'win' ? 2200 : 1400); input.enabled = false; }
    }
    if (st.phase === 'ended' && screen !== 'summary' && tNow >= endAt) { drawSummary(st); setScreen('summary'); }
    if (screen === 'lobby') drawLobby(st);
  }

  input.update();
  let localRot: number | null = null;
  if (room && st && screen === 'game' && st.phase === 'playing') {
    if (input.hasMouseAim) {
      if (render.screenToGround(input.mouseX, input.mouseY, aimPt)) {
        const dx = aimPt.x - render.myPos.x, dz = aimPt.z - render.myPos.z, l = Math.hypot(dx, dz);
        if (l > 0.3) { aimX = dx / l; aimZ = dz / l; }
      }
    } else { aimX = input.aimX; aimZ = input.aimZ; }
    localRot = Math.atan2(aimX, aimZ);
    if (tNow - lastSend > 48 || input.fire !== lastFire) {
      lastSend = tNow; lastFire = input.fire;
      const r = (v: number) => Math.round(v * 100) / 100;
      room.send('in', [r(input.mx), r(input.mz), r(aimX), r(aimZ), input.fire ? 1 : 0]);
    }
    // gunfire audio from newly-seen shots
    st.shots.forEach((s: any, id: string) => {
      if (knownShots.has(id)) return;
      knownShots.add(id);
      if (tNow - lastShotSfx > 45) { lastShotSfx = tNow; const v = vol(s.x, s.z) * (s.owner === myId ? 1 : 0.6); if (s.kind === 0) sfx.shot(v); else if (s.kind === 2) sfx.hiss(v * 0.7); else { sfx.orb(v); sfx.hiss(v); } }
    });
    if (knownShots.size > 400) knownShots.clear();
    if (input.dialing && !st.players.get(myId)?.alive) input.setDial(false);
    // the ring that shows where a miracle will land: while placing it on touch, and under the cursor while dialing
    if (input.aiming && pendingKind >= 0) { const t = throwTarget(); render.aimMarker(t.x, t.z, MIRACLES[pendingKind].radius, MIRACLES[pendingKind].color); }
    else if (input.dialing && input.hasMouseAim) {
      const cs = combo.join(''), ms = cs ? MIRACLES.filter((m) => m.combo.join('').startsWith(cs)) : [];
      const t = miracleTarget();
      if (ms.length === 1 && ms[0].kind === MiracleKind.Shock) render.aimMarker(render.myPos.x, render.myPos.z, ms[0].radius, ms[0].color);
      else render.aimMarker(t.x, t.z, ms.length === 1 ? ms[0].radius : 1, ms.length === 1 ? ms[0].color : '#ffffff');
    } else render.aimMarker();
    drawHud(st);
  }
  const music = screen === 'game' && st?.phase === 'playing' ? (st.tutorial ? (st.tstep === TUTORIAL_STEPS.length - 1 ? 1 : 0) : st.stage === 1 ? 2 : 1) : 0;
  if (music !== lastMusic) { lastMusic = music; setMusicLevel(music); }
  if (screen !== 'game' || st?.phase !== 'playing') render.aimMarker();
  render.sync(st ?? EMPTY, myId, dt, localRot);
  show('rotate', IS_TOUCH && innerHeight > innerWidth && (screen === 'game' || screen === 'lobby'));
}

loadModels((f) => { $('loadText').textContent = `Polishing halos… ${Math.round(f * 100)}%`; }).then(() => {
  setScreen('landing');
});
requestAnimationFrame(frame);
