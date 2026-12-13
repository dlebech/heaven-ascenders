import * as THREE from 'three';
import { makeModel, materialsOf } from './models.ts';
import {
  MAPS, PLATFORM_THICKNESS, BEACON_RADIUS, EXTRACT_RADIUS, ENEMY, EnemyType, EState, PropKind, ShotKind,
  MiracleKind, MState, MIRACLES, WEAPONS, WeaponKind, PILLAR, BLOCK,
} from '../shared/constants.ts';

const IS_TOUCH = matchMedia('(pointer: coarse)').matches;
const TMP = new THREE.Vector3();
const TMPQ = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const k = (dt: number, rate: number) => 1 - Math.exp(-dt * rate);
const angLerp = (a: number, b: number, f: number) => a + (((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * f;

interface PlayerView {
  g: THREE.Group; model: THREE.Object3D; parts: Record<string, THREE.Object3D | undefined>; label: THREE.Sprite; labelKey: string;
  ring: THREE.Mesh; px: number; pz: number; phase: number; speed: number; color: string; mats: THREE.MeshStandardMaterial[]; flash: number; lastHp: number;
}
interface EnemyView {
  g: THREE.Group; model: THREE.Object3D; type: number; parts: Record<string, THREE.Object3D | undefined>; mats: THREE.MeshStandardMaterial[]; base: THREE.Color[];
  flash: number; lastHp: number; px: number; pz: number; phase: number; speed: number;
  tele?: THREE.Mesh; shield?: THREE.Mesh; cast?: THREE.Mesh; bar?: THREE.Sprite; barBg?: THREE.Sprite; seed: number;
}
interface PropView { g: THREE.Object3D; kind: number; lastHp: number; mats: THREE.MeshStandardMaterial[]; flash: number }
interface ShotView { m: THREE.Mesh; vx: number; vz: number; kind: number; age: number }
interface PickupView { g: THREE.Group; gun: THREE.Object3D; ring: THREE.Mesh }

/** Dropped weapons are a few boxes each: the committed .glb models come out of Blender and are not hand-edited. */
function weaponModel(kind: number) {
  const g = new THREE.Group();
  const col = new THREE.Color(WEAPONS[kind]?.color ?? '#ffffff');
  const dark = new THREE.MeshStandardMaterial({ color: 0x2b3550, roughness: 0.5, metalness: 0.4 });
  const glow = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.7, roughness: 0.4 });
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); g.add(b); };
  if (kind === WeaponKind.Flamethrower) {
    box(0.9, 0.2, 0.2, 0.1, 0, 0, dark);            // barrel
    box(0.22, 0.3, 0.3, 0.62, 0, 0, glow);          // nozzle
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.7, 12), glow); tank.rotation.z = Math.PI / 2; tank.position.set(-0.15, -0.3, 0); g.add(tank);
    box(0.14, 0.3, 0.14, -0.45, -0.1, 0, dark);     // grip
  } else {
    box(1.2, 0.16, 0.16, 0.2, 0.02, 0, dark);       // long barrel
    box(0.6, 0.3, 0.24, -0.25, 0, 0, glow);         // body
    box(0.2, 0.5, 0.2, -0.15, -0.36, 0, dark);      // magazine
    box(0.14, 0.26, 0.14, -0.5, -0.24, 0, dark);    // grip
  }
  return g;
}
interface MiracleView { g: THREE.Group; orb: THREE.Object3D; kind: number; state: number; ring?: THREE.Mesh; fill?: THREE.Mesh; extra?: THREE.Object3D; t0: number; trailT: number }
interface ObjView { g: THREE.Group; crystal?: THREE.Object3D; crystalMat?: THREE.MeshStandardMaterial; ring: THREE.Mesh; fill: THREE.Mesh; beam: THREE.Mesh; active: boolean }
interface Effect { update(dt: number): boolean }

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export class Renderer3D {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(38, 1, 1, 400);
  private sun: THREE.DirectionalLight;
  private camTarget = new THREE.Vector3(0, 0, 0);
  private shakeAmt = 0;
  private players = new Map<string, PlayerView>();
  private enemies = new Map<string, EnemyView>();
  private props = new Map<string, PropView>();
  private shots = new Map<string, ShotView>();
  private miracles = new Map<string, MiracleView>();
  private objectives = new Map<string, ObjView>();
  private pickups = new Map<string, PickupView>();
  private hemi = new THREE.HemisphereLight(0xffffff, 0x9cc0ee, 1.05);
  private cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x9cc4ea, emissiveIntensity: 0.32, flatShading: true });
  private mapIdx = -1; private mapGroup = new THREE.Group(); private previewIdx = -1; private previewGroup = new THREE.Group(); private buildMap: (i: number) => void = () => {};
  private aimRing: THREE.Group; private aimRingMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false });
  private effects: Effect[] = [];
  private clouds: THREE.InstancedMesh;
  private cloudData: { x: number; y: number; z: number; s: number; v: number }[] = [];
  private extractRing: THREE.Mesh; private extractBeam: THREE.Mesh; private extractGlow: THREE.Mesh;
  private aimLine: THREE.Mesh;
  private markRing: THREE.Mesh;
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.9);
  clock = 0;              // smoothed server clock
  time = 0;               // local time
  menuMode = true;
  myPos = new THREE.Vector3();
  // particles
  private pN = 500; private pMesh: THREE.InstancedMesh; private pPos = new Float32Array(this.pN * 3); private pVel = new Float32Array(this.pN * 3);
  private pLife = new Float32Array(this.pN); private pMax = new Float32Array(this.pN); private pSize = new Float32Array(this.pN); private pGrav = new Float32Array(this.pN);
  private pNext = 0; private pColor = new THREE.Color(); private pMat = new THREE.Matrix4();
  // shared geo/mats
  private bulletGeo = new THREE.BoxGeometry(0.14, 0.14, 1.3);
  private bulletMat = new THREE.MeshBasicMaterial({ color: 0xfff3a0 });
  private orbGeo = new THREE.IcosahedronGeometry(0.34, 1);
  private orbMat = new THREE.MeshBasicMaterial({ color: 0xff5fd2 });
  private flameGeo = new THREE.IcosahedronGeometry(0.3, 1);
  private flameMat = new THREE.MeshBasicMaterial({ color: 0xff6a14, transparent: true, opacity: 0.62, depthWrite: false });
  private ringGeo = new THREE.RingGeometry(0.93, 1, 56).rotateX(-Math.PI / 2);
  private discGeo = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
  private sphereGeo = new THREE.SphereGeometry(1, 20, 14);
  private domeGeo = new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
  private beamGeo = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !IS_TOUCH, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, IS_TOUCH ? 1.5 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // sky, haze and light colours come from the map's look, set in buildMap
    this.scene.fog = new THREE.Fog(0x8fcdf7, 60, 170);

    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff4e0, 1.75);
    this.sun.position.set(18, 40, 14);
    this.sun.castShadow = true;
    const sm = IS_TOUCH ? 1024 : 2048;
    this.sun.shadow.mapSize.set(sm, sm);
    const sc = this.sun.shadow.camera; sc.left = -36; sc.right = 36; sc.top = 36; sc.bottom = -36; sc.near = 5; sc.far = 110;
    this.sun.shadow.bias = -0.0008; this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target);

    this.buildArena();

    // clouds
    const cg = new THREE.IcosahedronGeometry(1, 1);
    const cm = this.cloudMat; cm.emissive.set(MAPS[this.mapIdx].look.cloud);
    const NC = IS_TOUCH ? 80 : 130;
    this.clouds = new THREE.InstancedMesh(cg, cm, NC);
    for (let i = 0; i < NC; i++) {
      const under = i < NC * 0.45;
      let x: number, z: number, y: number, s: number;
      if (under) {
        // puffs hugging the underside of the platforms
        const p = MAPS[0].platforms[i % MAPS[0].platforms.length];
        x = p.x + (Math.random() - 0.5) * (p.w + 3); z = p.z + (Math.random() - 0.5) * (p.d + 3);
        y = -4.5 - Math.random() * 3; s = 2 + Math.random() * 2.6;
      } else {
        const a = Math.random() * Math.PI * 2, r = 30 + Math.random() * 110;
        x = Math.sin(a) * r; z = Math.cos(a) * r; y = -22 - Math.random() * 30; s = 4 + Math.random() * 9;
      }
      this.cloudData.push({ x, y, z, s, v: under ? 0 : 0.4 + Math.random() * 0.8 });
    }
    this.clouds.frustumCulled = false;
    this.scene.add(this.clouds);

    // extraction pad
    const padMat = new THREE.MeshBasicMaterial({ color: 0xf2c14e, transparent: true, opacity: 0.55, depthWrite: false });
    this.extractRing = new THREE.Mesh(new THREE.RingGeometry(EXTRACT_RADIUS - 0.35, EXTRACT_RADIUS, 64).rotateX(-Math.PI / 2), padMat);
    this.extractRing.position.y = 0.03;
    this.extractBeam = new THREE.Mesh(this.beamGeo, new THREE.MeshBasicMaterial({ color: 0xffd766, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.extractBeam.scale.set(1, 120, 1);
    this.extractGlow = new THREE.Mesh(this.discGeo, new THREE.MeshBasicMaterial({ color: 0xffc933, transparent: true, opacity: 0, depthWrite: false }));
    this.extractGlow.position.y = 0.04;
    this.scene.add(this.extractRing, this.extractBeam, this.extractGlow);

    this.markRing = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: 0x3fdc7a, transparent: true, opacity: 0.9, depthWrite: false }));
    this.markRing.position.y = 0.06; this.markRing.visible = false; this.scene.add(this.markRing);

    // where a miracle will land: an outline the size of its blast, and a dot at the centre
    this.aimRing = new THREE.Group();
    const aimOut = new THREE.Mesh(this.ringGeo, this.aimRingMat); aimOut.name = 'out';
    const aimDot = new THREE.Mesh(this.discGeo, this.aimRingMat); aimDot.scale.setScalar(0.28);
    this.aimRing.add(aimOut, aimDot); this.aimRing.position.y = 0.09; this.aimRing.visible = false; this.scene.add(this.aimRing);

    // local aim guide
    this.aimLine = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 9).rotateX(-Math.PI / 2).translate(0, 0, 5.6),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.38, depthWrite: false }));
    this.aimLine.visible = false; this.scene.add(this.aimLine);

    // particles
    this.pMesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.5), new THREE.MeshBasicMaterial({ color: 0xffffff }), this.pN);
    this.pMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pMesh.frustumCulled = false;
    for (let i = 0; i < this.pN; i++) { this.pMesh.setColorAt(i, this.pColor.set(0xffffff)); this.pMesh.setMatrixAt(i, this.pMat.makeScale(0, 0, 0)); }
    this.scene.add(this.pMesh);

    this.resize();
    addEventListener('resize', () => this.resize());
  }

  private buildArena() {
    const tile = canvasTex(256, 256, (c) => {
      c.fillStyle = '#f7f6f3'; c.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        c.fillStyle = (i + j) % 2 ? '#eceaf0' : '#fbfaf8'; c.fillRect(i * 128 + 3, j * 128 + 3, 122, 122);
      }
      c.strokeStyle = 'rgba(160,150,170,0.25)'; c.lineWidth = 1.2;
      for (let n = 0; n < 14; n++) { // marble veins
        c.beginPath(); let x = Math.random() * 256, y = Math.random() * 256; c.moveTo(x, y);
        for (let s = 0; s < 6; s++) { x += (Math.random() - 0.5) * 60; y += (Math.random() - 0.5) * 60; c.lineTo(x, y); }
        c.stroke();
      }
      c.strokeStyle = '#e3c877'; c.lineWidth = 3; c.strokeRect(1.5, 1.5, 253, 253);
    });
    tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
    const gold = new THREE.MeshStandardMaterial({ color: 0xf2c14e, roughness: 0.35, metalness: 0.6 });
    const under = new THREE.MeshStandardMaterial({ color: 0xd9d4e6, roughness: 0.9, flatShading: true });
    // the slabs are rebuilt whenever the mission's map changes
    this.scene.add(this.mapGroup, this.previewGroup);
    this.buildMap = (i) => {
      this.mapIdx = i;
      for (const o of [...this.mapGroup.children]) {
        this.mapGroup.remove(o);
        const m = o as THREE.Mesh; m.geometry.dispose();
        for (const mt of Array.isArray(m.material) ? m.material : [m.material]) { if (mt !== gold && mt !== under) { (mt as THREE.MeshStandardMaterial).map?.dispose(); mt.dispose(); } }
      }
      const map = MAPS[i] ?? MAPS[0], look = map.look;
      (this.scene.background as THREE.Texture | null)?.dispose();
      this.scene.background = canvasTex(4, 256, (c) => {
        const g = c.createLinearGradient(0, 0, 0, 256);
        g.addColorStop(0, look.sky[0]); g.addColorStop(0.55, look.sky[1]); g.addColorStop(1, look.sky[2]);
        c.fillStyle = g; c.fillRect(0, 0, 4, 256);
      });
      (this.scene.fog as THREE.Fog).color.set(look.fog);
      this.sun.color.set(look.sun); this.hemi.groundColor.set(look.ground); this.cloudMat.emissive.set(look.cloud);
      for (const p of map.platforms) {
      const t = tile.clone(); t.repeat.set(p.w / 8, p.d / 8); t.needsUpdate = true;
      const top = new THREE.MeshStandardMaterial({ map: t, color: look.marble, roughness: 0.55, metalness: 0.05 });
      const side = new THREE.MeshStandardMaterial({ color: new THREE.Color(0xf1ede4).multiply(new THREE.Color(look.marble)), roughness: 0.7 });
      const slab = new THREE.Mesh(new THREE.BoxGeometry(p.w, PLATFORM_THICKNESS, p.d), [side, side, top, side, side, side]);
      slab.position.set(p.x, -PLATFORM_THICKNESS / 2, p.z); slab.receiveShadow = true;
      const trim = new THREE.Mesh(new THREE.BoxGeometry(p.w + 0.5, 0.45, p.d + 0.5), gold);
      trim.position.set(p.x, -0.55, p.z);
      const belly = new THREE.Mesh(new THREE.CylinderGeometry(Math.min(p.w, p.d) * 0.47, 1.5, 9, 7, 1), under);
      belly.scale.set(p.w / Math.min(p.w, p.d), 1, p.d / Math.min(p.w, p.d));
      belly.position.set(p.x, -PLATFORM_THICKNESS - 4.4, p.z);
      this.mapGroup.add(slab, trim, belly);
      }
    };
    this.buildMap(0);
    // centre sigil
    const sig = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.5, 6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xe9c25c, transparent: true, opacity: 0.7, depthWrite: false }));
    sig.position.y = 0.025; this.scene.add(sig);
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------------ particles & effects
  private emit(x: number, y: number, z: number, n: number, color: number, speed: number, life: number, size = 0.3, grav = 14, up = 0.6) {
    for (let i = 0; i < n; i++) {
      const j = this.pNext; this.pNext = (this.pNext + 1) % this.pN;
      const a = Math.random() * Math.PI * 2, sp = speed * (0.35 + Math.random() * 0.65);
      this.pPos[j * 3] = x; this.pPos[j * 3 + 1] = y; this.pPos[j * 3 + 2] = z;
      this.pVel[j * 3] = Math.sin(a) * sp; this.pVel[j * 3 + 1] = sp * up * (0.4 + Math.random()); this.pVel[j * 3 + 2] = Math.cos(a) * sp;
      this.pLife[j] = this.pMax[j] = life * (0.6 + Math.random() * 0.6); this.pSize[j] = size * (0.6 + Math.random() * 0.8); this.pGrav[j] = grav;
      this.pMesh.setColorAt(j, this.pColor.set(color));
    }
    if (this.pMesh.instanceColor) this.pMesh.instanceColor.needsUpdate = true;
  }

  private stepParticles(dt: number) {
    const e = new THREE.Euler();
    for (let j = 0; j < this.pN; j++) {
      if (this.pLife[j] <= 0) continue;
      this.pLife[j] -= dt;
      if (this.pLife[j] <= 0) { this.pMesh.setMatrixAt(j, this.pMat.makeScale(0, 0, 0)); continue; }
      this.pVel[j * 3 + 1] -= this.pGrav[j] * dt;
      this.pPos[j * 3] += this.pVel[j * 3] * dt; this.pPos[j * 3 + 1] += this.pVel[j * 3 + 1] * dt; this.pPos[j * 3 + 2] += this.pVel[j * 3 + 2] * dt;
      const f = this.pLife[j] / this.pMax[j];
      const s = this.pSize[j] * Math.min(1, f * 2.5);
      e.set(j + this.time * 5, j * 1.7 + this.time * 3, 0);
      this.pMat.makeRotationFromEuler(e).scale(TMP.set(s, s, s)).setPosition(this.pPos[j * 3], this.pPos[j * 3 + 1], this.pPos[j * 3 + 2]);
      this.pMesh.setMatrixAt(j, this.pMat);
    }
    this.pMesh.instanceMatrix.needsUpdate = true;
  }

  /** Flat expanding ring on the ground. */
  private ringFx(x: number, z: number, r0: number, r1: number, dur: number, color: number, opacity = 0.9) {
    const m = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.position.set(x, 0.08, z); this.scene.add(m);
    let t = 0;
    this.effects.push({ update: (dt) => {
      t += dt; const f = Math.min(1, t / dur); const e = 1 - (1 - f) * (1 - f);
      m.scale.setScalar(r0 + (r1 - r0) * e); (m.material as THREE.MeshBasicMaterial).opacity = opacity * (1 - f);
      if (f >= 1) { this.scene.remove(m); (m.material as THREE.Material).dispose(); return true; }
      return false;
    } });
  }

  private flashFx(x: number, y: number, z: number, r: number, dur: number, color: number) {
    const m = new THREE.Mesh(this.sphereGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.position.set(x, y, z); this.scene.add(m);
    let t = 0;
    this.effects.push({ update: (dt) => {
      t += dt; const f = Math.min(1, t / dur);
      m.scale.setScalar(r * (0.25 + 0.75 * Math.sqrt(f))); (m.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - f) * (1 - f);
      if (f >= 1) { this.scene.remove(m); (m.material as THREE.Material).dispose(); return true; }
      return false;
    } });
  }

  private beamFx(x: number, z: number, r: number, dur: number, color: number) {
    const m = new THREE.Mesh(this.beamGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    m.position.set(x, 0, z); m.scale.set(r, 140, r); this.scene.add(m);
    let t = 0;
    this.effects.push({ update: (dt) => {
      t += dt; const f = Math.min(1, t / dur);
      const w = r * (1 - f * 0.85); m.scale.set(w, 140, w); (m.material as THREE.MeshBasicMaterial).opacity = 1 - f * f;
      if (f >= 1) { this.scene.remove(m); (m.material as THREE.Material).dispose(); return true; }
      return false;
    } });
  }

  shake(amount: number, x?: number, z?: number) {
    if (x !== undefined && z !== undefined) {
      const d = Math.hypot(x - this.camTarget.x, z - this.camTarget.z);
      amount *= Math.max(0, 1 - d / 45);
    }
    this.shakeAmt = Math.min(2.2, Math.max(this.shakeAmt, amount));
  }

  /** Shows the landing ring for a miracle being aimed. Call with no arguments to hide it. */
  aimMarker(x?: number, z?: number, radius = 1, color = '#ffffff') {
    this.aimRing.visible = x !== undefined && z !== undefined;
    if (x === undefined || z === undefined) return;
    this.aimRing.position.x = x; this.aimRing.position.z = z;
    this.aimRing.getObjectByName('out')!.scale.setScalar(radius);
    this.aimRingMat.color.set(color);
    this.aimRingMat.opacity = 0.75 + 0.2 * Math.sin(this.time * 9);
  }

  /** Server-broadcast one-shot effects. */
  fx(type: string, x: number, z: number, a: number, _b: number | string) {
    switch (type) {
      case 'boom': {
        const big = a >= 7;
        const kind = _b as number;
        const col = kind === MiracleKind.Smite ? 0xfff0a0 : kind === MiracleKind.Bell ? 0xd8ffb0 : kind === MiracleKind.Shock ? 0xd9b8ff : 0xffa24a;
        this.flashFx(x, 0.5, z, a * 0.9, big ? 0.55 : 0.4, col);
        this.ringFx(x, z, 1, a * 1.5, big ? 0.7 : 0.5, 0xffffff);
        this.ringFx(x, z, 0.5, a, 0.9, col, 0.6);
        this.emit(x, 0.6, z, big ? 70 : 34, col, a * 2.4, 0.9, 0.42, 16, 0.9);
        this.emit(x, 0.4, z, big ? 30 : 14, 0xffffff, a * 1.4, 1.3, 0.6, 3, 0.4);
        if (kind === MiracleKind.Smite) this.beamFx(x, z, 4.2, 0.9, 0xfff3b8);
        if (kind === MiracleKind.Bell) this.podFx(x, z);
        this.shake(big ? 1.9 : 0.9, x, z);
        break;
      }
      case 'hit': {
        const col = a === 1 ? 0xff5a5a : a === 2 ? 0x8ae8ff : a === 3 ? 0xf2efe6 : a === 4 ? 0xff7a2a : 0xffe9a0;
        this.emit(x, 1, z, a === 3 ? 3 : 5, col, a === 4 ? 2.5 : 5, 0.3, 0.2, a === 4 ? -4 : 10, 0.5);
        break;
      }
      case 'edie': {
        const cols = [0xffd9cf, 0xc99bff, 0xf2c14e, 0x7df0e4];
        const big = a === EnemyType.Golem;
        this.emit(x, 0.8, z, big ? 60 : 14, cols[a] ?? 0xffffff, big ? 13 : 7, big ? 1.4 : 0.8, big ? 0.7 : 0.3, 14, 1);
        this.emit(x, 1, z, big ? 20 : 8, 0xffffff, 4, 1.1, 0.26, 2.5, 1.2); // feathers
        this.ringFx(x, z, 0.3, big ? 6 : 1.8, 0.35, 0xffffff, 0.7);
        if (big) this.shake(1.2, x, z);
        break;
      }
      case 'pdie': this.emit(x, 1, z, 40, 0xffffff, 8, 1.2, 0.35, 8, 1.2); this.emit(x, 1, z, 20, 0xffd24a, 6, 1.4, 0.3, 4, 1.6); this.ringFx(x, z, 0.5, 4, 0.5, 0xff8a8a); this.shake(0.6, x, z); break;
      case 'break': this.emit(x, 0.8, z, 22, 0xf4f1ea, 8, 1.0, 0.5, 20, 0.9); this.emit(x, 0.8, z, 6, 0xf2c14e, 7, 0.9, 0.3, 20, 1); this.shake(0.35, x, z); break;
      case 'pickup': { const c = new THREE.Color(WEAPONS[a]?.color ?? '#ffffff').getHex(); this.ringFx(x, z, 0.4, 3, 0.45, c); this.emit(x, 1, z, 18, c, 5, 0.7, 0.26, -2, 1); break; }
      case 'spawn': this.ringFx(x, z, 3.5, 0.6, 0.9, 0xff9ad5, 0.8); break;
      case 'thud': this.ringFx(x, z, 1, 7, 0.5, 0xffffff, 0.9); this.emit(x, 0.2, z, 26, 0xe9e4da, 9, 0.8, 0.5, 10, 0.4); this.shake(1.3, x, z); break;
      case 'bonk': this.emit(x, 1.2, z, 12, 0xfff3a0, 9, 0.5, 0.35, 12, 0.8); this.ringFx(x, z, 0.3, 2.6, 0.25, 0xffffff); this.shake(0.8, x, z); break;
      case 'charge': this.emit(x, 0.2, z, 16, 0xe9e4da, 6, 0.7, 0.5, 6, 0.3); this.shake(0.4, x, z); break;
      case 'weave': this.ringFx(x, z, 0.5, a ? 3.5 : 11, 0.6, a ? 0xff9ad5 : 0x7df0e4, 0.9); break;
      case 'shieldpop': this.emit(x, 1, z, 10, 0x8ae8ff, 6, 0.4, 0.25, 4, 0.8); break;
      case 'beacon': this.ringFx(x, z, 1, 14, 0.9, 0xffe066); this.beamFx(x, z, 1.6, 1.2, 0xffe9a0); this.emit(x, 2, z, 50, 0xffe066, 10, 1.3, 0.35, 6, 1.4); this.shake(0.5, x, z); break;
      case 'revive': this.beamFx(x, z, 1.3, 0.9, 0xd8ffb0); this.emit(x, 1, z, 26, 0xd8ffb0, 6, 1.0, 0.3, -3, 1); break;
      case 'flask': this.ringFx(x, z, 0.4, 2.4, 0.5, 0x8dffb0); this.emit(x, 1.2, z, 22, 0x8dffb0, 3.5, 0.9, 0.26, -5, 1); break;
      case 'dive': this.emit(x, 0.2, z, 8, 0xf2efe6, 4, 0.45, 0.4, 4, 0.3); break;
      case 'bite': this.emit(x, 1, z, 4, 0xff7a7a, 4, 0.3, 0.2, 8, 0.6); break;
      case 'fizz': this.emit(x, 0, z, 8, 0xaaaaaa, 3, 0.5, 0.2, 4, 1); break;
      case 'domeend': this.ringFx(x, z, MIRACLES[MiracleKind.Dome].radius, MIRACLES[MiracleKind.Dome].radius * 1.3, 0.4, 0x8ae8ff); break;
      case 'extract': this.ringFx(0, 0, 1, 30, 1.4, 0xffe066); this.shake(0.6); break;
      case 'win': this.beamFx(0, 0, EXTRACT_RADIUS, 2.5, 0xfff3b8); this.shake(1.5); break;
    }
  }

  private podFx(x: number, z: number) {
    const pod = makeModel('pod');
    pod.position.set(x, 0, z); this.scene.add(pod);
    let t = 0;
    this.effects.push({ update: (dt) => {
      t += dt;
      pod.rotation.z = Math.sin(t * 22) * 0.12 * Math.max(0, 1 - t / 1.2);
      if (t > 1.6) pod.position.y += dt * 40 * (t - 1.6 + 0.2);
      if (t > 3) { this.scene.remove(pod); return true; }
      return false;
    } });
  }

  // ------------------------------------------------------------------ views
  private label(name: string, color: string) {
    const tex = canvasTex(256, 64, (c) => {
      c.font = '700 30px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineWidth = 6; c.strokeStyle = 'rgba(20,30,60,0.85)'; c.strokeText(name, 128, 32);
      c.fillStyle = color; c.fillText(name, 128, 32);
    });
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    s.scale.set(3.4, 0.85, 1); s.position.y = 2.9; s.renderOrder = 10;
    return s;
  }

  private mkPlayer(s: any): PlayerView {
    const g = new THREE.Group();
    const model = makeModel('ascender', { armor: s.color, halo: s.color });
    g.add(model);
    const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity: 0.85, depthWrite: false }));
    ring.scale.setScalar(0.95); ring.position.y = 0.05; g.add(ring);
    const label = this.label(s.name, s.color); g.add(label);
    const parts: PlayerView['parts'] = {};
    for (const n of ['Body', 'Head', 'ArmL', 'ArmR', 'LegL', 'LegR', 'Gun', 'Halo']) parts[n] = model.getObjectByName(n);
    g.position.set(s.x, s.y, s.z);
    this.scene.add(g);
    return { g, model, parts, label, labelKey: s.name + s.color, ring, px: s.x, pz: s.z, phase: 0, speed: 0, color: s.color, mats: materialsOf(model), flash: 0, lastHp: s.hp };
  }

  private mkEnemy(s: any): EnemyView {
    const g = new THREE.Group();
    const names = ['cherub', 'seraphim', 'golem', 'weaver'] as const;
    const model = makeModel(names[s.type] ?? 'cherub');
    g.add(model);
    const parts: EnemyView['parts'] = {};
    for (const n of ['Body', 'Head', 'ArmL', 'ArmR', 'LegL', 'LegR', 'WingL', 'WingR', 'Wing1L', 'Wing1R', 'Wing2L', 'Wing2R', 'Wing3L', 'Wing3R', 'Eye', 'Core', 'Ring1', 'Ring2', 'Ring3', 'Halo']) {
      const o = model.getObjectByName(n); if (o) parts[n] = o;
    }
    const mats = materialsOf(model);
    const v: EnemyView = { g, model, type: s.type, parts, mats, base: mats.map((m) => m.emissive.clone()), flash: 0, lastHp: s.hp, px: s.x, pz: s.z, phase: Math.random() * 6, speed: 0, seed: Math.random() * 100 };
    if (s.type === EnemyType.Golem) {
      const tele = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 27).rotateX(-Math.PI / 2).translate(0, 0, 13.5),
        new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.4, depthWrite: false }));
      tele.position.y = 0.07; tele.visible = false; g.add(tele); v.tele = tele;
    }
    if (s.type === EnemyType.Weaver) {
      const cast = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: 0x7df0e4, transparent: true, opacity: 0.8, depthWrite: false }));
      cast.position.y = 0.07; cast.visible = false; g.add(cast); v.cast = cast;
    }
    if (s.type === EnemyType.Golem || s.type === EnemyType.Weaver) {
      const w = s.type === EnemyType.Golem ? 3 : 1.8, y = s.type === EnemyType.Golem ? 4.1 : 3.2;
      v.barBg = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x1b2a4a, depthTest: false, transparent: true, opacity: 0.8 }));
      v.barBg.scale.set(w + 0.12, 0.3, 1); v.barBg.position.y = y; v.barBg.renderOrder = 9;
      v.bar = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xff5a4d, depthTest: false }));
      v.bar.center.set(0, 0.5); v.bar.scale.set(w, 0.18, 1); v.bar.position.set(-w / 2, y, 0); v.bar.renderOrder = 10;
      v.bar.userData.w = w;
    }
    g.position.set(s.x, s.y, s.z);
    this.scene.add(g);
    if (v.barBg && v.bar) this.scene.add(v.barBg, v.bar);
    return v;
  }

  private mkShield(v: EnemyView) {
    const r = ENEMY[v.type].radius * 1.5 + 0.35;
    const m = new THREE.Mesh(this.sphereGeo, new THREE.MeshBasicMaterial({ color: 0x35c9e8, transparent: true, opacity: 0.32, depthWrite: false }));
    m.scale.setScalar(r); m.position.y = ENEMY[v.type].radius + 0.3;
    v.g.add(m); v.shield = m;
  }

  private animEnemy(v: EnemyView, s: any, dt: number) {
    const t = this.time + v.seed, p = v.parts;
    const walk = Math.min(1, v.speed / 3);
    v.phase += dt * (4 + v.speed * 1.6);
    switch (v.type) {
      case EnemyType.Cherub: {
        const flap = Math.sin(t * 30) * 0.7;
        if (p.WingL) p.WingL.rotation.y = flap; if (p.WingR) p.WingR.rotation.y = -flap;
        v.model.position.y = 0.12 + Math.abs(Math.sin(v.phase * 1.2)) * 0.22 * walk;
        v.model.rotation.z = Math.sin(v.phase * 1.2) * 0.18 * walk;
        v.model.rotation.x = s.state === EState.Falling || s.y > 0.6 ? t * 9 : 0.18 * walk; // tumbles when punted
        break;
      }
      case EnemyType.Spitter: {
        for (let i = 1; i <= 3; i++) {
          const a = Math.sin(t * 5 + i * 0.9) * 0.35;
          const L = p[`Wing${i}L`], R = p[`Wing${i}R`];
          if (L) L.rotation.z = a; if (R) R.rotation.z = -a;
        }
        v.model.position.y = 0.15 + Math.sin(t * 2.4) * 0.12;
        if (p.Eye) p.Eye.scale.setScalar(1 + Math.max(0, Math.sin(t * 2.6)) * 0.12);
        break;
      }
      case EnemyType.Golem: {
        const sw = Math.sin(v.phase * 0.55);
        let armX = sw * 0.5 * walk, lean = 0;
        if (s.state === EState.Windup) { armX = -1.9 + Math.sin(t * 40) * 0.05; lean = -0.22; v.model.position.x = Math.sin(t * 60) * 0.05; }
        else if (s.state === EState.Charge) { armX = -1.2; lean = 0.42; v.model.position.x = 0; }
        else if (s.state === EState.Stun) { armX = 0.5; lean = 0.3 + Math.sin(t * 6) * 0.06; v.model.position.x = 0; }
        else v.model.position.x = 0;
        if (p.ArmL) p.ArmL.rotation.x = s.state === EState.Move ? armX : armX; if (p.ArmR) p.ArmR.rotation.x = s.state === EState.Move ? -armX : armX;
        if (p.LegL) p.LegL.rotation.x = -sw * 0.5 * walk; if (p.LegR) p.LegR.rotation.x = sw * 0.5 * walk;
        v.model.rotation.x += (lean - v.model.rotation.x) * k(dt, 10);
        v.model.position.y = Math.abs(sw) * 0.12 * walk;
        if (v.tele) {
          v.tele.visible = s.state === EState.Windup || s.state === EState.Charge;
          (v.tele.material as THREE.MeshBasicMaterial).opacity = s.state === EState.Windup ? 0.25 + 0.3 * Math.abs(Math.sin(t * 14)) : 0.18;
        }
        break;
      }
      case EnemyType.Weaver: {
        if (p.Ring1) p.Ring1.rotation.y += dt * 2.2; if (p.Ring2) p.Ring2.rotation.x += dt * 1.7; if (p.Ring3) p.Ring3.rotation.z += dt * 1.3;
        v.model.position.y = 0.1 + Math.sin(t * 1.8) * 0.2;
        const casting = s.state === EState.Cast;
        if (p.Core) p.Core.scale.setScalar(casting ? 1.25 + Math.sin(t * 30) * 0.12 : 1);
        if (v.cast) { v.cast.visible = casting; v.cast.scale.setScalar(1.5 + (Math.sin(t * 10) * 0.5 + 0.5) * 2.5); }
        break;
      }
    }
  }

  // ------------------------------------------------------------------ frame
  sync(state: any, myId: string, dt: number, localRot: number | null) {
    this.time += dt;
    // smooth server clock
    const st: number = state.t ?? 0;
    this.clock += dt;
    if (Math.abs(this.clock - st) > 0.3) this.clock = st; else this.clock += (st - this.clock) * 0.05;
    const now = this.clock;
    const playing = state.phase !== 'lobby';

    // ---- players
    const seen = new Set<string>();
    state.players.forEach((s: any, id: string) => {
      if (!playing) return;
      seen.add(id);
      let v = this.players.get(id);
      if (v && v.labelKey !== s.name + s.color) { this.scene.remove(v.g); this.players.delete(id); v = undefined; }
      if (!v) { v = this.mkPlayer(s); this.players.set(id, v); }
      v.g.visible = s.alive;
      if (!s.alive) { v.lastHp = 0; return; }
      const snap = Math.hypot(s.x - v.g.position.x, s.z - v.g.position.z) > 8;
      const f = snap ? 1 : k(dt, id === myId ? 22 : 16);
      v.g.position.x += (s.x - v.g.position.x) * f; v.g.position.y += (s.y - v.g.position.y) * f; v.g.position.z += (s.z - v.g.position.z) * f;
      const rot = id === myId && localRot !== null ? localRot : s.rot;
      v.model.rotation.y = angLerp(v.model.rotation.y, rot, id === myId ? 1 : k(dt, 18));
      const sp = Math.hypot(v.g.position.x - v.px, v.g.position.z - v.pz) / Math.max(dt, 0.001);
      v.speed += (sp - v.speed) * 0.25; v.px = v.g.position.x; v.pz = v.g.position.z;
      v.phase += dt * v.speed * 1.5;
      const walk = Math.min(1, v.speed / 5), sw = Math.sin(v.phase);
      const diving = now < s.diveUntil;
      const p = v.parts;
      if (p.LegL) p.LegL.rotation.x = diving ? 0.5 : sw * 0.8 * walk; if (p.LegR) p.LegR.rotation.x = diving ? 0.5 : -sw * 0.8 * walk;
      if (p.Halo) { p.Halo.rotation.y += dt * 2; }
      v.model.rotation.x += ((diving ? 1.25 : s.y > 0.5 ? -0.5 : 0) - v.model.rotation.x) * k(dt, 14);
      v.model.position.y = diving ? 0.5 : Math.abs(sw) * 0.08 * walk;
      v.ring.visible = s.y < 0.4 && s.y > -0.3;
      v.label.visible = id !== myId;
      // invulnerability blink + hurt flash
      const inv = now < s.invulnUntil;
      v.model.visible = !inv || Math.floor(this.time * 14) % 2 === 0;
      if (s.hp < v.lastHp) v.flash = 0.12;
      v.lastHp = s.hp;
      if (v.flash > 0) { v.flash -= dt; const on = v.flash > 0; for (const m of v.mats) if (!m.name.startsWith('Halo')) { m.emissive.setHex(on ? 0xff2020 : 0x000000); m.emissiveIntensity = on ? 1 : 0; } }
      if (id === myId) {
        this.myPos.copy(v.g.position);
        this.aimLine.position.set(v.g.position.x, 0.09, v.g.position.z); this.aimLine.rotation.y = rot;
      }
    });
    for (const [id, v] of this.players) if (!seen.has(id)) { this.scene.remove(v.g); this.players.delete(id); }
    const meS = state.players.get(myId);
    this.aimLine.visible = !!meS?.alive && playing && !this.menuMode && meS.y > -0.3 && meS.y < 0.5;

    // ---- enemies
    seen.clear();
    state.enemies.forEach((s: any, id: string) => {
      seen.add(id);
      let v = this.enemies.get(id);
      if (!v) { v = this.mkEnemy(s); this.enemies.set(id, v); }
      const f = k(dt, 15);
      v.g.position.x += (s.x - v.g.position.x) * f; v.g.position.y += (s.y - v.g.position.y) * k(dt, 22); v.g.position.z += (s.z - v.g.position.z) * f;
      v.g.rotation.y = angLerp(v.g.rotation.y, s.rot, k(dt, 12));
      const sp = Math.hypot(v.g.position.x - v.px, v.g.position.z - v.pz) / Math.max(dt, 0.001);
      v.speed += (sp - v.speed) * 0.25; v.px = v.g.position.x; v.pz = v.g.position.z;
      this.animEnemy(v, s, dt);
      if (s.hp < v.lastHp) v.flash = 0.09;
      v.lastHp = s.hp;
      if (v.flash > -0.1) {
        v.flash -= dt; const on = v.flash > 0;
        v.mats.forEach((m, i) => { if (on) { m.emissive.setHex(0xffffff); m.emissiveIntensity = Math.max(m.emissiveIntensity, 0.9); } else m.emissive.copy(v!.base[i]); });
        const sc = on ? 1.12 : 1; v.model.scale.setScalar(sc);
        if (!on) v.flash = -1;
      }
      if (s.shield && !v.shield) this.mkShield(v);
      if (v.shield) { v.shield.visible = s.shield; (v.shield.material as THREE.MeshBasicMaterial).opacity = 0.26 + Math.sin(this.time * 8) * 0.08; }
      if (v.bar && v.barBg) {
        const show = s.hp < ENEMY[v.type].hp;
        v.bar.visible = v.barBg.visible = show;
        const w = v.bar.userData.w as number;
        v.barBg.position.set(v.g.position.x, v.g.position.y + v.barBg.position.y - (v.barBg.userData.gy ?? 0), v.g.position.z);
        v.barBg.userData.gy = v.g.position.y;
        v.bar.position.set(v.g.position.x - w / 2, v.barBg.position.y, v.g.position.z);
        v.bar.scale.x = Math.max(0.001, w * (s.hp / ENEMY[v.type].hp));
      }
    });
    for (const [id, v] of this.enemies) if (!seen.has(id)) { this.scene.remove(v.g); if (v.bar) this.scene.remove(v.bar, v.barBg!); this.enemies.delete(id); }

    // ---- props
    seen.clear();
    state.props.forEach((s: any, id: string) => {
      seen.add(id);
      let v = this.props.get(id);
      if (!v) {
        const g = makeModel(s.kind === PropKind.Pillar ? 'pillar' : 'block');
        g.position.set(s.x, s.y, s.z); g.quaternion.set(s.qx, s.qy, s.qz, s.qw).normalize();
        this.scene.add(g);
        v = { g, kind: s.kind, lastHp: s.hp, mats: materialsOf(g), flash: 0 }; this.props.set(id, v);
      }
      const f = k(dt, 16);
      v.g.position.x += (s.x - v.g.position.x) * f; v.g.position.y += (s.y - v.g.position.y) * f; v.g.position.z += (s.z - v.g.position.z) * f;
      TMPQ.set(s.qx, s.qy, s.qz, s.qw).normalize();
      v.g.quaternion.slerp(TMPQ, f);
      if (s.hp < v.lastHp) v.flash = 0.08;
      v.lastHp = s.hp;
      if (v.flash > -0.1) { v.flash -= dt; const on = v.flash > 0; for (const m of v.mats) { m.emissive.setHex(on ? 0xffffff : 0); m.emissiveIntensity = on ? 0.5 : 0; } if (!on) v.flash = -1; }
    });
    for (const [id, v] of this.props) if (!seen.has(id)) { this.scene.remove(v.g); this.props.delete(id); }

    // in the lobby the scene behind the card previews the host's map choice; Random shows each map in turn
    const preview = state.phase === 'lobby' && state.mapPick !== undefined;
    const wantMap = preview ? (state.mapPick > 0 ? state.mapPick - 1 : Math.floor(this.time / 5) % MAPS.length) : (state.map ?? 0);
    if (wantMap !== this.mapIdx) this.buildMap(wantMap);
    this.previewGroup.visible = preview;
    if (preview && this.previewIdx !== wantMap) {
      this.previewIdx = wantMap;
      for (const o of [...this.previewGroup.children]) { this.previewGroup.remove(o); for (const m of materialsOf(o)) m.dispose(); }
      const put = (name: 'pillar' | 'block', x: number, y: number, z: number) => { const g = makeModel(name); g.position.set(x, y, z); this.previewGroup.add(g); };
      for (const [x, z] of MAPS[wantMap].pillars) put('pillar', x, PILLAR.half[1], z);
      for (const [x, z, y] of MAPS[wantMap].blocks) put('block', x, y ?? BLOCK.half[1], z);
    }

    // ---- dropped weapons: they spin and bob, and blink when about to vanish
    seen.clear();
    state.pickups?.forEach((s: any, id: string) => {
      seen.add(id);
      let v = this.pickups.get(id);
      if (!v) {
        const g = new THREE.Group(); g.position.set(s.x, 0, s.z);
        const gun = weaponModel(s.kind); gun.scale.setScalar(1.25); g.add(gun);
        const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: WEAPONS[s.kind]?.color ?? '#ffffff', transparent: true, opacity: 0.9, depthWrite: false }));
        ring.position.y = 0.06; g.add(ring);
        this.scene.add(g);
        v = { g, gun, ring }; this.pickups.set(id, v);
      }
      v.gun.position.y = 1.15 + Math.sin(this.time * 3) * 0.15; v.gun.rotation.y = this.time * 2.2;
      v.ring.scale.setScalar(1.0 + 0.12 * Math.sin(this.time * 5));
      v.g.visible = s.until - now > 5 || Math.sin(this.time * 14) > -0.3;
    });
    for (const [id, v] of this.pickups) if (!seen.has(id)) { this.scene.remove(v.g); this.pickups.delete(id); }

    // ---- shots
    seen.clear();
    state.shots.forEach((s: any, id: string) => {
      seen.add(id);
      let v = this.shots.get(id);
      if (!v) {
        const m = s.kind === ShotKind.Flame ? new THREE.Mesh(this.flameGeo, this.flameMat)
          : new THREE.Mesh(s.kind === ShotKind.Orb ? this.orbGeo : this.bulletGeo, s.kind === ShotKind.Orb ? this.orbMat : this.bulletMat);
        m.position.set(s.x, 1.0, s.z); m.rotation.y = Math.atan2(s.vx, s.vz);
        this.scene.add(m);
        v = { m, vx: s.vx, vz: s.vz, kind: s.kind, age: 0 }; this.shots.set(id, v);
      }
      v.m.position.x += v.vx * dt; v.m.position.z += v.vz * dt; v.age += dt;
      if (v.kind === ShotKind.Flame) {   // a puff that swells as it travels and sheds sparks
        v.m.scale.setScalar(0.7 + v.age * 5.5);
        if (Math.random() < 0.5) this.emit(v.m.position.x, 1, v.m.position.z, 1, Math.random() < 0.5 ? 0xffd24a : 0xff5a1a, 1.2, 0.3, 0.24, -6, 0.5);
      }
      if (v.kind === ShotKind.Orb) { v.m.scale.setScalar(1 + Math.sin(this.time * 25) * 0.18); if (Math.random() < 0.35) this.emit(v.m.position.x, 1, v.m.position.z, 1, 0xff9ae6, 0.6, 0.35, 0.22, 0, 0.2); }
    });
    for (const [id, v] of this.shots) if (!seen.has(id)) { this.scene.remove(v.m); this.shots.delete(id); }

    // ---- miracles
    seen.clear();
    state.miracles.forEach((s: any, id: string) => {
      seen.add(id);
      const def = MIRACLES[s.kind];
      let v = this.miracles.get(id);
      if (!v) {
        const g = new THREE.Group();
        const orb = makeModel('miracle', { glow: def.color }); g.add(orb);
        g.position.set(s.x, s.y, s.z); this.scene.add(g);
        v = { g, orb, kind: s.kind, state: -1, t0: now, trailT: 0 }; this.miracles.set(id, v);
      }
      if (s.state === MState.Fly) {
        const f = k(dt, 25);
        v.g.position.x += (s.x - v.g.position.x) * f; v.g.position.y += (s.y - v.g.position.y) * f; v.g.position.z += (s.z - v.g.position.z) * f;
        v.orb.rotation.x += dt * 9; v.orb.rotation.z += dt * 7;
        v.trailT -= dt; if (v.trailT <= 0) { v.trailT = 0.03; this.emit(v.g.position.x, v.g.position.y, v.g.position.z, 1, new THREE.Color(def.color).getHex(), 0.4, 0.4, 0.2, 0, 0.3); }
      } else {
        v.g.position.set(s.x, 0, s.z);
      }
      if (v.state !== s.state) {
        v.state = s.state; v.t0 = now;
        if (s.state !== MState.Fly) {
          v.orb.position.y = 0.28; v.orb.rotation.set(0, 0, 0);
          const col = new THREE.Color(def.color);
          v.ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.95, depthWrite: false }));
          v.ring.scale.setScalar(s.radius); v.ring.position.y = 0.06; v.g.add(v.ring);
          v.fill = new THREE.Mesh(this.discGeo, new THREE.MeshBasicMaterial({ color: s.kind === MiracleKind.Dome ? col : new THREE.Color(0xff4030), transparent: true, opacity: 0.22, depthWrite: false }));
          v.fill.position.y = 0.05; v.g.add(v.fill);
          if (s.kind === MiracleKind.Smite) {
            v.extra = new THREE.Mesh(this.beamGeo, new THREE.MeshBasicMaterial({ color: 0xfff3b8, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
            v.extra.scale.set(0.08, 140, 0.08); v.g.add(v.extra);
          } else if (s.kind === MiracleKind.Bell) {
            v.extra = makeModel('pod'); v.extra.position.y = 60; v.g.add(v.extra);
          } else if (s.kind === MiracleKind.Dome) {
            v.extra = new THREE.Mesh(this.domeGeo, new THREE.MeshBasicMaterial({ color: 0x3fc4f0, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }));
            v.extra.scale.setScalar(0.01); v.g.add(v.extra);
            v.fill.scale.setScalar(s.radius); (v.fill.material as THREE.MeshBasicMaterial).opacity = 0.1;
          }
        }
      }
      if (s.state === MState.Telegraph) {
        const total = Math.max(0.1, def.telegraph);
        const f = Math.min(1, Math.max(0, 1 - (s.until - now) / total));
        v.fill!.scale.setScalar(Math.max(0.01, s.radius * f));
        (v.ring!.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.4 * Math.sin(this.time * (10 + f * 30));
        if (s.kind === MiracleKind.Smite && v.extra) { const w = 0.08 + f * f * 0.9; v.extra.scale.set(w, 140, w); }
        if (s.kind === MiracleKind.Bell && v.extra) v.extra.position.y = 60 * (1 - f * f * f);
      } else if (s.state === MState.Active && s.kind === MiracleKind.Dome && v.extra) {
        const sc = s.radius * Math.min(1, (now - v.t0) / 0.35 + 0.05);
        v.extra.scale.setScalar(sc);
        const left = s.until - now;
        (v.extra as THREE.Mesh<any, THREE.MeshBasicMaterial>).material.opacity = left < 1.5 ? 0.1 + 0.12 * Math.abs(Math.sin(this.time * 12)) : 0.2 + Math.sin(this.time * 3) * 0.04;
      }
    });
    for (const [id, v] of this.miracles) if (!seen.has(id)) { this.scene.remove(v.g); this.miracles.delete(id); }

    // ---- objectives
    seen.clear();
    state.objectives.forEach((s: any, id: string) => {
      seen.add(id);
      let v = this.objectives.get(id);
      if (!v) {
        const g = new THREE.Group();
        const model = makeModel('beacon', { glow: '#8fa6bd' }); g.add(model);
        const crystal = model.getObjectByName('Crystal');
        let crystalMat: THREE.MeshStandardMaterial | undefined;
        crystal?.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial; if (m && !Array.isArray(m)) crystalMat = m; });
        const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: 0x4a9dff, transparent: true, opacity: 0.9, depthWrite: false }));
        ring.scale.setScalar(BEACON_RADIUS); ring.position.y = 0.05;
        const fill = new THREE.Mesh(this.discGeo, new THREE.MeshBasicMaterial({ color: 0x4a9dff, transparent: true, opacity: 0.25, depthWrite: false }));
        fill.position.y = 0.04; fill.scale.setScalar(0.01);
        const beam = new THREE.Mesh(this.beamGeo, new THREE.MeshBasicMaterial({ color: 0xffe9a0, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
        beam.scale.set(0.35, 120, 0.35); beam.position.y = 3; beam.visible = false;
        g.add(ring, fill, beam);
        g.position.set(s.x, 0, s.z); this.scene.add(g);
        v = { g, crystal, crystalMat, ring, fill, beam, active: false }; this.objectives.set(id, v);
      }
      v.fill.scale.setScalar(Math.max(0.01, BEACON_RADIUS * s.progress));
      if (v.crystal) { v.crystal.rotation.y += dt * (s.active ? 3 : 0.6 + s.progress * 6); v.crystal.position.y += Math.sin(this.time * 2) * 0.002; }
      if (s.active && !v.active) {
        v.active = true; v.beam.visible = true;
        (v.ring.material as THREE.MeshBasicMaterial).color.setHex(0xffd24a); (v.fill.material as THREE.MeshBasicMaterial).color.setHex(0xffd24a);
        if (v.crystalMat) { v.crystalMat.color.setHex(0xffe066); v.crystalMat.emissive.setHex(0xffc800); v.crystalMat.emissiveIntensity = 2.5; }
      }
      if (!s.active) (v.ring.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.35 * Math.sin(this.time * 3);
    });
    for (const [id, v] of this.objectives) if (!seen.has(id)) { this.scene.remove(v.g); this.objectives.delete(id); }

    // ---- training waypoint
    const mk = playing && state.tutorial && state.markR > 0;
    this.markRing.visible = !!mk;
    if (mk) { this.markRing.position.set(state.markX, 0.06, state.markZ); this.markRing.scale.setScalar(state.markR * (1 + Math.sin(this.time * 5) * 0.05)); }

    // ---- extraction pad
    const stage1 = playing && state.stage === 1;
    const er = this.extractRing.material as THREE.MeshBasicMaterial;
    er.opacity = stage1 ? 0.7 + 0.3 * Math.sin(this.time * 6) : 0.3;
    const ex = stage1 ? state.extract : 0;
    (this.extractBeam.material as THREE.MeshBasicMaterial).opacity = stage1 ? 0.03 + ex * 0.07 : 0;
    const bw = 0.4 + ex * (EXTRACT_RADIUS - 0.6);
    this.extractBeam.scale.set(bw, 120, bw);
    (this.extractGlow.material as THREE.MeshBasicMaterial).opacity = stage1 ? 0.1 + ex * 0.2 : 0;
    this.extractGlow.scale.setScalar(EXTRACT_RADIUS);
    if (stage1 && Math.random() < 0.5) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * bw;
      this.emit(Math.sin(a) * r, 0.2, Math.cos(a) * r, 1, 0xffe9a0, 0.5, 1.6, 0.25, -9, 1);
    }

    // ---- effects, particles, clouds
    for (let i = this.effects.length - 1; i >= 0; i--) if (this.effects[i].update(dt)) this.effects.splice(i, 1);
    this.stepParticles(dt);
    const M = this.pMat;
    for (let i = 0; i < this.cloudData.length; i++) {
      const c = this.cloudData[i];
      c.x += c.v * dt; if (c.x > 150) c.x = -150;
      M.makeScale(c.s * 1.6, c.s * 0.55, c.s).setPosition(c.x, c.y + Math.sin(this.time * 0.3 + i) * 0.3, c.z);
      this.clouds.setMatrixAt(i, M);
    }
    this.clouds.instanceMatrix.needsUpdate = true;

    this.updateCamera(state, myId, dt);
    this.renderer.render(this.scene, this.camera);
  }

  private updateCamera(state: any, myId: string, dt: number) {
    const aspect = this.camera.aspect;
    let tx = 0, tz = 0, dist = 1;
    if (this.menuMode) {
      const a = this.time * 0.07;
      this.camera.position.set(Math.sin(a) * 62, 40, Math.cos(a) * 62);
      this.camera.lookAt(0, 0, 0);
      this.camTarget.set(0, 0, 0);
    } else {
      const me = state.players.get(myId);
      if (me?.alive) { tx = this.myPos.x; tz = this.myPos.z; }
      else {
        // spectate the nearest living teammate
        let best = 1e9; tx = this.camTarget.x; tz = this.camTarget.z;
        for (const [id, v] of this.players) {
          const s = state.players.get(id);
          if (!s?.alive) continue;
          const d = Math.hypot(v.g.position.x - this.camTarget.x, v.g.position.z - this.camTarget.z);
          if (d < best) { best = d; tx = v.g.position.x; tz = v.g.position.z; }
        }
      }
      dist = Math.min(1.9, Math.max(1, 1.45 / aspect)) * (IS_TOUCH ? 0.86 : 1);
      const f = k(dt, 6);
      this.camTarget.x += (tx - this.camTarget.x) * f; this.camTarget.z += (tz - this.camTarget.z) * f;
      const sx = (Math.random() - 0.5) * this.shakeAmt, sy = (Math.random() - 0.5) * this.shakeAmt;
      this.camera.position.set(this.camTarget.x + sx, 25.5 * dist, this.camTarget.z + 17.5 * dist + sy);
      this.camera.lookAt(this.camTarget.x + sx, 0, this.camTarget.z + sy);
    }
    this.shakeAmt *= Math.exp(-dt * 7);
    this.sun.position.set(this.camTarget.x + 18, 40, this.camTarget.z + 14);
    this.sun.target.position.copy(this.camTarget);
  }

  /** Mouse position (client px) → point on the ground plane. */
  screenToGround(cx: number, cy: number, out: THREE.Vector3): THREE.Vector3 | null {
    TMP.set((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1, 0.5);
    this.raycaster.setFromCamera(new THREE.Vector2(TMP.x, TMP.y), this.camera);
    return this.raycaster.ray.intersectPlane(this.groundPlane, out);
  }

  /** World → screen px (for HUD markers). */
  project(x: number, y: number, z: number): { x: number; y: number; behind: boolean } {
    TMP.set(x, y, z).project(this.camera);
    return { x: (TMP.x * 0.5 + 0.5) * innerWidth, y: (-TMP.y * 0.5 + 0.5) * innerHeight, behind: TMP.z > 1 };
  }
}

void UP;
