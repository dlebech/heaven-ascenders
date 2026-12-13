// Shared between the authoritative server and the client renderer.

export const TICK_RATE = 30;
export const PATCH_MS = 50;
export const MAX_PLAYERS = 4;

export interface PlatformDef { x: number; z: number; w: number; d: number }
/**
 * An arena. Platforms are floating marble slabs with their top surface at y = 0. They must touch (not overlap, or the
 * tops flicker) so enemies can walk everywhere, and the middle must hold the extraction pad and the squad's start ring.
 * blocks: [x, z] or [x, z, y] for one stacked on another.
 */
export interface MapDef {
  name: string; platforms: PlatformDef[]; beacons: { x: number; z: number }[];
  pillars: [number, number][]; blocks: [number, number, number?][];
  /** Looks only: sky gradient from top to horizon, haze, marble tint, sunlight, light from below, cloud glow. */
  look: { sky: [string, string, string]; fog: string; marble: string; sun: string; ground: string; cloud: string };
}
/** Every sign combination of (x, z): one entry per quadrant. */
const quad = (x: number, z: number): [number, number][] => [[x, z], [-x, z], [x, -z], [-x, -z]];
const ring8: [number, number][] = [];
for (let i = 0; i < 8; i++) { const a = (i + 0.5) * Math.PI / 4; ring8.push([Math.sin(a) * 13.5, Math.cos(a) * 13.5]); }

/** A mission picks one at random. Training always uses the first. */
export const MAPS: MapDef[] = [
  {
    // one big square with an annex on each side
    name: 'The Forum',
    // clear blue noon, white marble
    look: { sky: ['#5fb4f0', '#9bd4fa', '#e6f6ff'], fog: '#8fcdf7', marble: '#ffffff', sun: '#fff4e0', ground: '#9cc0ee', cloud: '#9cc4ea' },
    platforms: [
      { x: 0, z: 0, w: 44, d: 44 },
      { x: 0, z: -30, w: 18, d: 16 }, { x: 0, z: 30, w: 18, d: 16 },
      { x: 30, z: 0, w: 16, d: 18 }, { x: -30, z: 0, w: 16, d: 18 },
    ],
    beacons: [{ x: 0, z: -31 }, { x: 31, z: 0 }, { x: -31, z: 0 }, { x: 0, z: 31 }],
    pillars: [...ring8, [20, 7.5], [20, -7.5], [-20, 7.5], [-20, -7.5], [7.5, 20], [-7.5, 20], [7.5, -20], [-7.5, -20]],
    blocks: [
      [25, 4.2], [25, -4.2], [-25, 4.2], [-25, -4.2], [4.2, 25], [-4.2, 25], [4.2, -25], [-4.2, -25],
      ...quad(7, 7), ...quad(17, 17), [4.5, 10], [-4.5, -10],
      [17, 17, 2.4], [-17, -17, 2.4],
    ],
  },
  {
    // a small middle, two narrow bridges out to wide plazas east and west, short annexes north and south
    name: 'The Causeway',
    // sunset, rose marble
    look: { sky: ['#ee8a62', '#f9c494', '#fff0d8'], fog: '#f6cba4', marble: '#fff1e8', sun: '#ffeccc', ground: '#eec0b0', cloud: '#eaa684' },
    platforms: [
      { x: 0, z: 0, w: 24, d: 24 },
      { x: 19, z: 0, w: 14, d: 10 }, { x: -19, z: 0, w: 14, d: 10 },
      { x: 37, z: 0, w: 22, d: 26 }, { x: -37, z: 0, w: 22, d: 26 },
      { x: 0, z: 21, w: 14, d: 18 }, { x: 0, z: -21, w: 14, d: 18 },
    ],
    beacons: [{ x: 38, z: 0 }, { x: -38, z: 0 }, { x: 0, z: 23 }, { x: 0, z: -23 }],
    pillars: [...quad(9.5, 9.5), ...quad(29, 10), ...quad(45, 10)],
    blocks: [
      ...quad(5.5, 6.5), [19, 2.6], [-19, -2.6],
      ...quad(32, 7), ...quad(42, 7), [37, 11], [37, -11], [-37, 11], [-37, -11],
      ...quad(4.5, 27.5),
      [37, 11, 2.4], [-37, -11, 2.4],
    ],
  },
  {
    // an island in the middle of a square walkway, joined by four bridges, with a pit in every quarter
    name: 'The Cloister',
    // violet dusk, cool blue marble
    look: { sky: ['#5a5fc8', '#a59bea', '#f0dcff'], fog: '#a9a0ea', marble: '#dce2ff', sun: '#f0e6ff', ground: '#a89cee', cloud: '#a49cea' },
    platforms: [
      { x: 0, z: 0, w: 20, d: 20 },
      { x: 0, z: 15, w: 8, d: 10 }, { x: 0, z: -15, w: 8, d: 10 }, { x: 15, z: 0, w: 10, d: 8 }, { x: -15, z: 0, w: 10, d: 8 },
      { x: 0, z: 26, w: 64, d: 12 }, { x: 0, z: -26, w: 64, d: 12 },
      { x: 26, z: 0, w: 12, d: 40 }, { x: -26, z: 0, w: 12, d: 40 },
    ],
    beacons: [{ x: 26, z: 26 }, { x: -26, z: 26 }, { x: 26, z: -26 }, { x: -26, z: -26 }],
    pillars: [...quad(7.5, 7.5), ...quad(26, 13), ...quad(13, 26)],
    blocks: [
      ...quad(7.5, 3), ...quad(28.5, 5), ...quad(5, 28.5), ...quad(18, 29.5), ...quad(29.5, 18),
      [28.5, 5, 2.4], [-28.5, -5, 2.4],
    ],
  },
];
export const PLATFORM_THICKNESS = 2;
export const KILL_Y = -14;

