"""Inspect + render every exported .glb.

    blender -b -P tools/blender/preview.py              # all models
    blender -b -P tools/blender/preview.py -- golem pod  # a subset

For each model:
  * parses the .glb directly (no Blender involved) and prints node names,
    node translations (= pivots), material names, triangle count and the
    bounding box IN glTF SPACE (Y-up, front = +Z);
  * re-imports it into Blender and renders tools/blender/previews/<name>.png
    from a 3/4 view from above, like the game camera. A red arrow on the
    ground points to the model's FRONT (glTF +Z).
"""
import json
import math
import os
import struct
import sys

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.normpath(os.path.join(HERE, "..", "..", "public", "assets"))
OUT = os.path.join(HERE, "previews")
NAMES = ["ascender", "cherub", "seraphim", "golem", "weaver", "pillar", "block", "beacon", "miracle", "pod"]
RES = 640


# ----------------------------------------------------------------------------
# raw .glb inspection
# ----------------------------------------------------------------------------
def inspect_glb(path):
    with open(path, "rb") as f:
        data = f.read()
    magic, _version, _length = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF", "not a glb"
    clen, ctype = struct.unpack_from("<II", data, 12)
    assert ctype == 0x4E4F534A
    g = json.loads(data[20:20 + clen])
    nodes = g.get("nodes", [])
    info = {"nodes": [], "materials": [m.get("name") for m in g.get("materials", [])],
            "tris": 0, "warnings": [], "size_kb": len(data) / 1024}
    lo, hi = [1e9] * 3, [-1e9] * 3
    for key in ("cameras", "skins", "animations", "textures", "images"):
        if g.get(key):
            info["warnings"].append(f"has {key}")
    if "KHR_lights_punctual" in json.dumps(g.get("extensionsUsed", [])):
        info["warnings"].append("has lights")

    def visit(i, offset, depth, parent):
        n = nodes[i]
        t = n.get("translation", [0, 0, 0])
        if "rotation" in n or "scale" in n or "matrix" in n:
            info["warnings"].append(f"node {n.get('name')} has rotation/scale/matrix")
        world = [offset[k] + t[k] for k in range(3)]
        entry = {"name": n.get("name"), "parent": parent, "pivot": world, "depth": depth,
                 "mesh": "mesh" in n, "tris": 0, "mats": [], "lo": None, "hi": None}
        if "mesh" in n:
            nlo, nhi = [1e9] * 3, [-1e9] * 3
            for prim in g["meshes"][n["mesh"]]["primitives"]:
                acc = g["accessors"][prim["attributes"]["POSITION"]]
                cnt = g["accessors"][prim["indices"]]["count"] if "indices" in prim else acc["count"]
                entry["tris"] += cnt // 3
                if "material" in prim:
                    entry["mats"].append(g["materials"][prim["material"]].get("name"))
                for k in range(3):
                    nlo[k] = min(nlo[k], acc["min"][k] + world[k])
                    nhi[k] = max(nhi[k], acc["max"][k] + world[k])
            entry["lo"], entry["hi"] = nlo, nhi
            for k in range(3):
                lo[k] = min(lo[k], nlo[k])
                hi[k] = max(hi[k], nhi[k])
            info["tris"] += entry["tris"]
        info["nodes"].append(entry)
        for c in n.get("children", []):
            visit(c, world, depth + 1, n.get("name"))

    for scene in g.get("scenes", []):
        for r in scene.get("nodes", []):
            visit(r, [0, 0, 0], 0, None)
    info["lo"], info["hi"] = lo, hi
    return info


def fmt(v):
    return "(" + ", ".join(f"{x:+.2f}" for x in v) + ")"


def print_info(name, info):
    lo, hi = info["lo"], info["hi"]
    size = [hi[k] - lo[k] for k in range(3)]
    print(f"\n=== {name}.glb  {info['size_kb']:.1f} kB  tris={info['tris']}")
    print(f"    glTF bbox  min={fmt(lo)} max={fmt(hi)}  size W(x)={size[0]:.2f} H(y)={size[1]:.2f} D(z)={size[2]:.2f}")
    print(f"    materials: {', '.join(info['materials'])}")
    for n in info["nodes"]:
        ind = "    " + "  " * n["depth"]
        if n["mesh"]:
            s = [n["hi"][k] - n["lo"][k] for k in range(3)]
            print(f"{ind}- {n['name']:9s} pivot={fmt(n['pivot'])} size={fmt(s)} tris={n['tris']:4d} mats=[{', '.join(n['mats'])}]")
        else:
            print(f"{ind}- {n['name']} (empty root) pivot={fmt(n['pivot'])}")
    for w in info["warnings"]:
        print(f"    WARNING: {w}")


