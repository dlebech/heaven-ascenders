// Holy Shockwave and the weapon drops, checked in the Training Grounds (desktop viewport).
// Blocks are broken with Wrath Bombs until both a machine gun and a flamethrower have been picked up and fired.
import { chromium } from 'playwright';
import fs from 'node:fs';
const URL = process.env.URL || 'http://localhost:5173';
const OUT = process.env.OUT || '/tmp/heavenascenders-shotsw';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const p = await (await browser.newContext({ viewport: { width: 1100, height: 650 } })).newPage();
const errors = [];
p.on('console', (x) => { if (x.type() === 'error') errors.push(x.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
await p.goto(URL); await p.waitForSelector('#landing:not(.hidden)');
await p.click('#practice'); await p.waitForSelector('#hud:not(.hidden)');
// keep the real input from fighting the script
await p.evaluate(() => { const g = window.__game; Object.defineProperty(g.input, 'enabled', { get: () => false, set: () => {} }); });
const S = () => p.evaluate(() => {
  const g = window.__game, s = g.room.state, q = s.players.get(g.room.sessionId);
  const blocks = [], picks = [], en = [], shots = [];
  s.props.forEach((r, id) => { if (r.kind === 1) blocks.push({ id, x: r.x, y: r.y, z: r.z }); });
  s.pickups.forEach((k, id) => picks.push({ id, kind: k.kind, x: k.x, z: k.z }));
  let ex = 0, ez = 0;
  s.enemies.forEach((e) => { en.push(Math.hypot(e.x - q.x, e.z - q.z)); ex += e.x / s.enemies.size; ez += e.z / s.enemies.size; });
  s.shots.forEach((h, id) => { if (h.owner === g.room.sessionId) shots.push(id + ':' + h.kind); });
  return { step: s.tstep, t: s.t, x: q.x, z: q.z, hp: q.hp, kills: q.kills, ammo: q.ammo, weapon: q.weapon, until: q.weaponUntil, cd4: q.cd4, blocks, picks, en, ex, ez, shots };
});
const send = (type, msg) => p.evaluate(([t, m]) => window.__game.room.send(t, m), [type, msg]);
const walkTo = async (tx, tz, stop = 0.8, ms = 9000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const s = await S(); const dx = tx - s.x, dz = tz - s.z, d = Math.hypot(dx, dz); if (d < stop) break; await send('in', [dx / d, dz / d, dx / d, dz / d, 0]); await p.waitForTimeout(70); }
  await send('in', [0, 0, 0, -1, 0]);
};
/** Holds the trigger toward (ax, az), or sweeps a full circle with spin, and returns the ids of our own shots seen meanwhile. */
const fire = async (ax, az, ms, spin = false) => {
  const seen = new Set(), t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (spin) { const a = (Date.now() - t0) / 1000 * 2.4; ax = Math.sin(a); az = Math.cos(a); }
    await send('in', [0, 0, ax, az, 1]); for (const id of (await S()).shots) seen.add(id); await p.waitForTimeout(25);
  }
  await send('in', [0, 0, ax, az, 0]);
  return [...seen];
};
const res = { blocksAtStart: (await S()).blocks.length, drops: 0 };
const tried = new Set();
// ---- break blocks until both weapons have been tested
for (let round = 0; round < 24 && !(res.machineGun && res.flamethrower); round++) {
  let s = await S();
  let pick = s.picks.find((k) => (k.kind === 1 && !res.machineGun) || (k.kind === 2 && !res.flamethrower));
  if (!pick) {
    const b = s.blocks.filter((k) => !tried.has(k.id) && k.y < 1.5).sort((a, c) => Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(c.x - s.x, c.z - s.z))[0];
    if (!b) break;
    tried.add(b.id);
    await walkTo(b.x, b.z, 8);
    const before = (await S()).picks.length;
    await send('miracle', [0, b.x, b.z]); await p.waitForTimeout(2300);   // flight + fuse, and the 2 s training cooldown
    s = await S();
    if (s.picks.length > before) res.drops++;
    if (process.env.DEBUG) console.log('round', round, 'block', b.id, b.x, b.z, 'left', s.blocks.length, 'picks', JSON.stringify(s.picks), 'at', s.x, s.z);
    continue;
  }
  if (pick.kind === 1) {
    await walkTo(pick.x, pick.z, 0.5); await p.waitForTimeout(150);
    s = await S(); await p.screenshot({ path: `${OUT}/machinegun.png` });
    const got = s.weapon === 1 && s.until > s.t + 8;
    const rifleRate = 1 / 0.115, shots = await fire(0, -1, 1500), after = await S();
    res.machineGun = { pickedUp: got, shotsIn1500ms: shots.length, fasterThanRifle: shots.length > rifleRate * 1.5 * 1.3, usesNoAmmo: after.ammo === 30, allBullets: shots.every((x) => x.endsWith(':0')) };
    await p.waitForTimeout(9500); s = await S();
    res.machineGun.rifleBackAfter10s = s.weapon === 0;
  } else {
    // the flamethrower gets the six cherubs that the "shock" step drops around us, wherever we stand
    await walkTo(pick.x, pick.z, 0.5); await p.waitForTimeout(150);
    s = await S();
    const got = s.weapon === 2;
    while ((await S()).step < 5) { await send('tskip'); await p.waitForTimeout(120); }
    await p.waitForTimeout(1300);
    const before = await S();
    const shots = await fire(1, 0, 1200, true); await p.screenshot({ path: `${OUT}/flamethrower.png` });
    shots.push(...await fire(1, 0, 4000, true));
    const after = await S();
    res.flamethrower = { pickedUp: got, puffs: shots.length, allFlame: shots.length > 0 && shots.every((x) => x.endsWith(':2')), cherubsAround: before.en.filter((d) => d < 3).length, burned: after.kills - before.kills, burnedSix: after.kills - before.kills >= 6, usesNoAmmo: after.ammo === 30 };
  }
}
// ---- Holy Shockwave: the "shock" step drops cherubs right on top of us
while ((await S()).step < 5) { await send('tskip'); await p.waitForTimeout(200); }
await p.waitForTimeout(1800);
{ const s = await S(); if (s.en.length) await walkTo(s.ex, s.ez, 0.4); await p.waitForTimeout(300); }   // stand in the middle of the pack
const b4 = await S(); await p.screenshot({ path: `${OUT}/shock_before.png` });
await send('miracle', [4, 0, 0]); await p.waitForTimeout(200); await p.screenshot({ path: `${OUT}/shock.png` });
await p.waitForTimeout(700);
const af = await S();
res.shockwave = { cherubsClose: b4.en.filter((d) => d < 3).length, closeAfter: af.en.filter((d) => d < 4).length, onCooldown: af.cd4 > 0, meUnhurt: af.hp >= b4.hp, meNotMoved: Math.hypot(af.x - b4.x, af.z - b4.z) < 0.5 };
console.log(JSON.stringify(res, null, 1)); console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