export function onPlatform(platforms: PlatformDef[], x: number, z: number, margin = 0): boolean {
  for (const p of platforms) {
    if (Math.abs(x - p.x) <= p.w / 2 - margin && Math.abs(z - p.z) <= p.d / 2 - margin) return true;
  }
  return false;
}

export const BEACON_RADIUS = 4;
export const EXTRACT_RADIUS = 6.5;
export const EXTRACT_SECONDS = 20;

export const PLAYER_COLORS = ['#ffd24a', '#4ad6ff', '#ff6fa8', '#8dff6a', '#b78bff', '#ff9a3d'];

export const PLAYER = {
  radius: 0.6,
  hp: 100,
  speed: 7.2,
  mag: 30,
  fireInterval: 0.115,
  reload: 1.4,
  bulletSpeed: 42,
  bulletDamage: 12,
  bulletLife: 0.8,
  diveCooldown: 1.1,
};

/** Weapons. Rifle is the standard issue; the others drop from broken blocks and last PICKUP.duration seconds. */
export const enum WeaponKind { Rifle = 0, MachineGun = 1, Flamethrower = 2 }
export const WEAPONS = [
  { name: 'Rifle', interval: PLAYER.fireInterval, damage: PLAYER.bulletDamage, speed: PLAYER.bulletSpeed, life: PLAYER.bulletLife, spread: 0.035, color: '#ffe9a0' },
  { name: 'Machine gun', interval: 0.055, damage: 11, speed: 46, life: 0.8, spread: 0.075, color: '#7fd4ff' },
  // flame puffs are slow, short-lived and burn through everything they pass, teammates included
  { name: 'Flamethrower', interval: 0.08, damage: 8, speed: 15, life: 0.45, spread: 0.2, color: '#ff8a3d' },
];
/** chance: share of the blocks that hold a weapon; life: seconds it lies on the ground; duration: seconds the weapon lasts once picked up */
export const PICKUP = { chance: 0.45, life: 25, duration: 10, radius: 1.3 };
/** Share of flamethrower damage that teammates take. */
export const FLAME_FF = 0.35;

