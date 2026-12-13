import * as CANNON from 'cannon-es';
import {
  MAPS, type MapDef, PLATFORM_THICKNESS, KILL_Y, onPlatform, BEACON_RADIUS, EXTRACT_RADIUS, EXTRACT_SECONDS,
  PLAYER, ENEMY, EnemyType, EState, PropKind, PILLAR, BLOCK, ShotKind, MiracleKind, MState, MIRACLES,
  DIFFICULTY, LENGTHS, DIFFICULTIES, FLASK, TICK_RATE, TUTORIAL_STEPS,
  WeaponKind, WEAPONS, PICKUP, FLAME_FF, THROW, SHOCK,
} from '../shared/constants.ts';
import { Player, Enemy, Prop, Shot, Miracle, Objective, Pickup, type GameState } from './schema.ts';

const G_GROUND = 1, G_CHAR = 2, G_PROP = 4, G_BEACON = 8;
const GRAVITY = 26;
const q = (v: number) => Math.round(v * 100) / 100;
const rand = (a: number, b: number) => a + Math.random() * (b - a);

interface PRun {
  id: string; s: Player; body: CANNON.Body; inWorld: boolean;
  mx: number; mz: number; ax: number; az: number; fire: boolean;
  fireCd: number; knock: number; lastHurt: number; ffAt: Map<string, number>;
  lastHitBy: string; lastHitAt: number;
}
interface ERun {
  id: string; s: Enemy; body: CANNON.Body; type: EnemyType; hp: number;
  atkCd: number; timer: number; castCd: number; chargeCd: number; castFlip: boolean;
  dirX: number; dirZ: number; shieldHp: number; shieldUntil: number;
  lastHitBy: string; lastHitAt: number; strafe: number; hitSet: Set<number>;
}
interface PropRun { id: string; s: Prop; body: CANNON.Body; kind: PropKind; hp: number; loot: WeaponKind }
interface ShotRun { id: string; s: Shot; x: number; z: number; vx: number; vz: number; life: number; owner: string; kind: ShotKind; dmg: number; burned?: Set<string> }
interface PickupRun { id: string; s: Pickup; until: number }
interface MRun { id: string; s: Miracle; kind: MiracleKind; owner: string; body: CANNON.Body | null; state: MState; until: number; tx: number; tz: number }

/** Where two touching platforms meet: a stretch of shared edge, and the direction that leads across it. */
interface Portal { x0: number; z0: number; x1: number; z1: number; nx: number; nz: number }
/** Routes between the platforms of a map. next[a][b] is the platform to walk to first when going from a to b. */
interface Nav { next: number[][]; portal: (Portal | null)[][] }
const navCache = new Map<MapDef, Nav>();
function navFor(map: MapDef): Nav {
  let nav = navCache.get(map);
  if (nav) return nav;
  const pl = map.platforms, n = pl.length;
  const portal: (Portal | null)[][] = pl.map(() => new Array(n).fill(null));
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    if (a === b) continue;
    const A = pl[a], B = pl[b];
    const zlo = Math.max(A.z - A.d / 2, B.z - B.d / 2), zhi = Math.min(A.z + A.d / 2, B.z + B.d / 2);
    const xlo = Math.max(A.x - A.w / 2, B.x - B.w / 2), xhi = Math.min(A.x + A.w / 2, B.x + B.w / 2);
    for (const sgn of [1, -1]) {
      if (Math.abs(A.x + sgn * A.w / 2 - (B.x - sgn * B.w / 2)) < 0.05 && zhi - zlo > 2) { const x = A.x + sgn * A.w / 2; portal[a][b] = { x0: x, z0: zlo, x1: x, z1: zhi, nx: sgn, nz: 0 }; }
      if (Math.abs(A.z + sgn * A.d / 2 - (B.z - sgn * B.d / 2)) < 0.05 && xhi - xlo > 2) { const z = A.z + sgn * A.d / 2; portal[a][b] = { x0: xlo, z0: z, x1: xhi, z1: z, nx: 0, nz: sgn }; }
    }
  }
  // breadth-first from every destination, walking the links backwards
  const next: number[][] = pl.map(() => new Array(n).fill(-1));
  for (let dst = 0; dst < n; dst++) {
    next[dst][dst] = dst;
    const queue = [dst];
    while (queue.length) {
      const cur = queue.shift()!;
      for (let from = 0; from < n; from++) if (portal[from][cur] && next[from][dst] === -1) { next[from][dst] = cur; queue.push(from); }
    }
  }
  nav = { next, portal };
  navCache.set(map, nav);
  return nav;
}

export type FxFn = (type: string, x: number, z: number, a?: number, b?: number | string) => void;

export class Game {
  world!: CANNON.World;
  players = new Map<string, PRun>();
  enemies = new Map<string, ERun>();
  props = new Map<string, PropRun>();
  shots = new Map<string, ShotRun>();
  miracles = new Map<string, MRun>();
  pickups = new Map<string, PickupRun>();
  time = 0;
  running = false;
  private seq = 0;
  private nextWaveAt = 0;
  private massReviveAt = 0;
  private matGround = new CANNON.Material('ground');
  private matChar = new CANNON.Material('char');
  private matProp = new CANNON.Material('prop');
  private matBeacon = new CANNON.Material('beacon');
  private ray = new CANNON.RaycastResult();
  /** Collision events are queued and handled after world.step(): removing bodies mid-step corrupts cannon-es. */
  private pendingHits: { e: ERun; other: CANNON.Body }[] = [];

  /** The arena of the current mission. Rooms run side by side, so this is per game, not a module global. */
  private map = MAPS[0];
  private on(x: number, z: number, margin = 0) { return onPlatform(this.map.platforms, x, z, margin); }

  tutorial = false;
  private tcount = 0;
  private fx: FxFn;

  constructor(private state: GameState, rawFx: FxFn) {
    this.fx = (type, x, z, a, b) => { rawFx(type, x, z, a, b); if (this.tutorial) this.tutorialEvent(type, a ?? 0, b ?? 0); };
    this.buildWorld();
  }

  // ---------------------------------------------------------------- setup
  private buildWorld() {
    const w = new CANNON.World({ gravity: new CANNON.Vec3(0, -GRAVITY, 0) });
    w.broadphase = new CANNON.SAPBroadphase(w);
    w.allowSleep = true;
    (w.solver as CANNON.GSSolver).iterations = 8;
    w.defaultContactMaterial.friction = 0.4;
    w.defaultContactMaterial.restitution = 0.05;
    w.addContactMaterial(new CANNON.ContactMaterial(this.matChar, this.matGround, { friction: 0, restitution: 0 }));
    w.addContactMaterial(new CANNON.ContactMaterial(this.matChar, this.matChar, { friction: 0, restitution: 0.2 }));
    w.addContactMaterial(new CANNON.ContactMaterial(this.matChar, this.matProp, { friction: 0.0, restitution: 0.05 }));
    w.addContactMaterial(new CANNON.ContactMaterial(this.matProp, this.matGround, { friction: 0.3, restitution: 0.1 }));
    w.addContactMaterial(new CANNON.ContactMaterial(this.matProp, this.matProp, { friction: 0.4, restitution: 0.1 }));
    w.addContactMaterial(new CANNON.ContactMaterial(this.matBeacon, this.matGround, { friction: 0.5, restitution: 0.55 }));
    w.addContactMaterial(new CANNON.ContactMaterial(this.matBeacon, this.matProp, { friction: 0.3, restitution: 0.5 }));
    for (const p of this.map.platforms) {
      const b = new CANNON.Body({ mass: 0, material: this.matGround, collisionFilterGroup: G_GROUND, collisionFilterMask: G_CHAR | G_PROP | G_BEACON });
      b.addShape(new CANNON.Box(new CANNON.Vec3(p.w / 2, PLATFORM_THICKNESS / 2, p.d / 2)));
      b.position.set(p.x, -PLATFORM_THICKNESS / 2, p.z);
      w.addBody(b);
    }
    this.world = w;
  }

  private nid(prefix: string) { return prefix + (++this.seq).toString(36); }

  /** Clears everything and returns to an empty arena. */
  reset() {
    this.running = false;
    this.players.clear(); this.enemies.clear(); this.props.clear(); this.shots.clear(); this.miracles.clear(); this.pickups.clear(); this.pendingHits = [];
    const st = this.state;
    st.enemies.clear(); st.props.clear(); st.shots.clear(); st.miracles.clear(); st.objectives.clear(); st.pickups.clear();
    this.buildWorld();
    this.tutorial = false; st.tutorial = false; st.tstep = 0; st.markR = 0; this.tutorialNextAt = 0;
    this.time = 0; st.t = 0; st.wave = 0; st.stage = 0; st.extract = 0; st.result = '';
  }

