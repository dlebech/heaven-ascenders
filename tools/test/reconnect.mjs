// A player's connection drops for AWAY seconds (as when sharing the code from another app); they must return to the same seat.
import { chromium } from 'playwright';
const AWAY = Number(process.env.AWAY || 45) * 1000;
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const mk = async (n) => { const c = await b.newContext({ viewport: { width: 844, height: 390 } }); const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto('http://localhost:5173'); await p.waitForSelector('#landing:not(.hidden)'); await p.fill('#name', n); return [p, c]; };
const [a, ca] = await mk('Host'); const [g] = await mk('Guest');
const rooms = async () => (await (await fetch('http://localhost:2567/api/rooms')).json());
const out = {};
await a.click('#create'); await a.waitForSelector('#lobby:not(.hidden)'); await a.waitForTimeout(2500);
const sid = await a.evaluate(() => window.__game.room.sessionId);
const drop = async (p, c) => { await c.setOffline(true); await p.evaluate(() => { const t = window.__game.room.connection.transport; (t.ws ?? t).close(); }); };
// 1) alone in the lobby, away: the lobby is hidden from the list, and the seat is still there on return
await drop(a, ca); await a.waitForTimeout(3000); out.hiddenWhileEmpty = (await rooms()).length === 0;
await a.waitForTimeout(AWAY); await ca.setOffline(false); await a.waitForTimeout(9000);
out.lobbyAfterAway = await a.isVisible('#lobby'); out.sameSeat = (await a.evaluate(() => window.__game.room?.sessionId)) === sid; out.listedAgain = (await rooms()).length === 1;
// 2) same thing mid-mission with a second player keeping the room going
await g.waitForSelector('.room:not([disabled])'); await g.click('.room'); await g.waitForSelector('#lobby:not(.hidden)'); await g.click('#ready'); await a.waitForTimeout(500);
await a.evaluate(() => window.__game.room.send('opts', { difficulty: 0 })); await a.click('#ascend'); await a.waitForSelector('#hud:not(.hidden)'); await a.waitForTimeout(2000);
await drop(a, ca); await a.waitForTimeout(AWAY); await ca.setOffline(false); await a.waitForTimeout(9000);
out.missionAfterAway = await a.evaluate((s) => { const r = window.__game.room; return !!r && r.sessionId === s && r.state.phase !== 'lobby' && r.state.players.get(s)?.connected === true; }, sid);
out.hudVisible = await a.isVisible('#hud');
console.log(JSON.stringify(out)); console.log('errors:', errors.length ? errors.join('\n') : 'none'); await b.close();
