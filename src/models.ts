import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const MODEL_NAMES = ['ascender', 'cherub', 'seraphim', 'golem', 'weaver', 'pillar', 'block', 'beacon', 'miracle', 'pod'] as const;
export type ModelName = (typeof MODEL_NAMES)[number];

const cache = new Map<string, THREE.Object3D>();

export async function loadModels(onProgress?: (f: number) => void): Promise<void> {
  const loader = new GLTFLoader();
  let done = 0;
  await Promise.all(MODEL_NAMES.map(async (name) => {
    try {
      const gltf = await loader.loadAsync(`/assets/${name}.glb`);
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) { m.castShadow = true; m.receiveShadow = name === 'pillar' || name === 'block'; }
      });
      cache.set(name, gltf.scene);
    } catch (e) {
      console.warn(`[models] ${name}.glb missing, using procedural fallback`, e);
    }
    onProgress?.(++done / MODEL_NAMES.length);
  }));
}

const mat = (c: number, em = 0, emI = 1) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, metalness: 0.1, emissive: em, emissiveIntensity: emI, flatShading: true });
function part(name: string, geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geo, m); mesh.name = name; mesh.position.set(x, y, z); mesh.castShadow = true; return mesh;
}

/** Procedural stand-ins, used only if a .glb failed to load. Same node names as the Blender exports. */
function fallback(name: ModelName): THREE.Object3D {
  const g = new THREE.Group();
  const gold = mat(0xf2c14e), white = mat(0xf4f1ea);
  switch (name) {
    case 'ascender': {
      const armor = mat(0xffffff); armor.name = 'Armor';
      const halo = mat(0xffe066, 0xffe066, 1.5); halo.name = 'Halo';
      g.add(part('Body', new THREE.BoxGeometry(0.9, 0.8, 0.55), armor, 0, 1.05, 0));
      g.add(part('Head', new THREE.BoxGeometry(0.45, 0.42, 0.45), armor, 0, 1.68, 0));
      g.add(part('ArmL', new THREE.BoxGeometry(0.24, 0.6, 0.24).translate(0, -0.25, 0), armor, 0.58, 1.35, 0));
      g.add(part('ArmR', new THREE.BoxGeometry(0.24, 0.6, 0.24).translate(0, -0.25, 0), armor, -0.58, 1.35, 0));
      g.add(part('LegL', new THREE.BoxGeometry(0.3, 0.65, 0.3).translate(0, -0.32, 0), mat(0x2a3350), 0.22, 0.65, 0));
      g.add(part('LegR', new THREE.BoxGeometry(0.3, 0.65, 0.3).translate(0, -0.32, 0), mat(0x2a3350), -0.22, 0.65, 0));
      g.add(part('Gun', new THREE.BoxGeometry(0.16, 0.2, 1.1), mat(0x39425e), -0.3, 1.1, 0.6));
      g.add(part('Halo', new THREE.TorusGeometry(0.3, 0.05, 6, 16).rotateX(Math.PI / 2), halo, 0, 2.1, 0));
      break;
    }
    case 'cherub':
      g.add(part('Body', new THREE.SphereGeometry(0.42, 8, 6), mat(0xffc2b0), 0, 0.45, 0));
      g.add(part('WingL', new THREE.BoxGeometry(0.4, 0.25, 0.06).translate(0.2, 0, 0), white, 0.3, 0.6, -0.2));
      g.add(part('WingR', new THREE.BoxGeometry(0.4, 0.25, 0.06).translate(-0.2, 0, 0), white, -0.3, 0.6, -0.2));
      g.add(part('Halo', new THREE.TorusGeometry(0.2, 0.04, 5, 12).rotateX(Math.PI / 2), gold, 0, 1.0, 0));
      break;
    case 'seraphim':
      g.add(part('Body', new THREE.OctahedronGeometry(0.55), mat(0x9a4fe0), 0, 1.2, 0));
      g.add(part('Eye', new THREE.SphereGeometry(0.22, 8, 6), mat(0xffffff, 0xff66dd, 2), 0, 1.2, 0.42));
      for (let i = 1; i <= 3; i++) {
        g.add(part(`Wing${i}L`, new THREE.BoxGeometry(0.9, 0.2, 0.05).translate(0.45, 0, 0), mat(0xd9a8ff), 0.3, 0.7 + i * 0.3, 0));
        g.add(part(`Wing${i}R`, new THREE.BoxGeometry(0.9, 0.2, 0.05).translate(-0.45, 0, 0), mat(0xd9a8ff), -0.3, 0.7 + i * 0.3, 0));
      }
      break;
    case 'golem':
      g.add(part('Body', new THREE.BoxGeometry(2.0, 1.6, 1.4), gold, 0, 1.9, 0));
      g.add(part('Head', new THREE.BoxGeometry(0.5, 0.45, 0.5), white, 0, 2.9, 0.2));
      g.add(part('ArmL', new THREE.BoxGeometry(0.7, 1.8, 0.7).translate(0, -0.8, 0), white, 1.35, 2.5, 0));
      g.add(part('ArmR', new THREE.BoxGeometry(0.7, 1.8, 0.7).translate(0, -0.8, 0), white, -1.35, 2.5, 0));
      g.add(part('LegL', new THREE.BoxGeometry(0.7, 1.1, 0.7).translate(0, -0.55, 0), gold, 0.55, 1.1, 0));
      g.add(part('LegR', new THREE.BoxGeometry(0.7, 1.1, 0.7).translate(0, -0.55, 0), gold, -0.55, 1.1, 0));
      break;
    case 'weaver':
      g.add(part('Core', new THREE.SphereGeometry(0.45, 10, 8), mat(0x5ff0e0, 0x35d6c8, 1.5), 0, 1.5, 0));
      for (let i = 1; i <= 3; i++) g.add(part(`Ring${i}`, new THREE.TorusGeometry(0.5 + i * 0.2, 0.05, 5, 20), gold, 0, 1.5, 0));
      break;
    case 'pillar':
      g.add(part('Pillar', new THREE.CylinderGeometry(0.48, 0.52, 3.4, 10), white));
      g.add(part('Base', new THREE.BoxGeometry(1.2, 0.3, 1.2), white, 0, -1.85, 0));
      g.add(part('Cap', new THREE.BoxGeometry(1.2, 0.3, 1.2), gold, 0, 1.85, 0));
      break;
    case 'block':
      g.add(part('Block', new THREE.BoxGeometry(1.6, 1.6, 1.6), white));
      break;
    case 'beacon': {
      const cm = mat(0x9fb4c8, 0x9fb4c8, 0.8); cm.name = 'Crystal';
      g.add(part('Base', new THREE.CylinderGeometry(0.5, 1.2, 2.4, 6), white, 0, 1.2, 0));
      g.add(part('Crystal', new THREE.OctahedronGeometry(0.4), cm, 0, 2.9, 0));
      break;
    }
    case 'miracle': {
      const gm = mat(0xffffff, 0xffffff, 1.5); gm.name = 'Glow';
      g.add(part('Orb', new THREE.SphereGeometry(0.28, 8, 6), gm));
      break;
    }
    case 'pod':
      g.add(part('Bell', new THREE.CylinderGeometry(0.4, 0.9, 2.4, 10), gold, 0, 1.2, 0));
      break;
  }
  return g;
}