  /** A mission is played on the host's map, or a random one if they left it on Random. Training is always on the first. */
  start(tutorial = false) {
    const pick = this.state.mapPick;
    const mi = tutorial ? 0 : MAPS[pick - 1] ? pick - 1 : Math.floor(Math.random() * MAPS.length);
    this.map = MAPS[mi]; this.state.map = mi;
    this.reset();
    this.tutorial = tutorial; this.state.tutorial = tutorial;
    const st = this.state;
    const n = Math.max(1, st.players.size);
    const len = LENGTHS[st.length] ?? LENGTHS[1], diff = DIFFICULTIES[st.difficulty] ?? DIFFICULTIES[1];
    st.mercies = Math.max(0, (n === 1 ? 3 : 2) + diff.mercies);
    // props
    for (const [x, z] of this.map.pillars) this.addProp(PropKind.Pillar, x, z);
    for (const [x, z, y] of this.map.blocks) this.addProp(PropKind.Block, x, z, y);
    // a share of the blocks hold a weapon, machine guns and flamethrowers in turn
    const blocks = [...this.props.values()].filter((pr) => pr.kind === PropKind.Block).sort(() => Math.random() - 0.5);
    const first = Math.random() < 0.5 ? 0 : 1;
    blocks.slice(0, Math.round(blocks.length * PICKUP.chance)).forEach((pr, k) => { pr.loot = (k + first) % 2 ? WeaponKind.Flamethrower : WeaponKind.MachineGun; });

    // objectives
    const sites = tutorial ? [] : [...this.map.beacons].sort(() => Math.random() - 0.5).slice(0, len.beacons);
    sites.forEach((s, i) => {
      const o = new Objective(); o.x = s.x; o.z = s.z; o.progress = 0; o.active = false;
      st.objectives.set('o' + i, o);
    });
    // players
    let i = 0;
    st.players.forEach((s, id) => {
      const a = (i++ / n) * Math.PI * 2;
      s.kills = 0; s.ff = 0; s.deaths = 0; s.falls = 0; s.revives = 0; s.extracted = false;
      s.cd0 = s.cd1 = s.cd2 = s.cd3 = s.cd4 = 0; s.flasks = tutorial ? FLASK.start : diff.flasks; s.flaskAt = 0;
      this.addPlayer(id, s, Math.sin(a) * 3, Math.cos(a) * 3);
    });
    this.nextWaveAt = tutorial ? 1e9 : 5;
    this.massReviveAt = 0;
    this.running = true;
    if (tutorial) { st.mercies = 0; this.setTutorialStep(0); }
  }

  private charBody(radius: number, mass: number, x: number, y: number, z: number) {
    const b = new CANNON.Body({
      mass, material: this.matChar, fixedRotation: true, linearDamping: 0.02,
      collisionFilterGroup: G_CHAR, collisionFilterMask: G_GROUND | G_CHAR | G_PROP, allowSleep: false,
    });
    b.addShape(new CANNON.Sphere(radius));
    b.position.set(x, y, z);
    b.updateMassProperties();
    return b;
  }

  addPlayer(id: string, s: Player, x: number, z: number) {
    const body = this.charBody(PLAYER.radius, 5, x, PLAYER.radius + 0.05, z);
    const p: PRun = {
      id, s, body, inWorld: true, mx: 0, mz: 0, ax: 0, az: 1, fire: false, fireCd: 0, knock: 0, lastHurt: -99,
      ffAt: new Map(), lastHitBy: '', lastHitAt: -99,
    };
    (body as any).ref = { k: 'p', o: p };
    this.world.addBody(body);
    this.players.set(id, p);
    s.hp = PLAYER.hp; s.alive = true; s.ammo = PLAYER.mag; s.reloadUntil = 0; s.diveUntil = 0;
    s.invulnUntil = this.time + 2; s.x = x; s.y = 0; s.z = z; s.rot = 0;
    s.weapon = WeaponKind.Rifle; s.weaponUntil = 0;
  }

  removePlayer(id: string) {
    const p = this.players.get(id);
    if (!p) return;
    if (p.inWorld) this.world.removeBody(p.body);
    this.players.delete(id);
  }

  private addProp(kind: PropKind, x: number, z: number, y?: number) {
    const def = kind === PropKind.Pillar ? PILLAR : BLOCK;
    const body = new CANNON.Body({
      mass: def.mass, material: this.matProp, collisionFilterGroup: G_PROP,
      collisionFilterMask: G_GROUND | G_CHAR | G_PROP | G_BEACON, angularDamping: 0.3, linearDamping: 0.08,
      sleepSpeedLimit: 0.25, sleepTimeLimit: 0.6,
    });
    body.addShape(new CANNON.Box(new CANNON.Vec3(...def.half)));
    body.position.set(x, y ?? def.half[1] + 0.01, z);
    if (kind === PropKind.Block) body.quaternion.setFromEuler(0, rand(0, Math.PI), 0);
    if (y === undefined) body.sleep();
    const s = new Prop(); s.kind = kind; s.hp = kind === PropKind.Block ? BLOCK.hp : 0;
    const id = this.nid('r');
    const pr: PropRun = { id, s, body, kind, hp: s.hp, loot: WeaponKind.Rifle };
    (body as any).ref = { k: 'r', o: pr };
    this.world.addBody(body);
    this.props.set(id, pr);
    this.syncProp(pr, true);
    this.state.props.set(id, s);
  }

  private syncProp(pr: PropRun, force = false) {
    if (!force && pr.body.sleepState === CANNON.Body.SLEEPING) return;
    const s = pr.s, b = pr.body;
    s.x = q(b.position.x); s.y = q(b.position.y); s.z = q(b.position.z);
    s.qx = Math.round(b.quaternion.x * 500) / 500; s.qy = Math.round(b.quaternion.y * 500) / 500;
    s.qz = Math.round(b.quaternion.z * 500) / 500; s.qw = Math.round(b.quaternion.w * 500) / 500;
  }

  // ---------------------------------------------------------------- input API
  setInput(id: string, mx: number, mz: number, ax: number, az: number, fire: boolean) {
    const p = this.players.get(id);
    if (!p) return;
    const ml = Math.hypot(mx, mz);
    if (ml > 1) { mx /= ml; mz /= ml; }
    p.mx = Number.isFinite(mx) ? mx : 0; p.mz = Number.isFinite(mz) ? mz : 0;
    const al = Math.hypot(ax, az);
    if (al > 0.01 && Number.isFinite(al)) { p.ax = ax / al; p.az = az / al; }
    p.fire = !!fire;
  }

  dive(id: string) {
    const p = this.players.get(id);
    if (!p || !p.s.alive || !this.running) return;
    if (this.time < p.s.diveUntil + PLAYER.diveCooldown - 0.45) return;
    let dx = p.mx, dz = p.mz;
    if (Math.hypot(dx, dz) < 0.2) { dx = p.ax; dz = p.az; }
    const l = Math.hypot(dx, dz) || 1;
    p.body.velocity.set((dx / l) * 17, 5.5, (dz / l) * 17);
    p.knock = 0.42;
    p.s.diveUntil = q(this.time + 0.45);
    this.fx('dive', p.body.position.x, p.body.position.z);
  }

  /** Ambrosia Flask: heals to full at once, then the next one has to wait out FLASK.cooldown. */
  flask(id: string) {
    const p = this.players.get(id);
    if (!p || !p.s.alive || !this.running || p.s.flasks <= 0 || p.s.hp >= PLAYER.hp || this.time < p.s.flaskAt) return;
    if (!this.tutorial) p.s.flasks--;
    p.s.hp = PLAYER.hp;
    p.s.flaskAt = q(this.time + (this.tutorial ? 2 : FLASK.cooldown));
    this.fx('flask', p.body.position.x, p.body.position.z, 0, id);
  }

  reload(id: string) {
    const p = this.players.get(id);
    if (!p || !p.s.alive || p.s.ammo >= PLAYER.mag || p.s.reloadUntil > this.time || p.s.weapon !== WeaponKind.Rifle) return;
    p.s.reloadUntil = q(this.time + PLAYER.reload);
    this.fx('reload', p.body.position.x, p.body.position.z, 0, id);
  }