export const enum EnemyType { Cherub = 0, Spitter = 1, Golem = 2, Weaver = 3 }
/** Miracle gallery text (index = MiracleKind). Numbers come from MIRACLES and server/Game.ts. */
export const MIRACLE_INFO = [
  { model: 'miracle', role: 'Blast', dmg: 95, does: 'A small beacon that sticks where it lands and goes off in under a second. Damage falls off toward the rim, and the shove matters as much as the damage.', tip: 'Your bread and butter: clear cherub packs, pop Weaver shields, and knock things off the edge. It will knock you off too.' },
  { model: 'miracle', role: 'Nuke', dmg: 380, does: 'Marks a huge red circle, then two seconds later a beam from above erases nearly everything in it. Kills teammates standing near the middle.', tip: 'Call it out, throw it, and leave. Best on a golem, or on the horde piling into a beacon ring.' },
  { model: 'miracle', role: 'Shelter', dmg: 0, does: 'A dome that lasts 9 seconds. It swallows seraphim orbs and pushes enemies out, cherubs hardest. Golems walk straight through.', tip: 'Drop it on a beacon ring or the extraction pad, or over yourself to catch your breath.' },
  { model: 'pod', role: 'Revive', dmg: 260, does: 'A bell drops from the sky. Every fallen teammate comes back at the spot where it lands, and anything underneath is crushed.', tip: 'Aim at safe ground away from edges, since that is where your squad reappears. With nobody down it is still a very heavy bell.' },
  { model: 'miracle', role: 'Escape', dmg: 12, does: 'No throw: it goes off around you at once. Every enemy within reach is flung away, cherubs furthest. Golems feel it but do not budge. You and your teammates are not hurt or moved.', tip: 'Dial it when the cherubs are on top of you. Stand with your back to the middle and it sweeps them off the edge.' },
] as const;
/** Enemy gallery text (index = EnemyType). Numbers quoted here come from ENEMY and server/Game.ts. */
export const ENEMY_INFO = [
  { model: 'cherub', role: 'Swarm', threat: 1, does: 'Rushes you in packs and nibbles for 7 a bite. Dies to a stiff breeze.', tip: 'Bullets shove them, so sweep them off the edge. A Holy Shockwave or a Sanctuary Dome flings them away, and a flamethrower burns through the whole pack.' },
  { model: 'seraphim', role: 'Ranged', threat: 2, does: 'Keeps its distance, strafes, and spits a slow orb (14 damage) every couple of seconds, aimed where you are heading.', tip: 'Sidestep the orbs or stand in a Sanctuary Dome, which eats them. Cover blocks work too.' },
  { model: 'golem', role: 'Tank', threat: 4, does: 'Lands with a shockwave, shrugs off 60% of bullet damage, punches for 22 and winds up a charge that hits for 34 and launches you. The charge smashes blocks and its own allies.', tip: 'Dive sideways when it locks on. Bait it into a pillar or let the charge finish: while stunned it takes full damage. Smite Beam it, or let it run off the edge.' },
  { model: 'weaver', role: 'Support', threat: 3, does: 'Hangs back and alternates two spells: summoning three cherubs, and shielding every nearby enemy for 7 seconds (golems get a thicker shield).', tip: 'Kill it first. Shields pop under fire or explosions, and a Weaver never shields another Weaver.' },
] as const;
export const ENEMY_NAMES = ['Cherub Swarmer', 'Seraphim Spitter', 'Gilded Golem', 'Halo Weaver'];
export const ENEMY = [
  { radius: 0.42, hp: 22, speed: 7.0, mass: 1, cost: 1 },
  { radius: 0.6, hp: 60, speed: 4.2, mass: 4, cost: 3 },
  { radius: 1.35, hp: 520, speed: 2.6, mass: 90, cost: 9 },
  { radius: 0.7, hp: 130, speed: 3.4, mass: 3, cost: 6 },
];
/** Enemy.state values */
export const enum EState { Move = 0, Windup = 1, Charge = 2, Stun = 3, Cast = 4, Falling = 5 }

export const enum PropKind { Pillar = 0, Block = 1 }
export const PILLAR = { half: [0.6, 2, 0.6] as [number, number, number], mass: 28 };
export const BLOCK = { half: [0.8, 0.8, 0.8] as [number, number, number], mass: 6, hp: 90 };

export const enum ShotKind { Bullet = 0, Orb = 1, Flame = 2 }

