// Round-2 checks: d-pad + swipe dialing, wrong-input forgiveness, autofire deadzone, flask, pickers, help, invite copy.
import { chromium } from 'playwright';
const URL = process.env.URL || 'http://localhost:5173';
const OUT = process.env.OUT || '/tmp/claude-1000/s/819919983985/scratchpad/shotsr';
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
const me = () => m.evaluate(() => { const g = window.__game, s = g.room.state, q = s.players.get(g.room.sessionId); return { ammo: q.ammo, hp: q.hp, flasks: q.flasks, drink: q.drinkUntil, cd0: q.cd0, cd1: q.cd1, cd2: q.cd2, mir: s.miracles.size, beacons: s.objectives.size, merc: s.mercies }; });
res.beacons = (await me()).beacons; res.mercies = (await me()).merc;
const cdp = await ctx.newCDPSession(m);
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 1 })) });
const stroke = async (x0, y0, x1, y1) => { await touch('touchStart', [[x0, y0, 7]]); for (let i = 1; i <= 4; i++) { await touch('touchMove', [[x0 + (x1 - x0) * i / 4, y0 + (y1 - y0) * i / 4, 7]]); } await touch('touchEnd', []); await m.waitForTimeout(60); };
// 1) tap d-pad: L R L, with a wrong input (U) in the middle that must be ignored
await m.tap('#btnMiracle'); await m.waitForTimeout(150); await m.screenshot({ path: `${OUT}/dpad.png` });
for (const d of ['L', 'U', 'R', 'L']) { await m.tap(`.dp[data-d="${d}"]`); await m.waitForTimeout(70); }
await m.waitForTimeout(250); res.dpadWrath = (await me()).cd0 > 0;
// 2) long swipes, one direction per stroke: Smite U R D D (each stroke 120px long — used to double-count)
await m.tap('#btnMiracle'); await m.waitForTimeout(150);
await stroke(420, 300, 420, 180); await stroke(420, 300, 540, 300); await stroke(420, 150, 420, 270); await stroke(420, 150, 420, 270);
await m.waitForTimeout(250); res.swipeSmite = (await me()).cd1 > 0;
// 3) autofire with a small deflection (20% of the stick)
const a = await me();
await touch('touchStart', [[720, 300, 2]]); await touch('touchMove', [[731, 300, 2]]); await m.waitForTimeout(900);
res.firingClass = await m.evaluate(() => document.querySelector('#zoneR .stick').classList.contains('firing'));
await touch('touchEnd', []); const b = await me(); res.ammoUsedSmallDeflection = a.ammo - b.ammo;
// 4) flask: hurt ourselves with a wrath bomb at our feet, then drink
await m.evaluate(() => { const g = window.__game; const q = g.room.state.players.get(g.room.sessionId); g.room.send('miracle', [2, q.x, q.z]); });
await m.waitForTimeout(7500); // wrath cooldown
await m.evaluate(() => { const g = window.__game; const q = g.room.state.players.get(g.room.sessionId); g.room.send('miracle', [0, q.x + 2.6, q.z]); });
await m.waitForTimeout(2600); const hurt = await me(); res.hpAfterBomb = hurt.hp;
await m.tap('#btnFlask'); await m.waitForTimeout(500); res.drinking = (await me()).drink > 0; await m.screenshot({ path: `${OUT}/drink.png` });
await m.waitForTimeout(1800); const healed = await me(); res.hpAfterFlask = healed.hp; res.flasksLeft = healed.flasks;
await m.tap('#helpBtn'); res.helpInGame = await m.isVisible('#help'); await m.screenshot({ path: `${OUT}/help_game.png` }); await m.tap('#helpClose');
console.log(JSON.stringify(res, null, 1)); console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