export interface Tint { armor?: string; halo?: string; glow?: string }

/** Deep clone with per-instance materials (so tinting and hit flashes don't leak between instances). */
export function makeModel(name: ModelName, tint?: Tint): THREE.Object3D {
  const src = cache.get(name) ?? fallback(name);
  const obj = src.clone(true);
  const seen = new Map<THREE.Material, THREE.Material>();
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const swap = (orig: THREE.Material) => {
      let c = seen.get(orig);
      if (!c) {
        c = orig.clone();
        const sm = c as THREE.MeshStandardMaterial;
        if (tint?.armor && orig.name.startsWith('Armor')) sm.color.set(tint.armor).lerp(new THREE.Color(0xffffff), 0.15);
        if (tint?.halo && orig.name.startsWith('Halo')) { sm.color.set(tint.halo); sm.emissive?.set(tint.halo); sm.emissiveIntensity = 2; }
        if (tint?.glow && (orig.name.startsWith('Glow') || orig.name.startsWith('Crystal'))) { sm.color.set(tint.glow); sm.emissive?.set(tint.glow); sm.emissiveIntensity = 2; }
        seen.set(orig, c);
      }
      return c;
    };
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
  });
  return obj;
}

export function materialsOf(obj: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const out = new Set<THREE.MeshStandardMaterial>();
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const x of Array.isArray(m.material) ? m.material : [m.material]) if ((x as any).emissive) out.add(x as THREE.MeshStandardMaterial);
  });
  return [...out];
}
