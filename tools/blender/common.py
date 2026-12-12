"""Shared helpers for the Heavenascenders procedural model scripts.

Conventions (see BRIEF.md):
  * Blender space: up = +Z, model FRONT = -Y, model LEFT = +X.
    After glTF export (Y-up) that becomes up = +Y, front = +Z, left = +X.
  * All geometry is authored in model space. Every `Part` becomes one mesh
    object whose origin sits at `pivot`; its rotation/scale stay identity so
    the game can rotate the node procedurally.
  * All parts are parented to one root empty named after the model.
"""
import math
import os

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.normpath(os.path.join(HERE, "..", "..", "public", "assets"))


# ----------------------------------------------------------------------------
# scene / materials
# ----------------------------------------------------------------------------
def clear_scene():
    """Reset Blender to an empty file (no objects, meshes or materials)."""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgb(h):
    """'#RRGGBB' (sRGB) -> linear RGBA tuple."""
    h = h.lstrip("#")
    return tuple(_lin(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4)) + (1.0,)


def material(name, color, metallic=0.0, roughness=0.6, emission=None, strength=1.0):
    """Get/create a Principled BSDF material (flat colour + optional emission)."""
    m = bpy.data.materials.get(name)
    if m is not None:
        return m
    m = bpy.data.materials.new(name)
    if m.node_tree is None:
        m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.bl_idname == "ShaderNodeBsdfPrincipled")
    rgba = hex_rgb(color)
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission:
        bsdf.inputs["Emission Color"].default_value = hex_rgb(emission)
        bsdf.inputs["Emission Strength"].default_value = strength
    m.diffuse_color = rgba
    return m


# Shared palette helpers so every model uses the same gold / marble.
def gold(name="Gold"):
    # Low metallic on purpose: fully metallic gold goes black in three.js
    # without an environment map.
    return material(name, "#F5B62E", metallic=0.35, roughness=0.4)


def marble(name="Marble"):
    return material(name, "#F3F0E8", roughness=0.55)


