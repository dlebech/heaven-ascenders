// Repro for "Create Lobby does nothing after coming back": leave/create cycles and offline drops.
import { chromium } from 'playwright';
const URL = process.env.URL || 'http://localhost:5173';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
const p = await ctx.newPage();
const logs = [];
p.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`));
p.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
await p.goto(URL); await p.waitForSelector('#landing:not(.hidden)');
const inLobby = async (ms = 6000) => p.waitForSelector('#lobby:not(.hidden)', { timeout: ms }).then(() => true, () => false);
const rooms = async () => (await (await fetch('http://localhost:2567/api/rooms')).json()).length;
const out = {};
await p.tap('#create'); out.first = await inLobby();
// (a) leave then create right away, 3 times
for (let i = 0; i < 3; i++) { await p.tap('#leave'); await p.waitForSelector('#landing:not(.hidden)'); await p.tap('#create'); out['leaveCreate' + i] = await inLobby(); }
// (b) connection drop while in lobby, wait past the grace period, come back, create
await ctx.setOffline(true); await p.waitForTimeout(16000); await ctx.setOffline(false);
out.screenAfterDrop = await p.evaluate(() => ['landing', 'lobby', 'hud'].find((id) => !document.getElementById(id).classList.contains('hidden')));
out.errText = await p.textContent('#landErr');
await p.waitForTimeout(1500);
if (out.screenAfterDrop === 'landing') { await p.tap('#create'); out.createAfterDrop = await inLobby(); if (!out.createAfterDrop) { await p.tap('#create'); out.createAfterDrop2 = await inLobby(); } }
// (c) short drop (inside grace), then leave + create
if (await inLobby(500)) {
  await ctx.setOffline(true); await p.waitForTimeout(4000); await ctx.setOffline(false); await p.waitForTimeout(4000);
  out.screenAfterShortDrop = await p.evaluate(() => ['landing', 'lobby', 'hud'].find((id) => !document.getElementById(id).classList.contains('hidden')));
  if (out.screenAfterShortDrop === 'lobby') { await p.tap('#leave'); await p.waitForTimeout(300); }
  await p.tap('#create'); out.createAfterShortDrop = await inLobby();
}
out.roomsOpen = await rooms();
out.err = await p.textContent('#landErr');
console.log(JSON.stringify(out, null, 1));
console.log(logs.filter((l) => !l.startsWith('log') && !l.includes('[vite]')).slice(-12).join('\n'));
await browser.close();
