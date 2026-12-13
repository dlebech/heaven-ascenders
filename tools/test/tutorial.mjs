// Walks the whole Training Grounds sequence in a headless browser (phone viewport) and screenshots each step.
import { chromium } from 'playwright';
const URL = process.env.URL || 'http://localhost:5173';
const OUT = process.env.OUT || '/tmp/heavenascenders-shotst';
import fs from 'node:fs'; fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
const p = await ctx.newPage();
const errors = [];
p.on('console', (x) => { if (x.type() === 'error') errors.push(x.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
await p.goto(URL); await p.waitForSelector('#landing:not(.hidden)');
await p.screenshot({ path: `${OUT}/landing.png` });
await p.tap('#practice'); await p.waitForSelector('#hud:not(.hidden)');
const listed = (await (await fetch('http://localhost:2567/api/rooms')).json()).length;
const S = () => p.evaluate(() => { const g = window.__game, s = g.room.state, q = s.players.get(g.room.sessionId); return { step: s.tstep, x: q.x, z: q.z, hp: q.hp, alive: q.alive, en: s.enemies.size, tut: s.tutorial }; });
const send = (type, msg) => p.evaluate(([t, m]) => window.__game.room.send(t, m), [type, msg]);
// keep the real input from fighting the script
await p.evaluate(() => { const g = window.__game; Object.defineProperty(g.input, 'enabled', { get: () => false, set: () => {} }); });
const waitStep = async (n, ms = 9000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if ((await S()).step >= n) return true; await p.waitForTimeout(150); } return false; };
const log = {};
const walkTo = async (tx, tz, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const s = await S(); const dx = tx - s.x, dz = tz - s.z, d = Math.hypot(dx, dz); if (d < 1) break; await send('in', [dx / d, dz / d, dx / d, dz / d, 0]); await p.waitForTimeout(80); } await send('in', [0, 0, 0, -1, 0]); };
log.private = listed === 0; log.tutorial = (await S()).tut;
await p.waitForTimeout(600); await p.screenshot({ path: `${OUT}/s0_move.png` });
await walkTo(-8, 2); log.move = await waitStep(1);
await p.screenshot({ path: `${OUT}/s1_dive.png` });
await send('dive'); await p.waitForTimeout(1300); await send('dive'); log.dive = await waitStep(2);
await walkTo(0, 0); await p.waitForTimeout(800); await p.screenshot({ path: `${OUT}/s2_shoot.png` });
{ const t0 = Date.now(); while (Date.now() - t0 < 14000 && (await S()).step < 3) { const en = await p.evaluate(() => { let b = null; const g = window.__game, s = g.room.state, q = s.players.get(g.room.sessionId); s.enemies.forEach((e) => { if (!b) b = [e.x - q.x, e.z - q.z]; }); return b; }); if (en) { const d = Math.hypot(en[0], en[1]); await send('in', [0, 0, en[0] / d, en[1] / d, 1]); } await p.waitForTimeout(100); } }
await send('in', [0, 0, 0, -1, 0]); log.shoot = await waitStep(3);
await p.waitForTimeout(300); log.hurtForFlask = (await S()).hp; await p.screenshot({ path: `${OUT}/s3_flask.png` });
await send('flask'); log.flask = await waitStep(4); log.hpAfter = (await S()).hp;
await p.waitForTimeout(1500); await send('miracle', [0, 7, 2]); await p.waitForTimeout(700); await p.screenshot({ path: `${OUT}/s4_wrath.png` }); log.wrath = await waitStep(5);
await p.waitForTimeout(1500); await p.screenshot({ path: `${OUT}/s5_shock.png` }); const hpS = (await S()).hp; await send('miracle', [4, 0, 0]); log.shock = await waitStep(6); log.shockLeftMeUnhurt = (await S()).hp >= hpS;
await p.waitForTimeout(2200); await send('miracle', [1, -8, 2]); await p.waitForTimeout(1500); await p.screenshot({ path: `${OUT}/s6_smite.png` }); log.smite = await waitStep(7);
await p.waitForTimeout(1500); const s6 = await S(); await send('miracle', [2, s6.x, s6.z - 3]); log.dome = await waitStep(8); await p.screenshot({ path: `${OUT}/s7_dome.png` });
await p.waitForTimeout(600); await send('miracle', [3, 7, 2]); log.bell = await waitStep(9);
await p.waitForTimeout(600); await p.screenshot({ path: `${OUT}/s9_beacon.png` });
await walkTo(9, 2, 9000); log.beacon = await waitStep(10, 12000);
await p.waitForTimeout(5000); const fr = await S(); log.freeEnemies = fr.en; log.aliveAtEnd = fr.alive; await p.screenshot({ path: `${OUT}/s10_free.png` });
// fall off the edge: must come back, not die
await walkTo(0, 60, 9000); await p.waitForTimeout(3500); const af = await S(); log.afterFall = { alive: af.alive, backOnArena: Math.abs(af.x) < 8 && Math.abs(af.z) < 30 };
await p.tap('#tutEnd'); log.backToLanding = await p.waitForSelector('#landing:not(.hidden)', { timeout: 5000 }).then(() => true, () => false);
console.log(JSON.stringify(log, null, 1)); console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