  castMiracle(id: string, kind: number, tx: number, tz: number) {
    const p = this.players.get(id);
    const def = MIRACLES[kind];
    if (!p || !def || !p.s.alive || !this.running) return;
    if (!Number.isFinite(tx) || !Number.isFinite(tz)) return;
    const cdKey = ('cd' + kind) as 'cd0' | 'cd1' | 'cd2' | 'cd3' | 'cd4';
    if (p.s[cdKey] > this.time) return;
    p.s[cdKey] = q(this.time + (this.tutorial ? 2 : def.cooldown));
    if (kind === MiracleKind.Shock) { this.shockwave(p); return; }
    const px = p.body.position.x, pz = p.body.position.z;
    let dx = tx - px, dz = tz - pz;
    let d = Math.hypot(dx, dz);
    if (d < 0.01) { dx = p.ax; dz = p.az; d = 1; }
    const dist = Math.min(THROW.max, Math.max(THROW.min, d));
    dx = (dx / d) * dist; dz = (dz / d) * dist;
    const T = 0.5 + dist * 0.035;
    const y0 = 1.5;
    // The beacon flies over blocks and pillars and sticks where it lands, so it ends up where it was aimed.
    const body = new CANNON.Body({
      mass: 1, material: this.matBeacon, collisionFilterGroup: G_BEACON, collisionFilterMask: G_GROUND,
      linearDamping: 0, angularDamping: 0.4, allowSleep: false,
    });
    body.addShape(new CANNON.Sphere(0.28));
    body.position.set(px + (dx / dist) * 0.7, y0, pz + (dz / dist) * 0.7);
    body.velocity.set(dx / T, (0.3 - y0) / T + 0.5 * GRAVITY * T, dz / T);
    body.angularVelocity.set(rand(-8, 8), rand(-8, 8), rand(-8, 8));
    this.world.addBody(body);
    const s = new Miracle(); s.kind = kind; s.state = MState.Fly; s.radius = def.radius;
    s.x = q(body.position.x); s.y = q(body.position.y); s.z = q(body.position.z);
    const mid = this.nid('m');
    const until = this.time + T;
    s.until = q(until);
    this.miracles.set(mid, { id: mid, s, kind, owner: id, body, state: MState.Fly, until, tx: px + dx, tz: pz + dz });
    this.state.miracles.set(mid, s);
    this.fx('throw', px, pz, kind, id);
  }

  /** Holy Shockwave: goes off around the caster and flings enemies away. Players are neither hurt nor moved. */
  private shockwave(p: PRun) {
    const def = MIRACLES[MiracleKind.Shock];
    const x = p.body.position.x, y = p.body.position.y, z = p.body.position.z;
    this.fx('boom', x, z, def.radius, MiracleKind.Shock);
    for (const e of [...this.enemies.values()]) {
      const b = e.body, mass = ENEMY[e.type].mass;
      const dx = b.position.x - x, dz = b.position.z - z, d = Math.hypot(dx, dz);
      if (d > def.radius + ENEMY[e.type].radius || Math.abs(b.position.y - y) > 4) continue;
      if (e.type !== EnemyType.Golem) {
        const nx = d > 0.05 ? dx / d : p.ax, nz = d > 0.05 ? dz / d : p.az;
        const push = SHOCK.push * Math.min(1, Math.max(0.45, 1.6 / mass));
        b.velocity.set(nx * push, 5.5, nz * push);
        (e as any).knock = 0.9;
      }
      this.damageEnemy(e, SHOCK.damage, p.id);
    }
  }

  // ---------------------------------------------------------------- damage
  private damagePlayer(p: PRun, dmg: number, attacker: string, cause = '') {
    if (!p.s.alive || this.time < p.s.invulnUntil || dmg <= 0) return;
    if (!attacker && !this.tutorial) dmg *= this.diff().dmg;   // enemy damage scales with difficulty; teammates' does not
    p.s.hp = Math.max(this.tutorial ? 1 : 0, Math.round(p.s.hp - dmg));   // nobody dies in training
    p.lastHurt = this.time;
    if (attacker && attacker !== p.id && this.players.has(attacker)) {
      const last = p.ffAt.get(attacker) ?? -99;
      if (this.time - last > 1.5) {
        p.ffAt.set(attacker, this.time);
        this.players.get(attacker)!.s.ff++;
        this.fx('ff', p.body.position.x, p.body.position.z, 0, attacker);
      }
    }
    this.fx('phit', p.body.position.x, p.body.position.z, dmg, p.id);
    if (p.s.hp <= 0) this.killPlayer(p, false, cause);
  }

  private killPlayer(p: PRun, fell: boolean, cause = '') {
    if (!p.s.alive) return;
    p.s.alive = false; p.s.hp = 0; p.s.deaths++; p.s.weapon = WeaponKind.Rifle; p.s.weaponUntil = 0;
    if (fell) p.s.falls++;
    if (p.inWorld) { this.world.removeBody(p.body); p.inWorld = false; }
    this.fx(fell ? 'pfall' : 'pdie', p.body.position.x, p.body.position.z, 0, p.id);
    void cause;
  }

  private revivePlayer(p: PRun, x: number, z: number) {
    p.body.position.set(x, PLAYER.radius + 0.1, z);
    p.body.velocity.setZero();
    if (!p.inWorld) { this.world.addBody(p.body); p.inWorld = true; }
    p.s.alive = true; p.s.hp = PLAYER.hp; p.s.ammo = PLAYER.mag; p.s.reloadUntil = 0;
    // back with a full set of flasks, ready to use
    p.s.flasks = this.tutorial ? FLASK.max : this.diff().flasks; p.s.flaskAt = 0;
    p.s.invulnUntil = q(this.time + 2.5);
    p.knock = 0;
    this.fx('revive', x, z, 0, p.id);
  }

  private damageEnemy(e: ERun, dmg: number, attacker: string, bullet = false) {
    if (e.hp <= 0) return;
    if (attacker) { e.lastHitBy = attacker; e.lastHitAt = this.time; }
    if (e.shieldHp > 0) {
      e.shieldHp -= dmg;
      if (e.shieldHp <= 0) { e.s.shield = false; this.fx('shieldpop', e.body.position.x, e.body.position.z); }
      return;
    }
    if (bullet && e.type === EnemyType.Golem && e.s.state !== EState.Stun) dmg *= 0.4;
    e.hp -= dmg;
    e.s.hp = Math.max(0, Math.round(e.hp));
    if (e.hp <= 0) this.killEnemy(e, false);
  }

  private killEnemy(e: ERun, fell: boolean) {
    if (!this.enemies.has(e.id)) return;
    if (e.lastHitBy && this.time - e.lastHitAt < 6) {
      const p = this.players.get(e.lastHitBy);
      if (p) p.s.kills++;
    }
    this.fx(fell ? 'efall' : 'edie', e.body.position.x, e.body.position.z, e.type);
    this.world.removeBody(e.body);
    this.enemies.delete(e.id);
    this.state.enemies.delete(e.id);
  }

  private breakProp(pr: PropRun) {
    if (!this.props.has(pr.id)) return;
    const x = pr.body.position.x, z = pr.body.position.z;
    this.fx('break', x, z, pr.kind);
    this.world.removeBody(pr.body);
    this.props.delete(pr.id);
    this.state.props.delete(pr.id);
    if (pr.loot !== WeaponKind.Rifle && pr.body.position.y > -1 && this.on(x, z, 0.6)) {
      const s = new Pickup(); s.kind = pr.loot; s.x = q(x); s.z = q(z);
      const until = this.time + PICKUP.life; s.until = q(until);
      const id = this.nid('k');
      this.pickups.set(id, { id, s, until });
      this.state.pickups.set(id, s);
    }
  }

  /** Walking over a dropped weapon swaps it in for PICKUP.duration seconds. */
  private stepPickups() {
    for (const pk of [...this.pickups.values()]) {
      let taker: PRun | null = null;
      for (const p of this.players.values()) {
        if (p.s.alive && p.body.position.y < 2.5 && Math.hypot(p.body.position.x - pk.s.x, p.body.position.z - pk.s.z) < PICKUP.radius) { taker = p; break; }
      }
      if (taker) {
        const s = taker.s;
        s.weapon = pk.s.kind; s.weaponUntil = q(this.time + PICKUP.duration);
        s.reloadUntil = 0; s.ammo = PLAYER.mag; taker.fireCd = 0;
        this.fx('pickup', pk.s.x, pk.s.z, pk.s.kind, taker.id);
      }
      if (taker || this.time >= pk.until) { this.pickups.delete(pk.id); this.state.pickups.delete(pk.id); }
    }
  }

  /** Radial damage + physics shockwave. Hits everyone. Friendly fire is very much ON. */
  explode(x: number, z: number, radius: number, damage: number, power: number, owner: string, kind: number) {
    this.fx('boom', x, z, radius, kind);
    const shove = (b: CANNON.Body, mass: number, isChar: boolean) => {
      const dx = b.position.x - x, dz = b.position.z - z;
      const d = Math.hypot(dx, dz);
      if (d > radius + 1 || Math.abs(b.position.y) > 6) return -1;
      const f = Math.max(0.25, 1 - d / (radius + 1));
      const mf = Math.min(1.5, Math.max(0.16, 5 / mass));
      const nx = d > 0.05 ? dx / d : rand(-1, 1), nz = d > 0.05 ? dz / d : rand(-1, 1);
      b.wakeUp();
      b.velocity.x += nx * power * f * mf;
      b.velocity.z += nz * power * f * mf;
      b.velocity.y += power * f * mf * (isChar ? 0.55 : 0.4);
      if (!isChar) b.angularVelocity.set(rand(-5, 5) * f, rand(-3, 3) * f, rand(-5, 5) * f);
      return f;
    };
    for (const p of this.players.values()) {
      if (!p.s.alive) continue;
      const f = shove(p.body, 5, true);
      if (f < 0) continue;
      p.knock = Math.max(p.knock, 0.9);
      p.lastHitBy = owner; p.lastHitAt = this.time;
      this.damagePlayer(p, damage * f * 0.6, owner, 'boom');
    }
    for (const e of [...this.enemies.values()]) {
      const f = shove(e.body, ENEMY[e.type].mass, true);
      if (f < 0) continue;
      if (e.type !== EnemyType.Golem) e.timer = Math.max(e.timer, 0), (e as any).knock = 0.9;
      else if (e.s.state === EState.Charge || e.s.state === EState.Windup) { e.s.state = EState.Stun; e.timer = 1.2; }
      this.damageEnemy(e, damage * f, owner);
    }
    for (const pr of [...this.props.values()]) {
      const f = shove(pr.body, pr.kind === PropKind.Pillar ? PILLAR.mass : BLOCK.mass, false);
      if (f < 0) continue;
      if (pr.kind === PropKind.Block) {
        pr.hp -= damage * f; pr.s.hp = Math.max(0, Math.round(pr.hp));
        if (pr.hp <= 0) this.breakProp(pr);
      }
    }
  }

