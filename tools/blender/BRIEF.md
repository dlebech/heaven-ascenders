# Blender asset brief — Heavenascenders

Game: bright, satirical top-down/isometric low-poly co-op shooter set on floating sunlit white-and-gold marble arenas in the sky. Players ("Ascenders") fight rogue celestial creatures. Camera looks down from ~55° at a distance, so models need BOLD, readable silhouettes and saturated flat colours, not fine detail.

## Deliverables
Modular Python scripts in `tools/blender/` (headless: `blender -b -P tools/blender/build_all.py`), exporting `.glb` into `public/assets/`:

- `common.py` — shared helpers (clear scene, materials, primitive builders, export).
- one module per model (or small groups), plus `build_all.py` that builds everything.
- `preview.py` — imports each exported .glb and renders a PNG (3/4 view from above, like the game camera) into `tools/blender/previews/`, and prints a table of object names, bounding-box dimensions, triangle counts. LOOK at the PNGs (Read tool) and iterate until each model reads clearly.

## Hard conventions (the game code depends on these)
- glTF is Y-up. After export: **up = +Y, model faces +Z** (i.e. in Blender: up = +Z, facing −Y). Units = metres. Apply all transforms.
- Low-poly, flat shaded, < ~1500 tris each (pillar/block/small props < 400). No textures: Principled BSDF base colours + emission only. No lights/cameras in the exports. No armatures/skins.
- Animated parts are **separate named child objects whose origin is at the joint pivot** (the game rotates the nodes procedurally). Object names must be exact (they become glTF node names). All parts parented to one root empty named as the model.
- Material names must be exact where specified (game tints them).

## Models
| file | size / origin | required nodes | required materials |
|---|---|---|---|
| `ascender.glb` | chunky heroic humanoid ~1.8 tall, origin at feet centre. Big shoulders, cape-less armour, visor, oversized rifle held forward (+Z). Floating halo ring above head. | `Body`, `Head`, `ArmL`, `ArmR` (pivot at shoulder), `LegL`, `LegR` (pivot at hip), `Gun` (child of nothing special, held in front), `Halo` | `Armor` (white-ish; game tints to player colour), `Halo` (emissive; tinted), `Trim` (gold), `Dark` (visor/undersuit), `Gun` |
| `cherub.glb` | Cherub Swarmer: ~0.9 tall, origin at feet. Fat round baby-angel gremlin body, tiny stubby wings, angry face, small halo. Pink/peach + white + gold. | `Body`, `WingL`, `WingR` (pivot at wing root), `Halo` | free |
| `seraphim.glb` | Seraphim Spitter: ~1.9 tall, origin at ground below it (it floats ~0.3 above). Central body with one big eye facing +Z, six feather wings (3 pairs), violet/magenta + gold + glowing eye. | `Body`, `Wing1L`,`Wing1R`,`Wing2L`,`Wing2R`,`Wing3L`,`Wing3R` (pivot at root), `Eye` | free; eye emissive |
| `golem.glb` | Gilded Golem: ~3.0 tall, ~2.6 wide, origin at feet. Massive hunched marble-and-gold brute, tiny head, huge fists, horned/crowned shoulders. Gold + cracked white marble + red glowing eyes. | `Body`, `ArmL`, `ArmR` (pivot at shoulder), `LegL`, `LegR`, `Head` | free |
| `weaver.glb` | Halo Weaver: ~2.2 tall floating support unit, origin at ground below (floats ~0.6 up). Slender cyan/teal hooded core orb with 2–3 big concentric gold rings around it. | `Core`, `Ring1`, `Ring2`, `Ring3` (rings centred on core so they can spin) | core emissive cyan |
| `pillar.glb` | Marble pillar: **square footprint 1.2 × 1.2, height 4.0, ORIGIN AT GEOMETRIC CENTRE** (it is a physics box that topples). Fluted column shaft, square base + gold-trimmed square capital that fill the 1.2 footprint. | single mesh ok | marble white + gold |
| `block.glb` | Marble cover block: **1.6 cube, ORIGIN AT CENTRE**, bevelled, gold inlay lines, looks pushable/breakable. | single mesh ok | — |
| `beacon.glb` | Ascension Beacon (objective): ~3.2 tall obelisk/altar on a 2.4 wide round base, origin at base centre on ground. A floating crystal at the top. | `Base`, `Crystal` (origin at crystal centre) | crystal material named `Crystal` (emissive, game recolours it) |
| `miracle.glb` | Throwable miracle beacon: small orb radius 0.28 with a gold band and antenna stub, origin at centre. | single ok | material `Glow` emissive |
| `pod.glb` | Resurrection Bell pod: a big golden bell ~2.4 tall, 1.8 wide, origin at base centre. | `Bell` | gold |

## Done =
All 10 .glb files exist in `public/assets/`, `preview.py` runs clean, you have looked at each preview PNG, and a short `tools/blender/README.md` says how to rebuild. Only touch `tools/blender/` and `public/assets/`. Do not start other agents. Do not edit anything else in the repo.