# ----------------------------------------------------------------------------
# geometry
# ----------------------------------------------------------------------------
def _mx(loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    r = Euler([math.radians(a) for a in rot], "XYZ").to_matrix().to_4x4()
    return Matrix.Translation(Vector(loc)) @ r @ Matrix.Diagonal((*scale, 1.0))


def _between(p0, p1):
    """Matrix placing local +Z along p0->p1, origin at the midpoint."""
    p0, p1 = Vector(p0), Vector(p1)
    d = p1 - p0
    q = d.to_track_quat("Z", "Y")
    return Matrix.Translation((p0 + p1) / 2) @ q.to_matrix().to_4x4(), d.length


class Part:
    """Accumulates primitives (in model space) into one named mesh object."""

    def __init__(self, name, pivot=(0, 0, 0)):
        self.name = name
        self.pivot = Vector(pivot)
        self.bm = bmesh.new()
        self.mats = []

    # -- internals ----------------------------------------------------------
    def _slot(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def _merge(self, tb, mat, matrix):
        tb.transform(matrix)
        bmesh.ops.recalc_face_normals(tb, faces=tb.faces[:])
        idx = self._slot(mat)
        for f in tb.faces:
            f.material_index = idx
            f.smooth = False
        tmp = bpy.data.meshes.new("_tmp")
        tb.to_mesh(tmp)
        tb.free()
        self.bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)

    # -- primitives ---------------------------------------------------------
    def box(self, mat, size, loc=(0, 0, 0), rot=(0, 0, 0), taper=(1, 1), bevel=0.0, matrix=None):
        """Box centred on loc. taper scales the +Z face in x / y."""
        hx, hy, hz = (s / 2 for s in size)
        tx, ty = taper
        tb = bmesh.new()
        co = [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz),
              (-hx * tx, -hy * ty, hz), (hx * tx, -hy * ty, hz), (hx * tx, hy * ty, hz), (-hx * tx, hy * ty, hz)]
        v = [tb.verts.new(c) for c in co]
        for f in ((3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
            tb.faces.new([v[i] for i in f])
        if bevel > 0:
            bmesh.ops.bevel(tb, geom=tb.edges[:], offset=bevel, segments=1, affect="EDGES")
        self._merge(tb, mat, matrix if matrix is not None else _mx(loc, rot))
        return self

    def box_between(self, mat, p0, p1, w, d=None, taper=(1, 1), bevel=0.0):
        """Box whose long axis runs p0 -> p1, cross-section w x d."""
        m, length = _between(p0, p1)
        return self.box(mat, (w, d if d is not None else w, length), taper=taper, bevel=bevel, matrix=m)

    def cyl(self, mat, r1, r2, depth, loc=(0, 0, 0), rot=(0, 0, 0), segs=8, matrix=None):
        """Cylinder / cone along local Z (r1 at -Z end, r2 at +Z end)."""
        tb = bmesh.new()
        bmesh.ops.create_cone(tb, cap_ends=True, cap_tris=False, segments=segs,
                              radius1=r1, radius2=r2, depth=depth)
        self._merge(tb, mat, matrix if matrix is not None else _mx(loc, rot))
        return self

    def cyl_between(self, mat, p0, p1, r1, r2=None, segs=8):
        m, length = _between(p0, p1)
        return self.cyl(mat, r1, r1 if r2 is None else r2, length, segs=segs, matrix=m)

    def ico(self, mat, r, loc=(0, 0, 0), scale=(1, 1, 1), rot=(0, 0, 0), subdiv=2):
        tb = bmesh.new()
        bmesh.ops.create_icosphere(tb, subdivisions=subdiv, radius=r)
        self._merge(tb, mat, _mx(loc, rot, scale))
        return self

    def torus(self, mat, R, r, loc=(0, 0, 0), rot=(0, 0, 0), major=16, minor=6):
        """Torus around local Z."""
        tb = bmesh.new()
        rings = []
        for i in range(major):
            a = 2 * math.pi * i / major
            ring = []
            for j in range(minor):
                b = 2 * math.pi * (j + 0.5) / minor
                rr = R + r * math.cos(b)
                ring.append(tb.verts.new((rr * math.cos(a), rr * math.sin(a), r * math.sin(b))))
            rings.append(ring)
        for i in range(major):
            a, b = rings[i], rings[(i + 1) % major]
            for j in range(minor):
                k = (j + 1) % minor
                tb.faces.new((a[j], b[j], b[k], a[k]))
        self._merge(tb, mat, _mx(loc, rot))
        return self

    def lathe(self, mat, profile, loc=(0, 0, 0), rot=(0, 0, 0), segs=12, scale=(1, 1, 1)):
        """Revolve [(radius, z), ...] around local Z. Ends are capped."""
        tb = bmesh.new()
        rings = []
        for r, z in profile:
            if r <= 1e-6:
                rings.append([tb.verts.new((0, 0, z))])
            else:
                rings.append([tb.verts.new((r * math.cos(2 * math.pi * i / segs),
                                            r * math.sin(2 * math.pi * i / segs), z)) for i in range(segs)])
        for a, b in zip(rings, rings[1:]):
            for i in range(segs):
                k = (i + 1) % segs
                if len(a) == 1 and len(b) == 1:
                    continue
                if len(a) == 1:
                    tb.faces.new((a[0], b[i], b[k]))
                elif len(b) == 1:
                    tb.faces.new((a[i], a[k], b[0]))
                else:
                    tb.faces.new((a[i], a[k], b[k], b[i]))
        for ring in (rings[0], rings[-1]):
            if len(ring) > 1:
                tb.faces.new(ring)
        self._merge(tb, mat, _mx(loc, rot, scale))
        return self

    def prism(self, mat, pts, thick, matrix):
        """Extrude a convex 2D polygon (local XY) by `thick` along local Z."""
        tb = bmesh.new()
        lo = [tb.verts.new((x, y, -thick / 2)) for x, y in pts]
        hi = [tb.verts.new((x, y, thick / 2)) for x, y in pts]
        n = len(pts)
        tb.faces.new(lo[::-1])
        tb.faces.new(hi)
        for i in range(n):
            k = (i + 1) % n
            tb.faces.new((lo[i], lo[k], hi[k], hi[i]))
        self._merge(tb, mat, matrix)
        return self

    def feather(self, mat, root, direction, length, width, normal=(0, 1, 0), thick=0.04):
        """Leaf-shaped flat feather starting at root, pointing along direction."""
        u = Vector(direction).normalized()
        n = Vector(normal)
        n = (n - u * n.dot(u)).normalized()
        v = n.cross(u)
        m = Matrix((u, v, n)).transposed().to_4x4()
        m.translation = Vector(root)
        L, W = length, width / 2
        pts = [(0, -W * 0.45), (L * 0.5, -W), (L * 0.85, -W * 0.7), (L, 0), (L * 0.6, W * 0.8), (0, W * 0.45)]
        return self.prism(mat, pts, thick, m)

    def fan(self, mats, root, side, angles, lengths, width, sweep=0.0, thick=0.04):
        """Wing: feathers fanned in the XZ plane. side=+1 -> +X (left), -1 -> -X.
        angles are degrees above horizontal; sweep pushes tips toward -Y (front)."""
        if not isinstance(mats, (list, tuple)):
            mats = [mats]
        for i, (a, L) in enumerate(zip(angles, lengths)):
            ar = math.radians(a)
            d = Vector((side * math.cos(ar), -sweep, math.sin(ar)))
            # stagger feathers slightly in depth so they do not z-fight
            r = Vector(root) + Vector((0, 0.012 * i, 0))
            self.feather(mats[i % len(mats)], r, d, L, width, thick=thick)
        return self

    # -- finalise -----------------------------------------------------------
    def build(self, root, scale=1.0):
        bmesh.ops.translate(self.bm, verts=self.bm.verts[:], vec=-self.pivot)
        if scale != 1.0:  # uniform model scale is baked into vertices + pivot
            bmesh.ops.scale(self.bm, verts=self.bm.verts[:], vec=(scale,) * 3)
            self.pivot = self.pivot * scale
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mats:
            me.materials.append(m)
        ob = bpy.data.objects.new(self.name, me)
        bpy.context.scene.collection.objects.link(ob)
        ob.parent = root
        ob.location = self.pivot
        return ob


class Model:
    """One exported .glb: a root empty named `name` + child parts."""

    def __init__(self, name, scale=1.0):
        clear_scene()
        self.name = name
        self.scale = scale
        self.root = bpy.data.objects.new(name, None)
        self.root.empty_display_size = 0.25
        bpy.context.scene.collection.objects.link(self.root)
        self.parts = []

    def part(self, name, pivot=(0, 0, 0)):
        p = Part(name, pivot)
        self.parts.append(p)
        return p

    def finish(self):
        objs = [p.build(self.root, self.scale) for p in self.parts]
        bpy.context.view_layer.update()
        lo = Vector((1e9,) * 3)
        hi = Vector((-1e9,) * 3)
        tris = 0
        for ob in objs:
            tris += sum(len(p.vertices) - 2 for p in ob.data.polygons)
            for v in ob.data.vertices:
                w = ob.matrix_world @ v.co
                lo = Vector(map(min, lo, w))
                hi = Vector(map(max, hi, w))
        path = export_glb(self.name)
        dims = hi - lo
        print(f"[build] {self.name:9s} tris={tris:5d} size(x,y,z blender)="
              f"{dims.x:.2f} {dims.y:.2f} {dims.z:.2f}  z=[{lo.z:.2f},{hi.z:.2f}]  -> {path}")
        return path


def export_glb(name):
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, name + ".glb")
    wanted = dict(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_skins=False,
        export_morph=False,
        export_texcoords=False,
        export_normals=True,
        export_materials="EXPORT",
        use_selection=False,
    )
    props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    bpy.ops.export_scene.gltf(**{k: v for k, v in wanted.items() if k in props})
    return path
