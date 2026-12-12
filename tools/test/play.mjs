// Headless playtest: opens N browser pages, creates + joins a lobby, ascends, plays with simple bot input, screenshots.
import { chromium } from 'playwright';
const URL = process.env.URL || 'http://localhost:5173';
const OUT = process.env.OUT || '/tmp/claude-1000/s/819919983985/scratchpad/shots';
const N = Number(process.env.N || 1);
const SECS = Number(process.env.SECS || 30);
const MOBILE = process.env.MOBILE === '1';
import fs from 'node:fs';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] });
const errors = [];
const pages = [];
for (let i = 0; i < N; i++) {
  const ctx = await browser.newContext(MOBILE && i === 0
    ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
    : { viewport: { width: 1280, height: 720 } });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[p${i}] ${m.type()}: ${m.text()}`); });
  p.on('pageerror', (e) => errors.push(`[p${i}] pageerror: ${e.message}\n${e.stack}`));
  await p.goto(URL);
  await p.waitForSelector('#landing:not(.hidden)', { timeout: 20000 });
  await p.fill('#name', ['Gabe', 'Mika', 'Raph', 'Uri'][i]);
  pages.push(p);
}
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png` });
await shot(pages[0], 'landing');
await pages[0].click('#create');
await pages[0].waitForSelector('#lobby:not(.hidden)');
const code = await pages[0].textContent('#lobbyCode');
console.log('lobby code', code);
for (let i = 1; i < N; i++) {
  await pages[i].fill('#code', code);
  await pages[i].click('#join');
  await pages[i].waitForSelector('#lobby:not(.hidden)');
  await pages[i].click('#ready');
}
await pages[0].waitForTimeout(600);
await shot(pages[0], 'lobby');
if (process.env.DIFF || process.env.LEN) { await pages[0].evaluate(([d, l]) => window.__game.room.send('opts', { difficulty: d, length: l }), [Number(process.env.DIFF ?? 1), Number(process.env.LEN ?? 1)]); await pages[0].waitForTimeout(300); }
await pages[0].click('#ascend');
await pages[0].waitForSelector('#hud:not(.hidden)');
const t0 = Date.now();
let k = 0;
const stateOf = (p) => p.evaluate(() => {
  const g = window.__game; const s = g.room?.state; if (!s) return null;
  const me = s.players.get(g.room.sessionId);
  const en = []; s.enemies.forEach((e) => en.push([e.type, e.x, e.z, e.state]));
  const ob = []; s.objectives.forEach((o) => ob.push([o.x, o.z, o.active, +o.progress.toFixed(2)]));
  return { phase: s.phase, t: s.t, wave: s.wave, stage: s.stage, extract: s.extract, me: me && { x: me.x, z: me.z, hp: me.hp, alive: me.alive, kills: me.kills }, en, ob, mercies: s.mercies, result: s.result };
});
// Bot: page 0 walks to objectives & shoots nearest enemy via injected input override.
await Promise.all(pages.map((p, i) => p.evaluate((i) => {
  const g = window.__game;
  window.__bot = setInterval(() => {
    const s = g.room?.state; if (!s || s.phase !== 'playing') return;
    const me = s.players.get(g.room.sessionId); if (!me || !me.alive) return;
    let tx = 0, tz = 0;
    if (s.stage === 0) { let found = false; s.objectives.forEach((o) => { if (!o.active && !found) { tx = o.x; tz = o.z + i * 1.2; found = true; } }); }
    else { tx = i * 1.5 - 1; tz = 1; }
    let best = null, bd = 1e9;
    s.enemies.forEach((e) => { const d = Math.hypot(e.x - me.x, e.z - me.z); if (d < bd && e.y < 2) { bd = d; best = e; } });
    let mx = tx - me.x, mz = tz - me.z; const ml = Math.hypot(mx, mz);
    if (ml > 1.2) { mx /= ml; mz /= ml; } else { mx = 0; mz = 0; }
    if (best && bd < 4 && best.type !== 2) { mx = (me.x - best.x) / bd; mz = (me.z - best.z) / bd; }
    let ax = 0, az = 1, fire = 0;
    if (best && bd < 26) { ax = (best.x - me.x) / bd; az = (best.z - me.z) / bd; fire = 1; }
    g.room.send('in', [mx, mz, ax, az, fire]);
    if (best && best.type === 2 && best.state === 1 && Math.random() < 0.2) g.room.send('dive');
    if (best && bd < 14 && Math.random() < 0.03) g.room.send('miracle', [Math.random() < 0.5 ? 0 : 1, best.x, best.z]);
    if (Math.random() < 0.004) g.room.send('miracle', [2, me.x, me.z]);
    let dead = false; s.players.forEach((p) => { if (!p.alive) dead = true; });
    if (dead && Math.random() < 0.05) g.room.send('miracle', [3, me.x + 3, me.z]);
  }, 60);
  // stop the real input from overwriting the bot
  g.input.enabled = false; Object.defineProperty(g.input, 'enabled', { get: () => false, set: () => {} });
}, i)));
while (Date.now() - t0 < SECS * 1000) {
  await pages[0].waitForTimeout(3000);
  k++;
  const s = await stateOf(pages[0]);
  if (!s) break;
  console.log(`t=${s.t?.toFixed(0)} phase=${s.phase} wave=${s.wave} stage=${s.stage} ex=${s.extract?.toFixed(2)} me=${JSON.stringify(s.me)} enemies=${s.en.length} obj=${JSON.stringify(s.ob)} merc=${s.mercies}`);
  if (k % (Number(process.env.EVERY || 3)) === 1) await shot(pages[0], `game_${String(k).padStart(2, '0')}`);
  if (s.phase === 'ended') break;
}
await pages[0].waitForTimeout(2600);
await shot(pages[0], 'end');
if (N > 1) await shot(pages[1], 'p2_end');
if (process.env.REPLAY === '1' && (await pages[0].isVisible('#toLobby'))) {
  await pages[N - 1].click('#toLobby');
  await pages[0].waitForSelector('#lobby:not(.hidden)');
  for (let i = 1; i < N; i++) await pages[i].click('#ready');
  await pages[0].waitForTimeout(500);
  await shot(pages[0], 'lobby_again');
  await pages[0].click('#ascend');
  await pages[0].waitForSelector('#hud:not(.hidden)');
  await pages[0].waitForTimeout(9000);
  const s2 = await stateOf(pages[0]);
  console.log('REPLAY ok:', s2.phase, 't=' + s2.t.toFixed(0), 'wave=' + s2.wave, 'enemies=' + s2.en.length, 'kills=' + s2.me.kills);
  await shot(pages[0], 'replay');
}
const fps = await pages[0].evaluate(() => new Promise((res) => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t > 1000) res(n); else requestAnimationFrame(f); }; f(); }));
console.log('fps(sw-render)', fps);
console.log('errors:', errors.length ? '\n' + [...new Set(errors)].slice(0, 20).join('\n') : 'none');
await browser.close();