  // ---------------------------------------------------------------- spawning
  private diff() { return DIFFICULTIES[this.state.difficulty] ?? DIFFICULTIES[1]; }
  private scale() { return DIFFICULTY[Math.min(4, Math.max(1, this.players.size)) - 1] * (DIFFICULTIES[this.state.difficulty] ?? DIFFICULTIES[1]).budget; }

  private spawnPoint(): [number, number] {
    let best: [number, number] = [0, -34], bestD = -1;
    for (let i = 0; i < 24; i++) {
      const pl = this.map.platforms[Math.floor(Math.random() * this.map.platforms.length)];
      // bias toward the edges
      const ex = Math.random() < 0.5 ? (Math.random() < 0.5 ? -1 : 1) * (pl.w / 2 - 2.5) : rand(-pl.w / 2 + 2.5, pl.w / 2 - 2.5);
      const ez = Math.random() < 0.5 ? (Math.random() < 0.5 ? -1 : 1) * (pl.d / 2 - 2.5) : rand(-pl.d / 2 + 2.5, pl.d / 2 - 2.5);
      const x = pl.x + ex, z = pl.z + ez;
      let dmin = 999;
      for (const p of this.players.values()) if (p.s.alive) dmin = Math.min(dmin, Math.hypot(p.body.position.x - x, p.body.position.z - z));
      if (dmin > 13 && dmin < 40) return [x, z];
      if (dmin > bestD) { bestD = dmin; best = [x, z]; }
    }
    return best;
  }

  spawnEnemy(type: EnemyType, x: number, z: number, y = rand(13, 18)) {
    const def = ENEMY[type];
    const body = this.charBody(def.radius, def.mass, x, y, z);
    const s = new Enemy(); s.type = type; s.hp = def.hp; s.state = EState.Falling; s.shield = false;
    s.x = q(x); s.y = q(y); s.z = q(z); s.rot = 0;
    const id = this.nid('e');
    const e: ERun = {
      id, s, body, type, hp: def.hp, atkCd: rand(0.3, 1.2), timer: 0, castCd: rand(3, 6), chargeCd: rand(2, 4), castFlip: Math.random() < 0.5,
      dirX: 0, dirZ: 1, shieldHp: 0, shieldUntil: 0, lastHitBy: '', lastHitAt: -99, strafe: Math.random() < 0.5 ? -1 : 1, hitSet: new Set(),
    };
    (body as any).ref = { k: 'e', o: e };
    if (type === EnemyType.Golem) body.addEventListener('collide', (ev: any) => { if (e.s.state === EState.Charge) this.pendingHits.push({ e, other: ev.body }); });
    this.world.addBody(body);
    this.enemies.set(id, e);
    this.state.enemies.set(id, s);
    return e;
  }

  private enemyCap() { return 10 + 8 * this.players.size; }

  spawnWave(bonus = 1) {
    const st = this.state;
    st.wave = Math.min(250, st.wave + 1);
    const wave = st.wave;
    let budget = (6 + wave * 2.4) * this.scale() * bonus;
    const count = (t: EnemyType) => { let c = 0; for (const e of this.enemies.values()) if (e.type === t) c++; return c; };
    const packs: EnemyType[][] = [];
    const d = this.tutorial ? DIFFICULTIES[1] : this.diff();
    if (wave >= d.golemWave && wave % 3 === 0 && count(EnemyType.Golem) < (d.maxGolems || 1 + Math.floor(this.players.size / 2))) {
      packs.push([EnemyType.Golem]); budget *= 0.65;
    }
    if (wave >= d.weaverWave && wave % 2 === 0 && count(EnemyType.Weaver) < 2) {
      packs.push([EnemyType.Weaver]); budget -= ENEMY[EnemyType.Weaver].cost * 0.6;
    }
    if (wave >= 2) {
      let n = Math.min(4, Math.floor((budget * 0.4) / ENEMY[EnemyType.Spitter].cost));
      if (n < 1 && wave >= 2) n = 1;
      const pack: EnemyType[] = [];
      for (let i = 0; i < n; i++) pack.push(EnemyType.Spitter);
      packs.push(pack); budget -= n * ENEMY[EnemyType.Spitter].cost;
    }
    let cherubs = Math.max(2, Math.round(budget));
    while (cherubs > 0) {
      const n = Math.min(cherubs, 5);
      packs.push(new Array(n).fill(EnemyType.Cherub));
      cherubs -= n;
    }
    const cap = this.enemyCap();
    for (const pack of packs) {
      const [cx, cz] = this.spawnPoint();
      for (const t of pack) {
        if (this.enemies.size >= cap && t === EnemyType.Cherub) break;
        let x = cx + rand(-2.5, 2.5), z = cz + rand(-2.5, 2.5);
        if (!this.on(x, z, 1.5)) { x = cx; z = cz; }
        this.spawnEnemy(t, x, z);
      }
      this.fx('spawn', cx, cz, pack[0]);
    }
    this.fx('wave', 0, 0, wave);
  }

  // ---------------------------------------------------------------- golem
  private golemCollide(e: ERun, other: CANNON.Body) {
    if (e.s.state !== EState.Charge) return;
    const ref = (other as any).ref;
    if (!ref || e.hitSet.has(other.id)) return;
    e.hitSet.add(other.id);
    const gx = e.body.position.x, gz = e.body.position.z;
    const side = (other.position.x - gx) * -e.dirZ + (other.position.z - gz) * e.dirX > 0 ? 1 : -1;
    const lx = e.dirX * 0.8 + -e.dirZ * side * 0.6, lz = e.dirZ * 0.8 + e.dirX * side * 0.6;
    if (ref.k === 'p') {
      const p = ref.o as PRun;
      other.velocity.set(lx * 24, 9, lz * 24);
      p.knock = 1.1;
      this.damagePlayer(p, 34, '', 'golem');
      this.fx('bonk', other.position.x, other.position.z, 1);
    } else if (ref.k === 'e') {
      const o = ref.o as ERun;
      if (o.type === EnemyType.Golem) return;
      other.velocity.set(lx * 22, 10, lz * 22);
      (o as any).knock = 1.2;
      this.damageEnemy(o, 30, '');
      this.fx('bonk', other.position.x, other.position.z, 0);
    } else if (ref.k === 'r') {
      const pr = ref.o as PropRun;
      other.wakeUp();
      if (pr.kind === PropKind.Block) {
        this.breakProp(pr);
      } else {
        other.velocity.set(lx * 11, 4, lz * 11);
        other.angularVelocity.set(lz * 5, rand(-2, 2), -lx * 5);
        // slamming a pillar staggers the golem
        e.s.state = EState.Stun; e.timer = 1.8;
        e.body.velocity.scale(0.3, e.body.velocity);
      }
      this.fx('bonk', other.position.x, other.position.z, 2);
    }
  }

