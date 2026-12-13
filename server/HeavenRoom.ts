import { Room, type Client } from 'colyseus';
import { GameState, Player } from './schema.ts';
import { Game, FIXED_DT } from './Game.ts';
import { MAX_PLAYERS, PATCH_MS, PLAYER_COLORS, MAPS } from '../shared/constants.ts';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const usedCodes = new Set<string>();
function makeCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!usedCodes.has(c)) { usedCodes.add(c); return c; }
  }
}
const cleanName = (n: unknown) => (typeof n === 'string' ? n : '').replace(/[^\p{L}\p{N} _\-'.!]/gu, '').trim().slice(0, 14) || 'Ascender';
const cleanColor = (c: unknown) => (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c : PLAYER_COLORS[0]);

export class HeavenRoom extends Room<{ state: GameState }> {
  maxClients = MAX_PLAYERS;
  game!: Game;
  private acc = 0;

  private practice = false;

  onCreate(options: any) {
    // "Training Grounds" from the landing screen: a private solo room that starts straight away
    this.practice = !!options?.practice;
    const state = new GameState();
    state.phase = 'lobby';
    state.code = makeCode();
    state.result = '';
    state.length = 1; state.difficulty = 1; state.map = 0; state.mapPick = 0;
    this.setState(state);
    this.setPatchRate(PATCH_MS);
    this.game = new Game(state, (type, x, z, a, b) => {
      this.broadcast('fx', [type, Math.round(x * 10) / 10, Math.round(z * 10) / 10, a ?? 0, b ?? 0]);
    });
    if (this.practice) void this.setPrivate(true);
    this.updateMeta();

    this.onMessage('in', (client, m: number[]) => {
      if (!Array.isArray(m)) return;
      this.game.setInput(client.sessionId, +m[0] || 0, +m[1] || 0, +m[2] || 0, +m[3] || 0, !!m[4]);
    });
    this.onMessage('dive', (client) => this.game.dive(client.sessionId));
    this.onMessage('reload', (client) => this.game.reload(client.sessionId));
    this.onMessage('flask', (client) => this.game.flask(client.sessionId));
    this.onMessage('opts', (client, m: { length?: number; difficulty?: number; mapPick?: number }) => {
      if (client.sessionId !== this.state.hostId || this.state.phase !== 'lobby') return;
      if (m?.length === 0 || m?.length === 1 || m?.length === 2) this.state.length = m.length;
      if (m?.difficulty === 0 || m?.difficulty === 1 || m?.difficulty === 2) this.state.difficulty = m.difficulty;
      if (Number.isInteger(m?.mapPick) && m.mapPick! >= 0 && m.mapPick! <= MAPS.length) this.state.mapPick = m.mapPick!;
    });
    this.onMessage('miracle', (client, m: number[]) => {
      if (!Array.isArray(m)) return;
      this.game.castMiracle(client.sessionId, m[0] | 0, +m[1], +m[2]);
    });
    this.onMessage('ready', (client, v: boolean) => {
      const p = this.state.players.get(client.sessionId);
      if (p && this.state.phase === 'lobby') p.ready = !!v;
    });
    this.onMessage('profile', (client, m: { name?: string; color?: string }) => {
      const p = this.state.players.get(client.sessionId);
      if (!p || this.state.phase !== 'lobby') return;
      if (m?.name !== undefined) p.name = cleanName(m.name);
      if (m?.color !== undefined) p.color = cleanColor(m.color);
      this.updateMeta();
    });
    this.onMessage('tskip', () => this.game.tutorialSkip());
    this.onMessage('start', (client, m: { tutorial?: boolean }) => {
      if (client.sessionId !== this.state.hostId || this.state.phase !== 'lobby') return;
      let ok = true;
      this.state.players.forEach((p, id) => { if (id !== this.state.hostId && !p.ready) ok = false; });
      if (!ok) { client.send('toast', 'Everyone must be Ready first'); return; }
      this.game.start(!!m?.tutorial);
      this.state.phase = 'playing';
      this.lock();
      this.updateMeta();
    });
    this.onMessage('lobby', () => {
      if (this.state.phase !== 'ended' && !(this.state.phase === 'playing' && this.state.tutorial)) return;
      this.game.reset();
      this.state.players.forEach((p) => { p.ready = false; p.alive = false; });
      this.state.phase = 'lobby';
      this.unlock();
      this.updateMeta();
    });

    this.setSimulationInterval((dtMs) => {
      if (this.state.phase !== 'playing') { this.acc = 0; return; }
      this.acc += Math.min(dtMs, 200) / 1000;
      let n = 0;
      while (this.acc >= FIXED_DT && n++ < 5) {
        try { this.game.step(FIXED_DT); } catch (err) { console.error('[sim] step failed', err); }
        this.acc -= FIXED_DT;
      }
    }, 1000 / 60);
  }

  private updateMeta() {
    const host = this.state.players.get(this.state.hostId);
    void this.setMetadata({ code: this.state.code, host: host?.name ?? '', phase: this.state.phase, players: this.state.players.size, online: [...this.state.players.values()].filter((p) => p.connected).length, practice: this.practice });
  }

  onJoin(client: Client, options: any) {
    const p = new Player();
    p.name = cleanName(options?.name);
    const taken = new Set<string>();
    this.state.players.forEach((o) => taken.add(o.color));
    let color = cleanColor(options?.color);
    if (taken.has(color)) color = PLAYER_COLORS.find((c) => !taken.has(c)) ?? color;
    p.color = color;
    p.ready = false; p.connected = true; p.alive = false; p.hp = 0;
    this.state.players.set(client.sessionId, p);
    if (!this.state.hostId || !this.state.players.has(this.state.hostId)) this.state.hostId = client.sessionId;
    this.updateMeta();
    if (this.practice && this.state.phase === 'lobby') {
      this.game.start(true);
      this.state.phase = 'playing';
      this.lock();
    }
  }

  /** Flaky phone connections get a grace period to come back to the same seat. */
  onDrop(client: Client) {
    const p = this.state.players.get(client.sessionId);
    if (p) p.connected = false;
    this.game.setInput(client.sessionId, 0, 0, 0, 0, false);
    this.updateMeta();
    // long enough to hop to a chat app, share the code and come back
    this.allowReconnection(client, 180);
  }

  onReconnect(client: Client) {
    const p = this.state.players.get(client.sessionId);
    if (p) p.connected = true;
    this.updateMeta();
  }

  onLeave(client: Client) {
    this.game.removePlayer(client.sessionId);
    this.state.players.delete(client.sessionId);
    if (this.state.hostId === client.sessionId) {
      const next = this.state.players.keys().next();
      this.state.hostId = next.done ? '' : next.value;
    }
    if (this.state.players.size > 0) this.updateMeta();
  }

  onDispose() {
    usedCodes.delete(this.state.code);
  }
}