export const enum MiracleKind { Wrath = 0, Smite = 1, Dome = 2, Bell = 3, Shock = 4 }
/** Miracle.state values */
export const enum MState { Fly = 0, Telegraph = 1, Active = 2 }
export type Dir = 'U' | 'D' | 'L' | 'R';
export interface MiracleDef {
  kind: MiracleKind; name: string; combo: Dir[]; cooldown: number; telegraph: number; radius: number; duration: number; color: string; blurb: string;
}
export const MIRACLES: MiracleDef[] = [
  { kind: MiracleKind.Wrath, name: 'Wrath Bomb', combo: ['L', 'R', 'L'], cooldown: 6, telegraph: 0.8, radius: 4.5, duration: 0, color: '#ff8a3d', blurb: 'Quick holy blast' },
  { kind: MiracleKind.Smite, name: 'Smite Beam', combo: ['U', 'R', 'D', 'D'], cooldown: 28, telegraph: 2.0, radius: 8, duration: 0, color: '#ffe066', blurb: 'Orbital laser. RUN.' },
  { kind: MiracleKind.Dome, name: 'Sanctuary Dome', combo: ['D', 'L', 'U', 'R'], cooldown: 30, telegraph: 0, radius: 5.2, duration: 9, color: '#6ad8ff', blurb: 'Blocks orbs, repels swarm' },
  { kind: MiracleKind.Bell, name: 'Resurrection Bell', combo: ['R', 'R', 'R'], cooldown: 40, telegraph: 1.4, radius: 2.6, duration: 0, color: '#c7ff8a', blurb: 'Revives the fallen. Crushes the rest.' },
  { kind: MiracleKind.Shock, name: 'Holy Shockwave', combo: ['D', 'D'], cooldown: 10, telegraph: 0, radius: 5.5, duration: 0, color: '#d9b8ff', blurb: 'Flings foes away from you' },
];
/** Miracle throw range in metres. The server clamps to it and the client's aim marker shows the same. */
export const THROW = { min: 2.5, max: 18 };
/** Holy Shockwave: damage to every enemy in reach, and how fast a cherub leaves. */
export const SHOCK = { damage: 12, push: 17 };

/** Enemy budget multiplier by number of players (index = players - 1). */
export const DIFFICULTY = [0.45, 0.65, 0.85, 1.0];
/** Host-selectable mission options (index = GameState.length / GameState.difficulty). */
export const LENGTHS = [
  { name: 'Short', beacons: 2, activate: 14 },
  { name: 'Standard', beacons: 3, activate: 16 },
  { name: 'Long', beacons: 4, activate: 21 },
];
export const DIFFICULTIES = [
  // dmg: enemy damage multiplier; golemWave/weaverWave: first wave they may appear; maxGolems: 0 = by squad size;
  // waveGap: multiplier on time between waves; contested: beacon progress rate while enemies stand in the ring;
  // flasks: carried per Ascender; regenDelay: seconds after the last hit before health regenerates
  { name: 'Mild', budget: 0.5, mercies: 2, dmg: 0.6, golemWave: 6, weaverWave: 4, maxGolems: 1, waveGap: 1.4, contested: 0.5, flasks: 3, regenDelay: 4 },
  { name: 'Standard', budget: 1, mercies: 0, dmg: 1, golemWave: 3, weaverWave: 2, maxGolems: 0, waveGap: 1, contested: 0, flasks: 2, regenDelay: 6 },
  { name: 'Wrathful', budget: 1.4, mercies: -1, dmg: 1, golemWave: 3, weaverWave: 2, maxGolems: 0, waveGap: 1, contested: 0, flasks: 2, regenDelay: 6 },
];
/** Training Grounds steps (index = GameState.tstep). The last one is free practice. */
export const TUTORIAL_STEPS = ['move', 'dive', 'shoot', 'flask', 'wrath', 'shock', 'smite', 'dome', 'bell', 'beacon', 'free'] as const;
/** A flask heals to full at once. cooldown: seconds before the next one can be used. */
export const FLASK = { start: 2, max: 2, cooldown: 8 };

export const DIR_VEC: Record<Dir, [number, number]> = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0] };