  // ---------------------------------------------------------------- step
  step(dt: number) {
    if (!this.running) return;
    this.time += dt;
    const t = this.time;

    this.stepPlayers(dt);
    this.stepEnemies(dt);
    this.stepShots(dt);
    this.stepMiracles(dt);
    this.stepPickups();

    this.world.step(dt / 2);
    this.world.step(dt / 2);
    if (this.pendingHits.length) {
      const hits = this.pendingHits; this.pendingHits = [];
      for (const h of hits) if (this.enemies.has(h.e.id) && h.other.world) this.golemCollide(h.e, h.other);
    }

    // ---- post-physics sync
    for (const p of this.players.values()) {
      if (!p.s.alive) continue;
      const b = p.body;
      if (b.position.y < KILL_Y) {
        if (p.lastHitBy && t - p.lastHitAt < 5 && p.lastHitBy !== p.id && this.players.has(p.lastHitBy)) {
          this.players.get(p.lastHitBy)!.s.ff++;
          this.fx('ff', b.position.x, b.position.z, 1, p.lastHitBy);
        }
        if (this.tutorial) {   // training: a gentle beam back to the middle
          b.position.set(rand(-2, 2), 6, rand(-2, 2)); b.velocity.setZero(); p.knock = 0; p.s.invulnUntil = q(t + 1.5);
          this.fx('revive', b.position.x, b.position.z, 0, p.id);
          continue;
        }
        this.killPlayer(p, true);
        continue;
      }
      p.s.x = q(b.position.x); p.s.y = q(b.position.y - PLAYER.radius); p.s.z = q(b.position.z);
      p.s.rot = q(Math.atan2(p.ax, p.az));
    }
    for (const e of [...this.enemies.values()]) {
      const b = e.body;
      if (b.position.y < KILL_Y) { this.killEnemy(e, true); continue; }
      e.s.x = q(b.position.x); e.s.y = q(b.position.y - ENEMY[e.type].radius); e.s.z = q(b.position.z);
      e.s.rot = q(Math.atan2(e.dirX, e.dirZ));
    }
    for (const pr of [...this.props.values()]) {
      if (pr.body.position.y < KILL_Y) {
        this.world.removeBody(pr.body); this.props.delete(pr.id); this.state.props.delete(pr.id);
        continue;
      }
      this.syncProp(pr);
    }

    if (this.tutorial) this.stepTutorial(dt);
    else { this.stepObjectives(dt); this.stepDirector(); }
    this.state.t = q(t);
  }

  private grounded(b: CANNON.Body, r: number) {
    return b.position.y < r + 0.25 && b.position.y > r - 0.4 && Math.abs(b.velocity.y) < 4 && this.on(b.position.x, b.position.z, -r * 0.7);
  }

  private stepPlayers(dt: number) {
    const t = this.time;
    for (const p of this.players.values()) {
      const s = p.s;
      if (!s.alive) continue;
      const b = p.body;
      const g = this.grounded(b, PLAYER.radius);
      p.knock = Math.max(0, p.knock - dt);
      const ctl = !g ? 0.03 : p.knock > 0 ? 0.05 : 0.38;
      const firingSlow = p.fire ? 0.82 : 1;
      b.velocity.x += (p.mx * PLAYER.speed * firingSlow - b.velocity.x) * ctl;
      b.velocity.z += (p.mz * PLAYER.speed * firingSlow - b.velocity.z) * ctl;

      // reload
      if (s.reloadUntil > 0 && t >= s.reloadUntil) { s.reloadUntil = 0; s.ammo = PLAYER.mag; }
      // fire. A picked-up weapon needs no ammo: it runs out on a timer and the rifle comes back.
      if (s.weapon !== WeaponKind.Rifle && t >= s.weaponUntil) { s.weapon = WeaponKind.Rifle; s.weaponUntil = 0; }
      const special = s.weapon !== WeaponKind.Rifle;
      const w = WEAPONS[s.weapon] ?? WEAPONS[0];
      p.fireCd -= dt;
      if (p.fire && p.fireCd <= 0 && (special || s.reloadUntil === 0) && t > s.diveUntil) {
        if (special || s.ammo > 0) {
          // fast weapons carry the remainder over, so their rate is not rounded up to whole ticks
          p.fireCd = special ? Math.max(p.fireCd, -dt) + w.interval : w.interval;
          if (!special) s.ammo--;
          const flame = s.weapon === WeaponKind.Flamethrower;
          const spread = rand(-w.spread, w.spread);
          const cs = Math.cos(spread), sn = Math.sin(spread);
          const dx = p.ax * cs - p.az * sn, dz = p.ax * sn + p.az * cs;
          const sp = w.speed * (flame ? rand(0.85, 1.1) : 1);
          this.addShot(flame ? ShotKind.Flame : ShotKind.Bullet, b.position.x + dx * 0.9, b.position.z + dz * 0.9, dx * sp, dz * sp, w.life, p.id, w.damage);
          // recoil: tiny, but it adds up on the edge of a cloud
          if (!flame) { b.velocity.x -= dx * 0.25; b.velocity.z -= dz * 0.25; }
        }
        if (!special && s.ammo <= 0) { s.reloadUntil = q(t + PLAYER.reload); this.fx('reload', b.position.x, b.position.z, 0, p.id); }
      }
      // regen
      if (s.hp < PLAYER.hp && t - p.lastHurt > this.diff().regenDelay) {
        (p as any).regen = ((p as any).regen ?? 0) + dt * 7;
        if ((p as any).regen >= 1) { s.hp = Math.min(PLAYER.hp, s.hp + 1); (p as any).regen -= 1; }
      }
    }
  }

