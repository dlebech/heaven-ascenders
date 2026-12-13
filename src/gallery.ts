// Looping miniature scenes for the Miracle gallery: an Ascender throws each Miracle at some cherubs.
// One small WebGL renderer draws all four scenes and copies them into the cards' 2D canvases,
// and only while the Miracles tab is actually on screen.
import * as THREE from 'three';
import { makeModel } from './models.ts';
import { MIRACLES, MiracleKind } from '../shared/constants.ts';

const W = 540, H = 180, LOOP = 4.6, THROW0 = 0.4, THROW1 = 1.0;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const ease = (x: number) => 1 - (1 - clamp01(x)) ** 3;

interface Mini { scene: THREE.Scene; step: (t: number) => void; ctx: CanvasRenderingContext2D }

function fxMat(color: string | number) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
}

function build(kind: MiracleKind, ctx: CanvasRenderingContext2D): Mini {
  const def = MIRACLES[kind];
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9fb4d4, 1.5));
  const sun = new THREE.DirectionalLight(0xfff2d6, 2.0); sun.position.set(-3, 8, 5); scene.add(sun);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(40, 24), new THREE.MeshStandardMaterial({ color: 0xf1ecdf, roughness: 0.9 }));
  ground.rotation.x = -Math.PI / 2; scene.add(ground);

  const hero = makeModel('ascender', { armor: '#ffd24a' }); hero.rotation.y = Math.PI / 2; scene.add(hero);
  const beacon = makeModel('miracle', { glow: def.color }); beacon.scale.setScalar(0.8); scene.add(beacon);
  const cherubs: { m: THREE.Object3D; bx: number; bz: number }[] = [];
  for (const [bx, bz] of [[2.0, -0.7], [2.9, 0.1], [2.1, 0.9], [3.2, -0.9]]) {
    const m = makeModel('cherub'); m.rotation.y = -Math.PI / 2; scene.add(m); cherubs.push({ m, bx, bz });
  }
  const target = new THREE.Vector3(2.4, 0.25, 0);
  if (kind === MiracleKind.Dome) target.set(-1.9, 0.25, 0.2);
  const from = new THREE.Vector3(-3.0, 1.2, 0);

  // effect meshes
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), fxMat(kind === MiracleKind.Bell || kind === MiracleKind.Shock ? def.color : '#ff3b3b')); ring.rotation.x = -Math.PI / 2; ring.position.set(target.x, 0.03, target.z); scene.add(ring);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 40), fxMat(kind === MiracleKind.Bell ? def.color : '#ff3b3b')); disc.rotation.x = -Math.PI / 2; disc.position.set(target.x, 0.02, target.z); scene.add(disc);
  const blast = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), fxMat(def.color)); blast.position.copy(target); scene.add(blast);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 14, 24, 1, true), fxMat('#fff3a8')); beam.position.set(target.x, 7, target.z); scene.add(beam);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), fxMat(def.color)); dome.position.set(target.x, 0, target.z); scene.add(dome);
  const bell = makeModel('pod'); bell.visible = false; scene.add(bell);
  const fallen = makeModel('ascender', { armor: '#4ad8ff' }); fallen.visible = kind === MiracleKind.Bell; scene.add(fallen);
  const mat = (m: THREE.Mesh) => m.material as THREE.MeshBasicMaterial;

  /** cherubs get blown away from the target, starting at time t0 */
  const scatter = (t: number, t0: number, power: number) => {
    const dt = t - t0;
    cherubs.forEach((c, i) => {
      const dx = c.bx - 0.25 * t0 - target.x, dz = c.bz - target.z, l = Math.hypot(dx, dz) || 1;
      c.m.position.set(c.bx - 0.25 * t0 + (dx / l) * power * dt, Math.max(0, 5 * dt - 7 * dt * dt) + 0.05, c.bz + (dz / l) * power * dt);
      c.m.rotation.set(dt * (5 + i), -Math.PI / 2, dt * 4);
      c.m.scale.setScalar(Math.max(0.001, 1 - ease((dt - 0.5) / 0.5)));
    });
  };

  const step = (t: number) => {
    // idle state for everything, then each miracle layers its own timeline on top
    hero.position.set(-3, Math.sin(clamp01((t - 0.25) / 0.3) * Math.PI) * 0.25, 0); hero.rotation.set(0, Math.PI / 2, 0);
    cherubs.forEach((c, i) => {
      c.m.position.set(c.bx - 0.25 * t, 0.05 + Math.abs(Math.sin(t * 7 + i * 1.7)) * 0.18, c.bz);
      c.m.rotation.set(0, -Math.PI / 2, 0); c.m.scale.setScalar(1);
    });
    for (const m of [ring, disc, blast, beam, dome]) mat(m).opacity = 0;
    bell.visible = false;
    // the throw: a bouncing arc from the Ascender to the target
    const u = clamp01((t - THROW0) / (THROW1 - THROW0));
    beacon.visible = t >= THROW0;
    beacon.position.lerpVectors(from, target, u); beacon.position.y += Math.sin(u * Math.PI) * 2.2;
    beacon.rotation.set(t * 9 * (1 - u), 0, t * 6 * (1 - u));

    if (kind === MiracleKind.Shock) {
      // no throw: the cherubs close in from all sides and the blast around the Ascender flings them out again
      const boom = 1.7, cx = 0.4;
      beacon.visible = false;
      hero.position.set(cx, t >= boom ? Math.sin(clamp01((t - boom) / 0.3) * Math.PI) * 0.2 : 0, 0);
      cherubs.forEach((c, i) => {
        const a = (i / cherubs.length) * Math.PI * 2 + 0.6, dt = t - boom;
        const d = dt < 0 ? Math.max(0.95, 3.4 - 1.6 * t) : 0.95 + 6.5 * dt;
        c.m.position.set(cx + Math.cos(a) * d, dt < 0 ? 0.05 + Math.abs(Math.sin(t * 7 + i * 1.7)) * 0.18 : Math.max(0, 5 * dt - 7 * dt * dt) + 0.05, Math.sin(a) * d);
        c.m.rotation.set(dt > 0 ? dt * (5 + i) : 0, Math.PI / 2 - a + Math.PI, dt > 0 ? dt * 4 : 0);
        c.m.scale.setScalar(dt < 0 ? 1 : Math.max(0.001, 1 - ease((dt - 0.5) / 0.5)));
      });
      if (t >= boom) {
        const k = (t - boom) / 0.5;
        blast.position.set(cx, 0.6, 0); blast.scale.setScalar(0.4 + ease(k) * 2.6); mat(blast).opacity = 0.6 * (1 - clamp01(k));
        ring.position.set(cx, 0.03, 0); ring.scale.setScalar(0.5 + ease(k) * 3.2); mat(ring).opacity = 0.9 * (1 - clamp01(k));
      }
    } else if (kind === MiracleKind.Wrath) {
      const boom = 1.6;
      if (t >= boom) {
        beacon.visible = false;
        const k = (t - boom) / 0.45;
        blast.scale.setScalar(0.3 + ease(k) * 2.5); mat(blast).opacity = 0.75 * (1 - clamp01(k));
        scatter(t, boom, 6);
      }
    } else if (kind === MiracleKind.Smite) {
      const boom = 2.9;
      if (t >= THROW1 && t < boom + 0.5) {
        ring.scale.setScalar(2.4); mat(ring).opacity = 0.9;
        disc.scale.setScalar(2.4 * clamp01((t - THROW1) / (boom - THROW1))); mat(disc).opacity = 0.28 + 0.12 * Math.sin(t * 16);
      }
      hero.position.x = -3 - 0.9 * ease((t - 1.2) / 1.2);   // RUN.
      if (t > 1.2 && t < 2.4) { hero.rotation.y = -Math.PI / 2; hero.position.y = Math.abs(Math.sin(t * 14)) * 0.12; }
      if (t >= boom) {
        beacon.visible = false;
        const k = (t - boom) / 0.7;
        beam.scale.set(2.2 * (1 - 0.5 * clamp01(k)), 1, 2.2 * (1 - 0.5 * clamp01(k))); mat(beam).opacity = 0.9 * (1 - clamp01(k));
        cherubs.forEach((c) => c.m.scale.setScalar(0.001));
      }
    } else if (kind === MiracleKind.Dome) {
      const up = 1.2, R = 2.5, end = 4.2;
      if (t >= up) {
        dome.scale.setScalar(R * ease((t - up) / 0.35));
        mat(dome).opacity = 0.34 * (1 - clamp01((t - end) / 0.4));
      }
      // cherubs charge in and bounce off the dome wall
      cherubs.forEach((c, i) => {
        const edge = target.x + Math.sqrt(Math.max(0.2, R * R - (c.bz - target.z) ** 2)) + 0.35;
        const x = c.bx + 1.2 - 2.3 * t;
        const tHit = (c.bx + 1.2 - edge) / 2.3;
        c.m.position.x = t >= up && x < edge ? edge + Math.abs(Math.sin((t - Math.max(tHit, up)) * 4.2 + i)) * 0.9 : Math.max(x, t < up ? -9 : edge);
      });
    } else {
      const land = 2.3;
      fallen.rotation.set(0, Math.PI / 2, Math.PI / 2); fallen.position.set(0.1, 0.3, 0.5); fallen.scale.setScalar(1);
      if (t >= THROW1 && t < land) { ring.scale.setScalar(1.7); mat(ring).opacity = 0.9; disc.scale.setScalar(1.7 * clamp01((t - THROW1) / (land - THROW1))); mat(disc).opacity = 0.3; }
      if (t >= 1.9) {
        bell.visible = true;
        const k = clamp01((t - 1.9) / (land - 1.9));
        bell.position.set(target.x, 11 * (1 - k * k), target.z);
        bell.scale.setScalar(Math.max(0.001, 1 - ease((t - 3.9) / 0.4)));
      }
      if (t >= land) {
        beacon.visible = false;
        scatter(t, land, 5);
        const k = (t - land) / 0.5;
        ring.scale.setScalar(1.7 + ease(k) * 2.2); mat(ring).opacity = 0.9 * (1 - clamp01(k));
        // the fallen teammate is back on their feet beside the bell
        const s = ease((t - land) / 0.3);
        fallen.rotation.set(0, Math.PI / 2, 0); fallen.position.set(target.x - 1.7, Math.sin(clamp01((t - land) / 0.45) * Math.PI) * 0.5, target.z + 0.5); fallen.scale.setScalar(0.4 + 0.6 * s);
      }
    }
  };
  return { scene, step, ctx };
}

