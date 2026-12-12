// Real-input test: keyboard/mouse on desktop page, touch gestures on a mobile page, then return-to-lobby.
import { chromium } from 'playwright';
const URL = process.env.URL || 'http://localhost:5173';
const OUT = process.env.OUT || '/tmp/claude-1000/s/819919983985/scratchpad/shotsi';
import fs from 'node:fs'; fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] });
const errors = [];
const mk = async (opts, name) => {
  const ctx = await browser.newContext(opts); const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`[${name}] ${m.text()}`); });
  p.on('pageerror', (e) => errors.push(`[${name}] pageerror: ${e.message}`));
  await p.goto(URL); await p.waitForSelector('#landing:not(.hidden)'); await p.fill('#name', name); return p;
};
const d = await mk({ viewport: { width: 1280, height: 720 } }, 'Desk');
const m = await mk({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, 'Phone');
await d.click('#create'); await d.waitForSelector('#lobby:not(.hidden)');
const code = await d.textContent('#lobbyCode');
// phone joins via the live lobby list
await m.waitForSelector('.room:not([disabled])', { timeout: 8000 });
await m.tap('.room'); await m.waitForSelector('#lobby:not(.hidden)');
await m.tap('#ready'); await d.waitForTimeout(400);
await d.screenshot({ path: `${OUT}/lobby2.png` });
await d.click('#ascend'); await d.waitForSelector('#hud:not(.hidden)'); await m.waitForSelector('#hud:not(.hidden)');
const me = (p) => p.evaluate(() => { const g = window.__game, s = g.room.state, q = s.players.get(g.room.sessionId); return { x: q.x, z: q.z, ammo: q.ammo, alive: q.alive, cd0: q.cd0, cd1: q.cd1, mir: s.miracles.size, shots: s.shots.size, t: s.t, dive: q.diveUntil }; });
const res = {};
const cdp = await m.context().newCDPSession(m);
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 1 })) });
await m.tap('#btnMiracle'); await m.waitForTimeout(150);
// one zig-zag swipe: L R L
await touch('touchStart', [[640, 220, 5]]);
for (const [x, y] of [[600, 220], [645, 221], [600, 222]]) { await touch('touchMove', [[x, y, 5]]); await m.waitForTimeout(40); }
await m.screenshot({ path: `${OUT}/phone_dial.png` });
await touch('touchEnd', []);
await m.waitForTimeout(250); const pm = await me(m); res.phoneMiracle = pm.cd0 > 0;
// --- desktop: W + D for 1s
let a = await me(d);
await d.keyboard.down('KeyD'); await d.waitForTimeout(900); await d.keyboard.up('KeyD');
let b = await me(d); res.deskMove = +(b.x - a.x).toFixed(1);
await d.mouse.move(1100, 300); await d.mouse.down(); await d.waitForTimeout(700); const c = await me(d); await d.mouse.up();
res.deskAmmoUsed = a.ammo - c.ammo; res.deskShotsLive = c.shots;
await d.keyboard.press('Space'); await d.waitForTimeout(150); res.deskDive = (await me(d)).dive > 0;
await d.keyboard.down('ShiftLeft'); for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowLeft']) { await d.keyboard.press(k); await d.waitForTimeout(60); }
await d.waitForTimeout(100); await d.screenshot({ path: `${OUT}/desk_dial.png` }); await d.keyboard.up('ShiftLeft');
await d.waitForTimeout(250); const dm = await me(d); res.deskMiracle = dm.cd0 > 0 && dm.mir > 0;
// --- phone: touch via CDP
a = await me(m);
await touch('touchStart', [[120, 300, 1]]);
for (let i = 1; i <= 6; i++) { await touch('touchMove', [[120 + i * 10, 300, 1]]); await m.waitForTimeout(20); }
await touch('touchEnd', []);
await touch('touchStart', [[720, 300, 2]]);
for (let i = 1; i <= 6; i++) { await touch('touchMove', [[720, 300 - i * 9, 2]]); await m.waitForTimeout(20); }
await m.waitForTimeout(100);
b = await me(m);
await touch('touchEnd', []);
res.phoneMove = +(b.x - a.x).toFixed(1); res.phoneSecs = +(b.t - a.t).toFixed(1); res.phoneAmmoUsed = a.ammo - b.ammo;
await m.tap('#btnDive'); await m.waitForTimeout(150); res.phoneDive = (await me(m)).dive > 0;
await m.screenshot({ path: `${OUT}/phone_after.png` });
await d.keyboard.down('ShiftLeft'); for (const k of ['KeyW', 'KeyD', 'KeyS', 'KeyS']) { await d.keyboard.press(k); await d.waitForTimeout(60); } await d.keyboard.up('ShiftLeft');
await d.waitForTimeout(1500); res.deskSmite = (await me(d)).cd1 > 0; await d.screenshot({ path: `${OUT}/desk_smite.png` });
console.log(JSON.stringify(res));
console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