  private nearestPlayer(x: number, z: number): PRun | null {
    let best: PRun | null = null, bd = 1e9;
    for (const p of this.players.values()) {
      if (!p.s.alive) continue;
      const d = (p.body.position.x - x) ** 2 + (p.body.position.z - z) ** 2;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  private platformAt(x: number, z: number) {
    const pl = this.map.platforms;
    for (let i = 0; i < pl.length; i++) if (Math.abs(x - pl[i].x) <= pl[i].w / 2 + 0.2 && Math.abs(z - pl[i].z) <= pl[i].d / 2 + 0.2) return i;
    return -1;
  }

  /**
   * Direction to walk from (x,z) to reach (tx,tz) without leaving the marble. On the same platform that is a straight
   * line. Otherwise it leads through the edge shared with the next platform on the way, so pits and gaps are walked around.
   */
  private route(x: number, z: number, tx: number, tz: number, radius: number): [number, number] {
    const straight = (): [number, number] => { const d = Math.hypot(tx - x, tz - z) || 1; return [(tx - x) / d, (tz - z) / d]; };
    const a = this.platformAt(x, z), b = this.platformAt(tx, tz);
    if (a < 0 || b < 0 || a === b) return straight();
    const nav = navFor(this.map), hop = nav.next[a][b], pt = hop >= 0 ? nav.portal[a][hop] : null;
    if (!pt) return straight();
    // cross the shared edge as close to the straight line as its width allows, keeping clear of its ends
    const m = Math.min(radius + 0.8, (Math.abs(pt.x1 - pt.x0) + Math.abs(pt.z1 - pt.z0)) / 2 - 0.1);
    const px = pt.nx ? pt.x0 : Math.min(pt.x1 - m, Math.max(pt.x0 + m, tx));
    const pz = pt.nz ? pt.z0 : Math.min(pt.z1 - m, Math.max(pt.z0 + m, tz));
    const gx = px + pt.nx * 1.5 - x, gz = pz + pt.nz * 1.5 - z, d = Math.hypot(gx, gz) || 1;
    return [gx / d, gz / d];
  }

  /** Steer velocity toward (dx,dz)*speed while refusing to walk off the clouds. */
  private steer(e: ERun, dx: number, dz: number, speed: number, ctl = 0.2) {
    const b = e.body;
    const l = Math.hypot(dx, dz);
    if (l > 0.001) { dx /= l; dz /= l; } else { dx = 0; dz = 0; speed = 0; }
    const look = ENEMY[e.type].radius + 1.6;
    if (speed > 0 && !this.on(b.position.x + dx * look, b.position.z + dz * look, 0.3)) {
      // try sliding along an axis, otherwise head for the middle of the platform underfoot
      if (this.on(b.position.x + Math.sign(dx) * look, b.position.z, 0.3) && Math.abs(dx) > 0.2) { dz = 0; dx = Math.sign(dx); }
      else if (this.on(b.position.x, b.position.z + Math.sign(dz) * look, 0.3) && Math.abs(dz) > 0.2) { dx = 0; dz = Math.sign(dz); }
      else {
        const pf = this.map.platforms[this.platformAt(b.position.x, b.position.z)] ?? this.map.platforms[0];
        const cx = pf.x - b.position.x, cz = pf.z - b.position.z, cl = Math.hypot(cx, cz) || 1;
        dx = cx / cl; dz = cz / cl;
      }
    }
    b.velocity.x += (dx * speed - b.velocity.x) * ctl;
    b.velocity.z += (dz * speed - b.velocity.z) * ctl;
  }

  private stepEnemies(dt: number) {
    const t = this.time;
    for (const e of [...this.enemies.values()]) {
      const b = e.body, def = ENEMY[e.type], s = e.s;
      const g = this.grounded(b, def.radius);
      if (e.shieldHp > 0 && t > e.shieldUntil) { e.shieldHp = 0; s.shield = false; }
      const kn = ((e as any).knock ?? 0) as number;
      if (kn > 0) (e as any).knock = kn - dt;
      if (s.state === EState.Falling) {
        if (g) {
          s.state = EState.Move;
          if (e.type === EnemyType.Golem) {
            this.fx('thud', b.position.x, b.position.z, 1);
            // landing shockwave knocks nearby players back a little
            for (const p of this.players.values()) {
              if (!p.s.alive) continue;
              const dx = p.body.position.x - b.position.x, dz = p.body.position.z - b.position.z, d = Math.hypot(dx, dz);
              if (d < 5) { p.body.velocity.x += (dx / (d || 1)) * 10; p.body.velocity.z += (dz / (d || 1)) * 10; p.body.velocity.y += 5; p.knock = 0.7; this.damagePlayer(p, d < 2 ? 40 : 10, '', 'golem'); }
            }
          }
        }
        continue;
      }
      if (!g || kn > 0) continue; // airborne / tumbling: physics only
      if ((e as any).passive) { this.steer(e, 0, 0, 0); const tp = this.nearestPlayer(b.position.x, b.position.z); if (tp) { const ddx = tp.body.position.x - b.position.x, ddz = tp.body.position.z - b.position.z, dl = Math.hypot(ddx, ddz) || 1; e.dirX = ddx / dl; e.dirZ = ddz / dl; } continue; } // training dummy
      const target = this.nearestPlayer(b.position.x, b.position.z);
      e.atkCd -= dt;
      if (!target) { this.steer(e, 0, 0, 0); continue; }
      const tx = target.body.position.x, tz = target.body.position.z;
      const dx = tx - b.position.x, dz = tz - b.position.z;
      const d = Math.hypot(dx, dz) || 0.001;
      const nx = dx / d, nz = dz / d;
      // nx,nz points straight at the target (for facing and attacks); gx,gz is the way to walk there
      const [gx, gz] = this.route(b.position.x, b.position.z, tx, tz, def.radius);

      switch (e.type) {
        case EnemyType.Cherub: {
          e.dirX = nx; e.dirZ = nz;
          // slight swarm wobble so packs don't form a conga line
          const wob = Math.sin(t * 3 + b.id) * 0.45;
          this.steer(e, gx - gz * wob, gz + gx * wob, def.speed, 0.16);
          if (d < def.radius + PLAYER.radius + 0.35 && e.atkCd <= 0 && Math.abs(target.body.position.y - b.position.y) < 1.5) {
            e.atkCd = 0.85;
            this.damagePlayer(target, 7, '', 'cherub');
            target.body.velocity.x += nx * 3; target.body.velocity.z += nz * 3;
            this.fx('bite', tx, tz);
          }
          break;
        }
        case EnemyType.Spitter: {
          e.dirX = nx; e.dirZ = nz;
          let mx = 0, mz = 0;
          if (d > 13) { mx = gx; mz = gz; }
          else if (d < 8.5) { mx = -nx; mz = -nz; }
          else { mx = -nz * e.strafe; mz = nx * e.strafe; if (Math.random() < 0.005) e.strafe *= -1; }
          this.steer(e, mx, mz, def.speed);
          if (e.atkCd <= 0 && d < 19) {
            e.atkCd = rand(2.0, 2.8);
            const sp = 11.5;
            const lead = (d / sp) * 0.55;
            const ax = tx + target.body.velocity.x * lead - b.position.x, az = tz + target.body.velocity.z * lead - b.position.z;
            const al = Math.hypot(ax, az) || 1;
            this.addShot(ShotKind.Orb, b.position.x + (ax / al) * 0.8, b.position.z + (az / al) * 0.8, (ax / al) * sp, (az / al) * sp, 3.2, e.id, 14);
          }
          break;
        }
        case EnemyType.Weaver: {
          e.dirX = nx; e.dirZ = nz;
          if (s.state === EState.Cast) {
            this.steer(e, 0, 0, 0);
            e.timer -= dt;
            if (e.timer <= 0) {
              s.state = EState.Move;
              e.castFlip = !e.castFlip;
              if (e.castFlip && this.enemies.size < this.enemyCap() + 3) {
                for (let i = 0; i < 3; i++) {
                  const a = rand(0, Math.PI * 2);
                  let x = b.position.x + Math.sin(a) * 1.8, z = b.position.z + Math.cos(a) * 1.8;
                  if (!this.on(x, z, 0.8)) { x = b.position.x; z = b.position.z; }
                  const c = this.spawnEnemy(EnemyType.Cherub, x, z, 2.5);
                  c.body.velocity.set(Math.sin(a) * 4, 6, Math.cos(a) * 4);
                }
                this.fx('weave', b.position.x, b.position.z, 1);
              } else {
                for (const o of this.enemies.values()) {
                  if (o.type === EnemyType.Weaver) continue;
                  if (Math.hypot(o.body.position.x - b.position.x, o.body.position.z - b.position.z) < 11) {
                    o.shieldHp = o.type === EnemyType.Golem ? 120 : 45; o.shieldUntil = t + 7; o.s.shield = true;
                  }
                }
                this.fx('weave', b.position.x, b.position.z, 0);
              }
            }
            break;
          }
          let mx = 0, mz = 0;
          if (d > 18) { mx = gx; mz = gz; }
          else if (d < 12) { mx = -nx; mz = -nz; }
          else { mx = -nz * e.strafe; mz = nx * e.strafe; if (Math.random() < 0.004) e.strafe *= -1; }
          this.steer(e, mx, mz, def.speed);
          e.castCd -= dt;
          if (e.castCd <= 0) { e.castCd = rand(6.5, 8.5); s.state = EState.Cast; e.timer = 1.1; }
          break;
        }
        case EnemyType.Golem: {
          e.chargeCd -= dt;
          if (s.state === EState.Windup) {
            this.steer(e, 0, 0, 0, 0.4);
            e.timer -= dt;
            if (e.timer > 0.35) { e.dirX = nx; e.dirZ = nz; } // locks aim for the last beat: dodge now!
            if (e.timer <= 0) { s.state = EState.Charge; e.timer = 1.25; e.hitSet.clear(); this.fx('charge', b.position.x, b.position.z); }
          } else if (s.state === EState.Charge) {
            e.timer -= dt;
            b.velocity.x = e.dirX * 21; b.velocity.z = e.dirZ * 21;
            if (e.timer <= 0) { s.state = EState.Stun; e.timer = 1.5; }
          } else if (s.state === EState.Stun) {
            this.steer(e, 0, 0, 0, 0.12);
            e.timer -= dt;
            if (e.timer <= 0) { s.state = EState.Move; e.chargeCd = rand(3.5, 5.5); }
          } else {
            e.dirX = nx; e.dirZ = nz;
            this.steer(e, gx, gz, def.speed, 0.15);
            if (e.chargeCd <= 0 && d < 20 && d > 3.5) { s.state = EState.Windup; e.timer = 1.15; }
            else if (d < def.radius + 1.6 && e.atkCd <= 0) {
              e.atkCd = 1.6;
              target.body.velocity.set(nx * 15, 7, nz * 15); target.knock = 0.8;
              this.damagePlayer(target, 22, '', 'golem');
              this.fx('bonk', tx, tz, 1);
            }
          }
          break;
        }
      }
    }
  }

  private addShot(kind: ShotKind, x: number, z: number, vx: number, vz: number, life: number, owner: string, dmg: number) {
    const s = new Shot(); s.kind = kind; s.x = q(x); s.z = q(z); s.vx = q(vx); s.vz = q(vz); s.owner = owner;
    const id = this.nid('s');
    this.shots.set(id, { id, s, x, z, vx, vz, life, owner, kind, dmg });
    this.state.shots.set(id, s);
  }

  private removeShot(sh: ShotRun) { this.shots.delete(sh.id); this.state.shots.delete(sh.id); }

  private stepShots(dt: number) {
    const from = new CANNON.Vec3(), to = new CANNON.Vec3();
    for (const sh of [...this.shots.values()]) {
      sh.life -= dt;
      if (sh.life <= 0) { this.removeShot(sh); continue; }
      if (sh.kind === ShotKind.Flame) { this.stepFlame(sh, dt, from, to); continue; }
      const x0 = sh.x, z0 = sh.z;
      const sx = sh.vx * dt, sz = sh.vz * dt;
      const segLen = Math.hypot(sx, sz);
      const ux = sx / segLen, uz = sz / segLen;
      let hitT = segLen, hit: (() => void) | null = null;
      const tryCircle = (cx: number, cz: number, r: number, fn: () => void) => {
        const px = cx - x0, pz = cz - z0;
        const along = px * ux + pz * uz;
        if (along < -r || along > hitT + r) return;
        const perp = Math.abs(px * -uz + pz * ux);
        if (perp > r) return;
        const tt = Math.max(0, along - Math.sqrt(r * r - perp * perp));
        if (tt < hitT) { hitT = tt; hit = fn; }
      };
      const shotR = sh.kind === ShotKind.Orb ? 0.3 : 0.12;
      if (sh.kind === ShotKind.Bullet) {
        for (const e of this.enemies.values()) {
          if (e.body.position.y > 3.2) continue;
          tryCircle(e.body.position.x, e.body.position.z, ENEMY[e.type].radius + shotR, () => {
            this.fx('hit', sh.x, sh.z, e.shieldHp > 0 ? 2 : 0);
            if (e.type !== EnemyType.Golem) { e.body.velocity.x += ux * (2.2 / ENEMY[e.type].mass + 0.6); e.body.velocity.z += uz * (2.2 / ENEMY[e.type].mass + 0.6); }
            this.damageEnemy(e, sh.dmg, sh.owner, true);
          });
        }
      }
      for (const p of this.players.values()) {
        if (!p.s.alive || p.id === sh.owner || p.body.position.y > 3) continue;
        tryCircle(p.body.position.x, p.body.position.z, PLAYER.radius + shotR, () => {
          this.fx('hit', sh.x, sh.z, 1);
          if (sh.kind === ShotKind.Bullet) {
            p.lastHitBy = sh.owner; p.lastHitAt = this.time;
            p.body.velocity.x += ux * 1.6; p.body.velocity.z += uz * 1.6;
            this.damagePlayer(p, sh.dmg * 0.25, sh.owner, 'ff');
          } else {
            p.body.velocity.x += ux * 3; p.body.velocity.z += uz * 3;
            this.damagePlayer(p, sh.dmg, '', 'orb');
          }
        });
      }
      // props via physics raycast
      from.set(x0, 0.9, z0); to.set(x0 + sx, 0.9, z0 + sz);
      this.ray.reset();
      if (this.world.raycastClosest(from, to, { collisionFilterMask: G_PROP, collisionFilterGroup: G_BEACON | G_CHAR, skipBackfaces: true }, this.ray) && this.ray.hasHit) {
        const tt = this.ray.distance;
        if (tt < hitT) {
          const body = this.ray.body!;
          const hp = this.ray.hitPointWorld.clone();
          hitT = tt;
          hit = () => {
            const pr = (body as any).ref?.o as PropRun | undefined;
            this.fx('hit', sh.x, sh.z, 3);
            if (!pr) return;
            if (sh.kind === ShotKind.Bullet) {
              body.wakeUp();
              body.applyImpulse(new CANNON.Vec3(ux * 5, 0, uz * 5), hp.vsub(body.position));
            }
            if (pr.kind === PropKind.Block) {
              pr.hp -= sh.dmg; pr.s.hp = Math.max(0, Math.round(pr.hp));
              if (pr.hp <= 0) this.breakProp(pr);
            }
          };
        }
      }
      // sanctuary domes eat enemy orbs
      if (sh.kind === ShotKind.Orb) {
        for (const m of this.miracles.values()) {
          if (m.kind !== MiracleKind.Dome || m.state !== MState.Active) continue;
          const d0 = Math.hypot(x0 - m.s.x, z0 - m.s.z), d1 = Math.hypot(x0 + sx - m.s.x, z0 + sz - m.s.z);
          if (d1 < m.s.radius && d0 >= d1) { hitT = 0; hit = () => this.fx('hit', sh.x, sh.z, 2); }
        }
      }
      sh.x = x0 + ux * hitT; sh.z = z0 + uz * hitT;
      if (hit) { (hit as () => void)(); this.removeShot(sh); }
    }
  }

  /** A flame puff burns everything it passes, once each, friend or foe. A block or pillar stops it. */
  private stepFlame(sh: ShotRun, dt: number, from: CANNON.Vec3, to: CANNON.Vec3) {
    const burned = (sh.burned ??= new Set<string>());
    const x0 = sh.x, z0 = sh.z, sx = sh.vx * dt, sz = sh.vz * dt, len2 = sx * sx + sz * sz || 1;
    const near = (cx: number, cz: number, r: number) => {
      const u = Math.min(1, Math.max(0, ((cx - x0) * sx + (cz - z0) * sz) / len2));
      return Math.hypot(cx - x0 - sx * u, cz - z0 - sz * u) < r;
    };
    from.set(x0, 0.9, z0); to.set(x0 + sx, 0.9, z0 + sz);
    this.ray.reset();
    if (this.world.raycastClosest(from, to, { collisionFilterMask: G_PROP, collisionFilterGroup: G_BEACON | G_CHAR, skipBackfaces: true }, this.ray) && this.ray.hasHit) {
      const pr = (this.ray.body as any)?.ref?.o as PropRun | undefined;
      this.fx('hit', x0, z0, 3);
      if (pr?.kind === PropKind.Block) {
        pr.hp -= sh.dmg; pr.s.hp = Math.max(0, Math.round(pr.hp));
        if (pr.hp <= 0) this.breakProp(pr);
      }
      this.removeShot(sh);
      return;
    }
    for (const e of [...this.enemies.values()]) {
      if (burned.has(e.id) || e.body.position.y > 3.2 || !near(e.body.position.x, e.body.position.z, ENEMY[e.type].radius + 0.55)) continue;
      burned.add(e.id);
      this.fx('hit', e.body.position.x, e.body.position.z, e.shieldHp > 0 ? 2 : 4);
      this.damageEnemy(e, sh.dmg, sh.owner, true);
    }
    for (const p of this.players.values()) {
      if (!p.s.alive || p.id === sh.owner || burned.has(p.id) || p.body.position.y > 3 || !near(p.body.position.x, p.body.position.z, PLAYER.radius + 0.55)) continue;
      burned.add(p.id);
      this.damagePlayer(p, sh.dmg * FLAME_FF, sh.owner, 'ff');
    }
    sh.x = x0 + sx; sh.z = z0 + sz;
  }

  private stepMiracles(dt: number) {
    const t = this.time;
    for (const m of [...this.miracles.values()]) {
      const def = MIRACLES[m.kind];
      if (m.state === MState.Fly && m.body) {
        const b = m.body;
        m.s.x = q(b.position.x); m.s.y = q(b.position.y); m.s.z = q(b.position.z);
        if (b.position.y < -3) { this.endMiracle(m); this.fx('fizz', b.position.x, b.position.z); continue; }
        // It sticks exactly where it was aimed (the flight ends on a tick, a little past the spot). Over a gap it keeps falling and fizzles.
        if (t >= m.until && this.on(m.tx, m.tz)) {
          this.world.removeBody(b); m.body = null;
          m.s.x = q(m.tx); m.s.z = q(m.tz); m.s.y = 0;
          if (def.telegraph > 0) { m.state = MState.Telegraph; m.until = t + def.telegraph; }
          else { m.state = MState.Active; m.until = t + def.duration; }
          m.s.state = m.state; m.s.until = q(m.until);
          this.fx('arm', m.s.x, m.s.z, m.kind);
        }
      } else if (m.state === MState.Telegraph) {
        if (t >= m.until) {
          const x = m.s.x, z = m.s.z;
          if (m.kind === MiracleKind.Smite) this.explode(x, z, def.radius, 380, 24, m.owner, MiracleKind.Smite);
          else if (m.kind === MiracleKind.Wrath) this.explode(x, z, def.radius, 95, 15, m.owner, MiracleKind.Wrath);
          else if (m.kind === MiracleKind.Bell) {
            this.explode(x, z, def.radius, 260, 12, m.owner, MiracleKind.Bell);
            let i = 0, revived = 0;
            const dead = [...this.players.values()].filter(p => !p.s.alive);
            for (const p of dead) {
              const a = (i++ / Math.max(1, dead.length)) * Math.PI * 2;
              let x2 = x + (dead.length > 1 ? Math.sin(a) * 1.2 : 0), z2 = z + (dead.length > 1 ? Math.cos(a) * 1.2 : 0);
              if (!this.on(x2, z2, 0.5)) { x2 = 0; z2 = 0; }
              this.revivePlayer(p, x2, z2);
              revived++;
            }
            const owner = this.players.get(m.owner);
            if (owner) owner.s.revives += revived;
          }
          this.endMiracle(m);
        }
      } else if (m.state === MState.Active) {
        if (m.kind === MiracleKind.Dome) {
          for (const e of this.enemies.values()) {
            if (e.type === EnemyType.Golem) continue;
            const dx = e.body.position.x - m.s.x, dz = e.body.position.z - m.s.z, d = Math.hypot(dx, dz);
            if (d < m.s.radius + 0.4 && e.body.position.y < 4) {
              const push = e.type === EnemyType.Cherub ? 16 : 9;
              e.body.velocity.x = (dx / (d || 1)) * push; e.body.velocity.z = (dz / (d || 1)) * push;
              if (e.type === EnemyType.Cherub && e.body.velocity.y < 2) e.body.velocity.y = 4;
              (e as any).knock = 0.35;
            }
          }
        }
        if (t >= m.until) { this.fx('domeend', m.s.x, m.s.z); this.endMiracle(m); }
      }
    }
    void dt;
  }

  private endMiracle(m: MRun) {
    if (m.body) this.world.removeBody(m.body);
    this.miracles.delete(m.id);
    this.state.miracles.delete(m.id);
  }

  private stepObjectives(dt: number) {
    const st = this.state;
    const alive = [...this.players.values()].filter(p => p.s.alive);
    if (st.stage === 0) {
      let all = true;
      st.objectives.forEach((o) => {
        if (o.active) return;
        all = false;
        let n = 0;
        for (const p of alive) if (Math.hypot(p.body.position.x - o.x, p.body.position.z - o.z) < BEACON_RADIUS) n++;
        if (n > 0) {
          if (o.progress === 0) {
            // stepping into the ring wakes the beacon's guardians
            this.spawnWave(0.7);
            this.nextWaveAt = Math.max(this.nextWaveAt, this.time + 10);
            this.fx('guard', o.x, o.z);
          }
          // contested: enemies standing in the ring stall the activation
          let foes = 0;
          for (const e of this.enemies.values()) if (e.s.state !== EState.Falling && Math.hypot(e.body.position.x - o.x, e.body.position.z - o.z) < BEACON_RADIUS) foes++;
          if (foes === 0) o.progress = Math.min(1, o.progress + dt * (0.7 + 0.15 * n) / (LENGTHS[st.length] ?? LENGTHS[1]).activate);
          else o.progress = Math.min(1, Math.max(0.001, o.progress + this.diff().contested * dt * (0.7 + 0.15 * n) / (LENGTHS[st.length] ?? LENGTHS[1]).activate));
          if (o.progress >= 1) {
            o.active = true;
            this.fx('beacon', o.x, o.z);
            for (const p of this.players.values()) p.s.flasks = Math.min(this.diff().flasks, p.s.flasks + 1);
            this.nextWaveAt = Math.min(this.nextWaveAt, this.time + 6);
          }
        }
      });
      if (all && st.objectives.size > 0) {
        st.stage = 1;
        this.fx('extract', 0, 0);
        this.spawnWave(1.1);
        this.nextWaveAt = this.time + 8;
      }
    } else {
      let n = 0;
      for (const p of alive) if (Math.hypot(p.body.position.x, p.body.position.z) < EXTRACT_RADIUS) n++;
      if (n > 0) st.extract = Math.min(1, st.extract + dt / EXTRACT_SECONDS);
      if (st.extract >= 1) {
        for (const p of alive) p.s.extracted = true;
        this.finish('win');
        return;
      }
    }
    // everyone down?
    if (this.players.size > 0 && alive.length === 0) {
      if (this.massReviveAt === 0) {
        if (st.mercies > 0) {
          st.mercies--;
          this.massReviveAt = this.time + 3.2;
          this.fx('mercy', 0, 0, st.mercies);
          // a free Resurrection Bell at the centre
          const s = new Miracle(); s.kind = MiracleKind.Bell; s.state = MState.Telegraph; s.radius = MIRACLES[MiracleKind.Bell].radius;
          s.x = 0; s.y = 0; s.z = 0; s.until = q(this.massReviveAt);
          const id = this.nid('m');
          this.miracles.set(id, { id, s, kind: MiracleKind.Bell, owner: '', body: null, state: MState.Telegraph, until: this.massReviveAt, tx: 0, tz: 0 });
          st.miracles.set(id, s);
        } else {
          this.finish('lose');
        }
      }
    } else {
      this.massReviveAt = 0;
    }
  }

  // ---------------------------------------------------------------- training grounds
  private dummies(type: EnemyType, n: number, x: number, z: number, passive = true) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const e = this.spawnEnemy(type, x + (n > 1 ? Math.sin(a) * 1.6 : 0), z + (n > 1 ? Math.cos(a) * 1.6 : 0), 8);
      (e as any).passive = passive; (e as any).dummy = true;
    }
    this.fx('spawn', x, z, type);
  }