let renderer: THREE.WebGLRenderer | null = null;
let minis: Mini[] = [];
let raf = 0, t0 = 0, lastDraw = 0, turn = 0;
const cam = new THREE.PerspectiveCamera(30, W / H, 0.1, 100);
cam.position.set(0.5, 3.6, 5.4); cam.lookAt(0.5, 0.75, 0);

/** Attach previews to every `canvas[data-miracle]` inside `root`, and run them while `visible()` holds. */
export function startMiraclePreviews(root: HTMLElement, visible: () => boolean) {
  if (!renderer) {
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); renderer.setSize(W, H, false); renderer.setClearColor(0x000000, 0); }
    catch { return; }   // no second WebGL context: the cards simply stay without a preview
  }
  if (!minis.length) {
    root.querySelectorAll<HTMLCanvasElement>('canvas[data-miracle]').forEach((c) => {
      c.width = W; c.height = H;
      const ctx = c.getContext('2d');
      if (ctx) minis.push(build(Number(c.dataset.miracle) as MiracleKind, ctx));
    });
  }
  if (raf) return;
  t0 = performance.now();
  const frame = (now: number) => {
    if (!visible()) { raf = 0; return; }
    raf = requestAnimationFrame(frame);
    if (now - lastDraw < 14 || !minis.length) return;
    lastDraw = now;
    // One scene per frame, round-robin. Drawing all four and copying each out within a single frame
    // made phone GPUs hand back half-finished or mixed images; one render, one copy is reliable and cheaper.
    const m = minis[turn++ % minis.length];
    m.step(((now - t0) / 1000) % LOOP);
    renderer!.clear();
    renderer!.render(m.scene, cam);
    renderer!.getContext().flush();
    m.ctx.clearRect(0, 0, W, H);
    m.ctx.drawImage(renderer!.domElement, 0, 0);
  };
  raf = requestAnimationFrame(frame);
}
