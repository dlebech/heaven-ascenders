// Flask protocol check: hurt self with a Wrath Bomb, drink, expect full heal and one flask used; then spill test.
import { Client } from '@colyseus/sdk';
const c = new Client(process.env.URL || 'http://localhost:2567');
const room: any = await c.create('heaven', { name: 'Flask' });
const fx: string[] = [];
room.onMessage('fx', (m: any[]) => { if (['drink', 'flask', 'spill'].includes(m[0])) fx.push(m[0]); });
room.onMessage('toast', () => {});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
await wait(300); room.send('start'); await wait(2800);
const me = () => room.state.players.get(room.sessionId);
room.send('miracle', [0, me().x + 3.4, me().z]); await wait(2500);
const hurt = me().hp;
room.send('flask'); await wait(300); const drinking = me().drinkUntil > 0; await wait(1300);
console.log(JSON.stringify({ hurt, drinking, healed: me().hp, flasks: me().flasks }));
// spill: drink while a bomb lands on us
await wait(4500); room.send('miracle', [0, me().x + 2.6, me().z]); await wait(2300);
const hurt2 = me().hp; room.send('miracle', [0, me().x + 2.6, me().z]);
await wait(6200); room.send('miracle', [0, me().x + 2.6, me().z]); await wait(900); room.send('flask'); await wait(1600);
console.log(JSON.stringify({ hurt2, hpNow: me().hp, flasks: me().flasks, alive: me().alive, fx }));
room.leave(); setTimeout(() => process.exit(0), 200);
