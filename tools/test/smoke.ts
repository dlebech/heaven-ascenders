// Headless protocol smoke test: create a room, ready up, ascend, wiggle around, cast miracles.
import { Client } from '@colyseus/sdk';
const url = process.env.URL || 'http://localhost:2567';
const c = new Client(url);
const room: any = await c.create('heaven', { name: 'Bot', color: '#ffd24a' });
const fx: Record<string, number> = {};
room.onMessage('fx', (m: any[]) => { fx[m[0]] = (fx[m[0]] ?? 0) + 1; });
room.onMessage('toast', (m: any) => console.log('toast', m));
await new Promise((r) => setTimeout(r, 300));
console.log('code', room.state.code, 'phase', room.state.phase, 'host', room.state.hostId === room.sessionId);
const list = await (await fetch(url + '/api/rooms')).json();
console.log('rooms', JSON.stringify(list));
const c2 = new Client(url);
const room2: any = await c2.joinById(list[0].roomId, { name: 'Bot2', color: '#ffd24a' });
room2.onMessage('fx', () => {}); room2.onMessage('toast', () => {});
room2.send('ready', true);
await new Promise((r) => setTimeout(r, 200));
room.send('start');
const secs = Number(process.env.SECS || 40);
let k = 0;
const iv = setInterval(() => {
  k++;
  const a = k / 15;
  room.send('in', [Math.sin(a) * 0.6, Math.cos(a) * 0.6, Math.sin(a * 2), Math.cos(a * 2), 1]);
  room2.send('in', [0, 0, Math.cos(a), Math.sin(a), 1]);
  if (k % 60 === 0) room.send('dive');
  if (k % 100 === 50) room.send('miracle', [(k / 100 | 0) % 4, 8, 8]);
  if (k % 40 === 0) {
    const s = room.state; const me = s.players.get(room.sessionId);
    console.log(`t=${s.t.toFixed(1)} phase=${s.phase} wave=${s.wave} enemies=${s.enemies.size} shots=${s.shots.size} props=${s.props.size} mir=${s.miracles.size} me=(${me.x.toFixed(1)},${me.y.toFixed(1)},${me.z.toFixed(1)}) hp=${me.hp} alive=${me.alive} ammo=${me.ammo} kills=${me.kills} mercies=${s.mercies}`);
  }
}, 50);
setTimeout(() => { clearInterval(iv); console.log('fx', JSON.stringify(fx)); console.log('result', room.state.result); room.leave(); room2.leave(); setTimeout(() => process.exit(0), 300); }, secs * 1000);
