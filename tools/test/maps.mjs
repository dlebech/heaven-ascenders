// Maps: the lobby picker on a phone, then one short solo mission per map. For each map it checks that the picked
// arena is the one played, that every prop and beacon stands on marble, and that the first enemies land and stay up.
import { chromium } from 'playwright';
import fs from 'node:fs';
const URL = process.env.URL || 'http://localhost:5173';
const OUT = process.env.OUT || '/tmp/heavenascenders-shotsm';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const open = async (opts) => {
  const p = await (await browser.newContext(opts)).newPage();
  p.on('console', (x) => { if (x.type() === 'error') errors.push(x.text()); }); p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await p.goto(URL); await p.waitForSelector('#landing:not(.hidden)');
  return p;
};
const res = {};
// ---- the picker on a phone: four choices, the tapped one is stored, and the Ascend button is still on screen
{
  const m = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await m.tap('#create'); await m.waitForSelector('#lobby:not(.hidden)');
  const labels = await m.$$eval('#mapSeg button', (bs) => bs.map((b) => b.textContent));
  await m.tap('#mapSeg button:nth-child(3)'); await m.waitForTimeout(300);
  const box = await m.locator('#ascend').boundingBox();
  res.picker = { labels, stored: await m.evaluate(() => window.__game.room.state.mapPick), shownOn: await m.$eval('#mapSeg button:nth-child(3)', (b) => b.classList.contains('on')), ascendOnScreen: !!box && box.y + box.height <= 390 };
  await m.screenshot({ path: `${OUT}/lobby_phone.png` });
  // the scene behind the lobby card shows the picked map with its props; Random moves through the maps
  const shown = () => m.evaluate(() => { const r = window.__game.render; return [r.mapIdx, r.previewGroup.visible ? r.previewGroup.children.length : 0]; });
  const [idx, n] = await shown();
  await m.tap('#mapSeg button:nth-child(1)'); const seenIdx = new Set();
  for (let i = 0; i < 12; i++) { await m.waitForTimeout(1000); seenIdx.add((await shown())[0]); }
  res.preview = { showsPicked: idx === 1, hasProps: n > 20, randomCycles: seenIdx.size >= 2 };
  await m.context().close();
}
// ---- one mission per map
const names = [];
for (let pick = 1; pick <= 3; pick++) {
  const p = await open({ viewport: { width: 1100, height: 650 } });
  await p.click('#create'); await p.waitForSelector('#lobby:not(.hidden)');
  await p.click(`#mapSeg button:nth-child(${pick + 1})`); await p.waitForTimeout(600);
  await p.screenshot({ path: `${OUT}/map${pick}_lobby.png` });
  await p.click('#ascend'); await p.waitForSelector('#hud:not(.hidden)');
  await p.waitForTimeout(1500); await p.screenshot({ path: `${OUT}/map${pick}_start.png` });
  await p.waitForTimeout(9500);   // the first wave drops at 5 s and needs a moment to land
  const s = await p.evaluate(() => {
    const g = window.__game, st = g.room.state, q = st.players.get(g.room.sessionId);
    let props = 0, propsUp = 0, blocks = 0, en = 0, enUp = 0; const obj = [];
    st.props.forEach((r) => { props++; if (r.kind === 1) blocks++; if (r.y > 0.5) propsUp++; });
    st.enemies.forEach((e) => { en++; if (e.y > -0.6) enUp++; });
    st.objectives.forEach((o) => obj.push([o.x, o.z]));
    return { map: st.map, props, propsUp, blocks, en, enUp, obj, alive: q.alive, y: q.y, wave: st.wave };
  });
  await p.screenshot({ path: `${OUT}/map${pick}_wave.png` });
  res['map' + pick] = { played: s.map === pick - 1, props: s.props, allPropsOnMarble: s.props === s.propsUp, blocks: s.blocks, beacons: s.obj.length, enemies: s.en, enemiesStanding: s.en > 0 && s.enUp === s.en, playerStanding: s.alive && Math.abs(s.y) < 0.5 };
  await p.context().close();
}
// ---- Random: a mission still starts
{
  const p = await open({ viewport: { width: 1100, height: 650 } });
  await p.click('#create'); await p.waitForSelector('#lobby:not(.hidden)');
  await p.click('#ascend'); await p.waitForSelector('#hud:not(.hidden)'); await p.waitForTimeout(500);
  const mi = await p.evaluate(() => [window.__game.room.state.mapPick, window.__game.room.state.map]);
  res.random = { pickIsRandom: mi[0] === 0, playsAMap: mi[1] >= 0 && mi[1] <= 2 };
  await p.context().close();
}
console.log(JSON.stringify(res, null, 1)); console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