# ----------------------------------------------------------------------------
# rendering
# ----------------------------------------------------------------------------
def flat_mat(name, rgb):
    m = bpy.data.materials.new(name)
    if m.node_tree is None:
        m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.bl_idname == "ShaderNodeBsdfPrincipled")
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = 0.9
    return m


def add_mesh(name, verts, faces, mat):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def render(name, path, az=32.0, el=42.0, suffix=""):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=path)
    bpy.context.view_layer.update()

    lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
    for ob in scene.objects:
        if ob.type == "MESH":
            for c in ob.bound_box:
                w = ob.matrix_world @ Vector(c)
                lo = Vector(map(min, lo, w))
                hi = Vector(map(max, hi, w))
    centre = (lo + hi) / 2
    radius = max((hi - lo).length / 2, 0.3)

    # ground disc + red arrow pointing to the model's front (Blender -Y == glTF +Z)
    gz = lo.z - 0.002
    gr = radius * 1.7
    n = 48
    add_mesh("_ground", [(centre.x + gr * math.cos(2 * math.pi * i / n), centre.y + gr * math.sin(2 * math.pi * i / n), gz)
                         for i in range(n)], [list(range(n))], flat_mat("_g", (0.30, 0.42, 0.55)))
    a0 = lo.y - radius * 0.12
    w = radius * 0.11
    L = radius * 0.4
    z = gz + 0.004
    add_mesh("_arrow", [(-w / 2, a0, z), (w / 2, a0, z), (w / 2, a0 - L * 0.55, z), (w * 1.3, a0 - L * 0.55, z),
                        (0, a0 - L, z), (-w * 1.3, a0 - L * 0.55, z), (-w / 2, a0 - L * 0.55, z)],
             [[0, 6, 5, 4, 3, 2, 1]], flat_mat("_a", (0.9, 0.05, 0.05)))

    # camera: in front of the model, a bit to its side, looking down
    cam_d = bpy.data.cameras.new("cam")
    cam_d.lens = 60
    cam = bpy.data.objects.new("cam", cam_d)
    scene.collection.objects.link(cam)
    fov = 2 * math.atan(18.0 / cam_d.lens)
    dist = radius * 1.25 / math.sin(fov / 2)
    a, e = math.radians(az), math.radians(el)
    cam.location = centre + dist * Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))
    cam.rotation_euler = (centre - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    sun_d = bpy.data.lights.new("sun", "SUN")
    sun_d.energy = 2.2
    sun_d.angle = math.radians(8)
    sun = bpy.data.objects.new("sun", sun_d)
    sun.rotation_euler = (math.radians(48), math.radians(8), math.radians(35))
    scene.collection.objects.link(sun)

    world = bpy.data.worlds.new("sky")
    if world.node_tree is None:
        world.use_nodes = True
    bg = next(nd for nd in world.node_tree.nodes if nd.bl_idname == "ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.47, 0.72, 1.0, 1)
    bg.inputs["Strength"].default_value = 0.8
    scene.world = world

    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = scene.render.resolution_y = RES
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    try:
        scene.view_settings.view_transform = "Standard"
        scene.eevee.taa_render_samples = 16
    except Exception as ex:  # cosmetic only
        print("render settings:", ex)
    out = os.path.join(OUT, f"{name}{suffix}.png")
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)
    return out


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    extra_views = "--views" in args
    names = [a for a in args if not a.startswith("--")] or NAMES
    os.makedirs(OUT, exist_ok=True)
    infos = {}
    for n in names:
        path = os.path.join(ASSETS, n + ".glb")
        if not os.path.exists(path):
            print(f"MISSING {path}")
            continue
        infos[n] = inspect_glb(path)
        render(n, path)
        if extra_views:
            render(n, path, az=0, el=5, suffix="_front")
            render(n, path, az=90, el=5, suffix="_side")
            render(n, path, az=205, el=42, suffix="_back")
    for n, info in infos.items():
        print_info(n, info)
    print("\n%-10s %6s %7s %7s %7s  %s" % ("model", "tris", "W(x)", "H(y)", "D(z)", "y-range"))
    for n, info in infos.items():
        lo, hi = info["lo"], info["hi"]
        print("%-10s %6d %7.2f %7.2f %7.2f  [%.2f, %.2f]" % (n, info["tris"], hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], lo[1], hi[1]))
    print(f"\npreviews written to {OUT}")


if __name__ == "__main__":
    main()
