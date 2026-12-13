// Flask protocol check (no browser): a flask heals at once, the next one has to wait out the cooldown,
// and a revived Ascender comes back with a full set.
import { Client } from '@colyseus/sdk';
const c = new Client(process.env.URL || 'http://localhost:2567');
const room: any = await c.create('heaven', { name: 'Flask' });
const fx: string[] = [];
room.onMessage('fx', (m: any[]) => { if (['flask', 'pfall', 'mercy', 'revive'].includes(m[0])) fx.push(m[0]); });
room.onMessage('toast', () => {});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Mild: the first wave is two cherubs, which we can outlast
await wait(300); room.send('opts', { mapPick: 1, difficulty: 0 }); room.send('start'); await wait(2800);
const me = () => room.state.players.get(room.sessionId);
const res: Record<string, unknown> = {};
const full = me().flasks;
// hurt ourselves with a Wrath Bomb close by, then drink
room.send('miracle', [0, me().x + 2.6, me().z]); await wait(2300);
res.hurt = me().hp;
room.send('flask'); await wait(200);
res.healedAtOnce = me().hp === 100; res.oneUsed = me().flasks === full - 1; res.onCooldown = me().flaskAt > room.state.t + 6;
// hurt again (Wrath is back after 6 s) and try to drink inside the cooldown: refused
await wait(4500); room.send('miracle', [0, me().x + 2.6, me().z]); await wait(2300);
const hurt2 = me().hp; room.send('flask'); await wait(200);
res.refusedDuringCooldown = hurt2 < 100 && me().hp <= hurt2 + 3 && me().flasks === full - 1;
// once the cooldown is over it works again
while (room.state.t < me().flaskAt) await wait(200);
// health regenerates on Mild: make sure there is something to heal
if (me().hp > 85) { await wait(4000); room.send('miracle', [0, me().x + 2.6, me().z]); await wait(2300); }
const before = { alive: me().alive, hp: me().hp };
room.send('flask'); await wait(200);
// the first wave is nibbling by now, so hp is not compared exactly; null means we died first and nothing was checked
res.worksAfterCooldown = before.alive ? me().flasks === full - 2 && me().hp > before.hp : null;
// walk off the edge: solo, a Divine Mercy brings us back, and the flasks with us
for (let i = 0; i < 120 && me().alive; i++) { room.send('in', [1, 0, 1, 0, 0]); await wait(80); }
res.fell = !me().alive;
for (let i = 0; i < 80 && !me().alive; i++) await wait(100);
res.revived = me().alive; res.flasksRefilled = me().flasks === full; res.readyAtOnce = me().flaskAt === 0;
console.log(JSON.stringify(res, null, 1), fx.join(','));
if (process.env.DEBUG) console.log('end', room.state.phase, room.state.t, me().alive, me().hp, me().x, me().z, me().y, me().flasks, me().flaskAt, before);
await room.leave(); process.exit(0);
