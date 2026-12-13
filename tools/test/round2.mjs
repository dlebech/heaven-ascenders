// Round-2 checks: d-pad + swipe dialing, wrong-input forgiveness, autofire deadzone, flask, pickers, help, invite copy.
import { chromium } from 'playwright';
const URL = process.env.URL || 'http://localhost:5173';
const OUT = process.env.OUT || '/tmp/heavenascenders-shotsr';
import fs from 'node:fs'; fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
const m = await ctx.newPage();
const errors = [];
m.on('console', (x) => { if (x.type() === 'error') errors.push(x.text()); }); m.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
await m.goto(URL); await m.waitForSelector('#landing:not(.hidden)');
const res = {};
await m.tap('#helpBtn'); await m.waitForTimeout(200); res.helpOnLanding = await m.isVisible('#help'); await m.screenshot({ path: `${OUT}/help.png` }); await m.tap('#helpClose');
await m.tap('#create'); await m.waitForSelector('#lobby:not(.hidden)');
await m.tap('#opts .seg[data-opt="length"] button:nth-child(1)'); await m.tap('#opts .seg[data-opt="difficulty"] button:nth-child(1)'); await m.waitForTimeout(300);
res.opts = await m.evaluate(() => [window.__game.room.state.length, window.__game.room.state.difficulty]);
await m.tap('#share'); await m.waitForTimeout(300); res.shareLabel = await m.textContent('#share');
await m.screenshot({ path: `${OUT}/lobby.png` });
await m.tap('#helpBtn'); res.helpInLobby = await m.isVisible('#help'); await m.tap('#helpClose');
await m.tap('#ascend'); await m.waitForSelector('#hud:not(.hidden)');
const me = () => m.evaluate(() => { const g = window.__game, s = g.room.state, q = s.players.get(g.room.sessionId); return { ammo: q.ammo, hp: q.hp, flasks: q.flasks, flaskAt: q.flaskAt, t: s.t, cd0: q.cd0, cd1: q.cd1, cd2: q.cd2, x: q.x, z: q.z, mir: s.miracles.size, beacons: s.objectives.size, merc: s.mercies }; });
res.beacons = (await me()).beacons; res.mercies = (await me()).merc;
const cdp = await ctx.newCDPSession(m);
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 1 })) });
const stroke = async (x0, y0, x1, y1) => { await touch('touchStart', [[x0, y0, 7]]); for (let i = 1; i <= 4; i++) { await touch('touchMove', [[x0 + (x1 - x0) * i / 4, y0 + (y1 - y0) * i / 4, 7]]); } await touch('touchEnd', []); await m.waitForTimeout(60); };
// 1) tap d-pad: L R L, with a wrong input (U) in the middle that must be ignored
await m.tap('#btnMiracle'); await m.waitForTimeout(150); await m.screenshot({ path: `${OUT}/dpad.png` });
for (const d of ['L', 'U', 'R', 'L']) { await m.tap(`.dp[data-d="${d}"]`); await m.waitForTimeout(70); }
// the combo is dialed but nothing is thrown yet: the pad now aims. Drag right and let go.
await m.waitForTimeout(150); res.aimModeAfterCombo = await m.evaluate(() => window.__game.input.aiming) && (await me()).cd0 === 0;
await touch('touchStart', [[450, 200, 7]]); for (let i = 1; i <= 4; i++) await touch('touchMove', [[450 + 15 * i, 200, 7]]);
await m.waitForTimeout(120); await m.screenshot({ path: `${OUT}/aim.png` });
await touch('touchEnd', []); await m.waitForTimeout(250);
{ const a = await me(); const mir = await m.evaluate(() => { let r = null; window.__game.room.state.miracles.forEach((x) => { r = [x.x, x.z]; }); return r; });
  res.dpadWrath = a.cd0 > 0; res.thrownWhereDragged = !!mir && mir[0] > a.x + 1 && Math.abs(mir[1] - a.z) < 1.5;
  await m.waitForTimeout(1600); const g = await m.evaluate(() => [window.__game.input.aimX, window.__game.input.aimZ, window.__game.input.dialing]);
  res.facingKeptAfterThrow = g[0] > 0.95 && Math.abs(g[1]) < 0.2 && g[2] === false; }
// 2) long swipes, one direction per stroke: Smite U R D D (each stroke 120px long — used to double-count)
await m.tap('#btnMiracle'); await m.waitForTimeout(150);
await stroke(420, 300, 420, 180); await stroke(420, 300, 540, 300); await stroke(420, 150, 420, 270); await stroke(420, 150, 420, 270);
// the finger that made the last stroke must not throw when it lifts; the next tap does (8 m the way we face)
await m.waitForTimeout(150); res.lastStrokeDidNotThrow = (await me()).cd1 === 0 && await m.evaluate(() => window.__game.input.aiming);
await touch('touchStart', [[480, 220, 7]]); await touch('touchEnd', []);
await m.waitForTimeout(250); res.swipeSmite = (await me()).cd1 > 0;
// 3) autofire with a small deflection (20% of the stick)
const a = await me();
await touch('touchStart', [[720, 300, 2]]); await touch('touchMove', [[731, 300, 2]]); await m.waitForTimeout(900);
res.firingClass = await m.evaluate(() => document.querySelector('#zoneR .stick').classList.contains('firing'));
await touch('touchEnd', []); const b = await me(); res.ammoUsedSmallDeflection = a.ammo - b.ammo;
// 4) flask: hurt ourselves with a wrath bomb at our feet, then drink. It heals at once and then has a cooldown.
await m.evaluate(() => { const g = window.__game; const q = g.room.state.players.get(g.room.sessionId); g.room.send('miracle', [2, q.x, q.z]); });
await m.waitForTimeout(7500); // wrath cooldown
await m.evaluate(() => { const g = window.__game; const q = g.room.state.players.get(g.room.sessionId); g.room.send('miracle', [0, q.x + 2.6, q.z]); });
await m.waitForTimeout(2600); const hurt = await me(); res.hpAfterBomb = hurt.hp;
await m.tap('#btnFlask'); await m.waitForTimeout(250); const healed = await me(); await m.screenshot({ path: `${OUT}/drink.png` });
res.hpRightAfterFlask = healed.hp; res.flaskUsed = healed.flasks === hurt.flasks - 1; res.flaskOnCooldown = healed.flaskAt > healed.t + 6;
res.flaskButtonGreyed = await m.evaluate(() => document.getElementById('btnFlask').classList.contains('none'));
await m.tap('#helpBtn'); res.helpInGame = await m.isVisible('#help'); await m.screenshot({ path: `${OUT}/help_game.png` }); await m.tap('#helpClose');
console.log(JSON.stringify(res, null, 1)); console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
