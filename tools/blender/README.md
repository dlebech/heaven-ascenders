# Blender asset pipeline

Procedural, headless Blender (5.x) scripts that build the game's low-poly models
and export them as `.glb` into `public/assets/`. See `BRIEF.md` for the spec.

## Rebuild

```sh
blender -b -P tools/blender/build_all.py               # all 10 models
blender -b -P tools/blender/build_all.py -- golem pod  # just some
blender -b -P tools/blender/preview.py                 # inspect + render previews
blender -b -P tools/blender/preview.py -- golem --views  # + front/side/back views
```

`preview.py` parses each `.glb` directly and prints node names, pivots, material
names, triangle counts and the bounding box in glTF space, then renders
`tools/blender/previews/<name>.png` (3/4 view from above; the red arrow on the
ground marks the model's front = glTF +Z).

## Files

| file | builds |
|---|---|
| `common.py` | helpers: scene reset, materials, `Part` primitive builder (box, cylinder, icosphere, torus, lathe, prism, feather fan), `Model` (root empty + parts + export) |
| `ascender.py` | `ascender.glb` |
| `enemies.py` | `cherub.glb`, `seraphim.glb`, `golem.glb`, `weaver.glb` |
| `props.py` | `pillar.glb`, `block.glb`, `beacon.glb`, `miracle.glb`, `pod.glb` |
| `build_all.py` | runs every builder |
| `preview.py` | inspection table + preview renders |

## Conventions

- Authored in Blender space: up = +Z, front = -Y, model's left = +X. Exported
  Y-up, so in glTF: up = +Y, front = +Z, left = +X. Units are metres.
- Every `Part` is one mesh node whose origin is its pivot (translation only;
  rotation and scale are identity). All parts are children of a root empty
  named after the model (`ascender`, `cherub`, ...).
- Flat shaded, no textures, no UVs: Principled base colour + emission only.
  Emissive materials use strength > 1, exported as
  `KHR_materials_emissive_strength`.
- Gold uses low metallic (0.35) so it stays yellow without an environment map.
