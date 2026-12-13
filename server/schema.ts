import { schema, t, type SchemaType } from '@colyseus/schema';

export const Player = schema({
  name: t.string(),
  color: t.string(),
  ready: t.boolean(),
  connected: t.boolean(),
  x: t.float32(), y: t.float32(), z: t.float32(),
  rot: t.float32(),
  hp: t.int16(),
  alive: t.boolean(),
  ammo: t.uint8(),
  reloadUntil: t.float32(),
  diveUntil: t.float32(),
  invulnUntil: t.float32(),
  cd0: t.float32(), cd1: t.float32(), cd2: t.float32(), cd3: t.float32(), cd4: t.float32(),
  kills: t.uint16(), ff: t.uint16(), deaths: t.uint16(), falls: t.uint16(), revives: t.uint16(),
  extracted: t.boolean(),
  flasks: t.uint8(),
  flaskAt: t.float32(),          // match clock from which the next flask can be used
  weapon: t.uint8(),            // WeaponKind
  weaponUntil: t.float32(),
}, 'Player');
export type Player = SchemaType<typeof Player>;

export const Enemy = schema({
  type: t.uint8(),
  x: t.float32(), y: t.float32(), z: t.float32(),
  rot: t.float32(),
  hp: t.int16(),
  state: t.uint8(),
  shield: t.boolean(),
}, 'Enemy');
export type Enemy = SchemaType<typeof Enemy>;

export const Prop = schema({
  kind: t.uint8(),
  x: t.float32(), y: t.float32(), z: t.float32(),
  qx: t.float32(), qy: t.float32(), qz: t.float32(), qw: t.float32(),
  hp: t.int16(),
}, 'Prop');
export type Prop = SchemaType<typeof Prop>;

export const Shot = schema({
  kind: t.uint8(),
  x: t.float32(), z: t.float32(),
  vx: t.float32(), vz: t.float32(),
  owner: t.string(),
}, 'Shot');
export type Shot = SchemaType<typeof Shot>;

export const Miracle = schema({
  kind: t.uint8(),
  state: t.uint8(),
  x: t.float32(), y: t.float32(), z: t.float32(),
  until: t.float32(),
  radius: t.float32(),
}, 'Miracle');
export type Miracle = SchemaType<typeof Miracle>;

export const Pickup = schema({
  kind: t.uint8(),              // WeaponKind
  x: t.float32(), z: t.float32(),
  until: t.float32(),
}, 'Pickup');
export type Pickup = SchemaType<typeof Pickup>;

export const Objective = schema({
  x: t.float32(), z: t.float32(),
  progress: t.float32(),
  active: t.boolean(),
}, 'Objective');
export type Objective = SchemaType<typeof Objective>;

export const GameState = schema({
  phase: t.string(),            // lobby | playing | ended
  code: t.string(),
  hostId: t.string(),
  t: t.float32(),               // server match clock (seconds)
  stage: t.uint8(),             // 0 = activate beacons, 1 = hold extraction
  wave: t.uint8(),
  extract: t.float32(),         // 0..1
  mercies: t.uint8(),
  result: t.string(),           // '' | win | lose
  tutorial: t.boolean(),        // Training Grounds: guided steps, no deaths
  tstep: t.uint8(),
  markX: t.float32(), markZ: t.float32(), markR: t.float32(),   // training waypoint (markR 0 = none)
  length: t.uint8(),            // 0 short, 1 standard, 2 long
  difficulty: t.uint8(),        // 0 mild, 1 standard, 2 wrathful
  map: t.uint8(),               // index into MAPS: the arena being played
  mapPick: t.uint8(),           // the host's choice in the lobby: 0 = random, otherwise index into MAPS + 1
  players: t.map(Player),
  enemies: t.map(Enemy),
  props: t.map(Prop),
  shots: t.map(Shot),
  miracles: t.map(Miracle),
  objectives: t.map(Objective),
  pickups: t.map(Pickup),
}, 'GameState');
export type GameState = SchemaType<typeof GameState>;