  private setTutorialStep(i: number) {
    const st = this.state;
    i = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, i));
    st.tstep = i; this.tcount = 0;
    st.markR = 0;
    // clear the previous exercise
    for (const e of [...this.enemies.values()]) { this.world.removeBody(e.body); this.enemies.delete(e.id); st.enemies.delete(e.id); }
    for (const sh of [...this.shots.values()]) this.removeShot(sh);
    st.objectives.clear();
    const mark = (x: number, z: number, r = 3) => { st.markX = x; st.markZ = z; st.markR = r; };
    switch (TUTORIAL_STEPS[i]) {
      case 'move': mark(-8, 2); break;
      case 'shoot': this.dummies(EnemyType.Cherub, 3, 6, 2); break;
      case 'flask': for (const p of this.players.values()) { p.s.hp = 35; p.s.flasks = FLASK.max; p.lastHurt = this.time; } break;
      case 'wrath': this.dummies(EnemyType.Cherub, 6, 7, 2); break;
      case 'shock': { const fp = this.players.values().next().value; this.dummies(EnemyType.Cherub, 6, fp ? fp.body.position.x : 0, fp ? fp.body.position.z : 0); break; }
      case 'smite': this.dummies(EnemyType.Golem, 1, -8, 2); break;
      case 'dome': this.dummies(EnemyType.Spitter, 2, 0, 10, false); break;
      case 'bell': this.dummies(EnemyType.Cherub, 5, 7, 2); break;
      case 'beacon': {
        const o = new Objective(); o.x = 9; o.z = 2; o.progress = 0; o.active = false;
        st.objectives.set('o0', o);
        break;
      }
      case 'free': this.nextWaveAt = this.time + 3; break;
    }
    this.fx('tstep', 0, 0, i);
  }

  /** Skip button (or a stuck player): move on to the next exercise. */
  tutorialSkip() { if (this.tutorial && this.running && this.state.tstep < TUTORIAL_STEPS.length - 1) this.setTutorialStep(this.state.tstep + 1); }

  private tutorialDone() {
    if (this.tutorialNextAt === 0) { this.tutorialNextAt = this.time + 1.6; this.fx('tdone', 0, 0, this.state.tstep); }
  }
  private tutorialNextAt = 0;

  private tutorialEvent(type: string, a: number, b: number | string) {
    const step = TUTORIAL_STEPS[this.state.tstep];
    if (step === 'dive' && type === 'dive') { if (++this.tcount >= 2) this.tutorialDone(); }
    else if (step === 'flask' && type === 'flask') this.tutorialDone();
    else if (step === 'wrath' && type === 'boom' && b === MiracleKind.Wrath) this.tutorialDone();
    else if (step === 'shock' && type === 'boom' && b === MiracleKind.Shock) this.tutorialDone();
    else if (step === 'smite' && type === 'boom' && b === MiracleKind.Smite) this.tutorialDone();
    else if (step === 'dome' && type === 'arm' && a === MiracleKind.Dome) this.tutorialDone();
    else if (step === 'bell' && type === 'boom' && b === MiracleKind.Bell) this.tutorialDone();
    else if (step === 'beacon' && type === 'beacon') this.tutorialDone();
  }

  private stepTutorial(dt: number) {
    const st = this.state, t = this.time;
    const step = TUTORIAL_STEPS[st.tstep];
    if (this.tutorialNextAt > 0) {
      if (t >= this.tutorialNextAt) { this.tutorialNextAt = 0; this.setTutorialStep(st.tstep + 1); }
      return;
    }
    if (step === 'move') {
      for (const p of this.players.values()) if (Math.hypot(p.body.position.x - st.markX, p.body.position.z - st.markZ) < st.markR) this.tutorialDone();
    } else if (step === 'shoot') {
      if (this.enemies.size === 0) this.tutorialDone();
    } else if (step === 'flask') {
      // keep them hurt enough to be allowed to drink
      for (const p of this.players.values()) if (p.s.hp > 60) p.s.hp = 35;
    } else if (step === 'shock') {
      // shot them instead? More cherubs drop in until the shockwave has been tried
      const fp = this.players.values().next().value;
      if (this.enemies.size === 0 && fp) this.dummies(EnemyType.Cherub, 6, fp.body.position.x, fp.body.position.z);
    } else if (step === 'wrath' || step === 'smite') {
      if (this.enemies.size === 0 && this.miracles.size === 0) this.dummies(step === 'wrath' ? EnemyType.Cherub : EnemyType.Golem, step === 'wrath' ? 6 : 1, step === 'wrath' ? 7 : -8, 2);
    } else if (step === 'beacon') {
      st.objectives.forEach((o) => {
        if (o.active) return;
        let n = 0;
        for (const p of this.players.values()) if (Math.hypot(p.body.position.x - o.x, p.body.position.z - o.z) < BEACON_RADIUS) n++;
        if (n > 0) { o.progress = Math.min(1, o.progress + dt / 5); if (o.progress >= 1) { o.active = true; this.fx('beacon', o.x, o.z); } }
      });
    } else if (step === 'free') {
      if (t >= this.nextWaveAt) { if (this.enemies.size < 10) this.spawnWave(0.6); this.nextWaveAt = t + 14; }
    }
  }

  private stepDirector() {
    const t = this.time;
    if (this.enemies.size === 0 && this.nextWaveAt - t > 3.5 && this.state.wave > 0) this.nextWaveAt = t + 3;
    if (t >= this.nextWaveAt) {
      if (this.state.stage === 0) { this.spawnWave(1); this.nextWaveAt = t + 18 * this.diff().waveGap; }
      else { this.spawnWave(0.75); this.nextWaveAt = t + 8.5 * this.diff().waveGap; }
    }
  }

  private finish(result: 'win' | 'lose') {
    this.running = false;
    this.state.result = result;
    this.state.phase = 'ended';
    this.fx(result, 0, 0);
  }
}

export const FIXED_DT = 1 / TICK_RATE;
