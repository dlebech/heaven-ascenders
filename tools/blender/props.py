"""pillar.glb, block.glb, beacon.glb, miracle.glb, pod.glb."""
import math

import bmesh
import bpy

from common import Model, material, gold, marble


# ----------------------------------------------------------------------------
def build_pillar():
    """1.2 x 1.2 footprint, 4.0 tall, origin at geometric centre."""
    m = Model("pillar")
    Mb = marble()
    Gd = gold()
    p = m.part("Pillar", (0, 0, 0))
    # base (z -2.0 .. -1.5)
    p.box(Mb, (1.2, 1.2, 0.28), (0, 0, -1.86))
    p.box(Gd, (1.08, 1.08, 0.08), (0, 0, -1.68))
    p.box(Mb, (1.02, 1.02, 0.14), (0, 0, -1.57), taper=(0.94, 0.94))
    # fluted shaft: 12-point star profile, slight taper
    segs = 24
    prof_lo, prof_hi = -1.50, 1.46
    tb_pts = []
    for z, k in ((prof_lo, 1.0), (prof_hi, 0.9)):
        ring = []
        for i in range(segs):
            r = (0.49 if i % 2 == 0 else 0.40) * k
            a = 2 * math.pi * i / segs
            ring.append((r * math.cos(a), r * math.sin(a), z))
        tb_pts.append(ring)
    tb = bmesh.new()
    lo = [tb.verts.new(c) for c in tb_pts[0]]
    hi = [tb.verts.new(c) for c in tb_pts[1]]
    for i in range(segs):
        k = (i + 1) % segs
        tb.faces.new((lo[i], lo[k], hi[k], hi[i]))
    tb.faces.new(lo[::-1])
    tb.faces.new(hi)
    from mathutils import Matrix
    p._merge(tb, Mb, Matrix.Identity(4))
    # capital (z 1.46 .. 2.0)
    p.cyl(Gd, 0.47, 0.47, 0.08, (0, 0, 1.50), segs=12)
    p.cyl(Mb, 0.44, 0.58, 0.18, (0, 0, 1.63), segs=12)
    p.box(Gd, (1.2, 1.2, 0.10), (0, 0, 1.77))
    p.box(Mb, (1.2, 1.2, 0.18), (0, 0, 1.91))
    return m.finish()


# ----------------------------------------------------------------------------
def build_block():
    """1.6 cube, origin at centre, bevelled, recessed panels with gold inlay."""
    m = Model("block")
    Mb = marble()
    Gd = gold()
    Ms = material("MarbleShade", "#DDD8CC", roughness=0.6)
    p = m.part("Block", (0, 0, 0))
    p._slot(Mb), p._slot(Gd), p._slot(Ms)
    bm = p.bm
    bmesh.ops.create_cube(bm, size=1.6)
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=0.09, segments=1, affect="EDGES")
    big = [f for f in bm.faces if len(f.verts) == 4 and f.calc_area() > 1.0]
    assert len(big) == 6
    # outer marble frame -> gold inlay line -> recessed shaded panel
    bmesh.ops.inset_individual(bm, faces=big, thickness=0.17, depth=0.0)
    ring = bmesh.ops.inset_individual(bm, faces=big, thickness=0.07, depth=0.0)["faces"]
    for f in ring:
        f.material_index = 1
    wall = bmesh.ops.inset_individual(bm, faces=big, thickness=0.03, depth=-0.06)["faces"]
    for f in wall + big:
        f.material_index = 2
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    # gold diamond stud in the middle of every panel (kept inside the 1.6 bounds)
    for axis in range(3):
        for sgn in (1, -1):
            loc = [0, 0, 0]
            loc[axis] = sgn * 0.75
            rot = [0, 0, 0]
            rot[axis] = 45          # spin about the face normal -> diamond
            size = [0.30, 0.30, 0.30]
            size[axis] = 0.08
            p.box(Gd, size, loc, rot=rot)
    return m.finish()


# ----------------------------------------------------------------------------
def build_beacon():
    """~3.2 tall obelisk on a 2.4 wide round base, origin at base centre."""
    m = Model("beacon")
    Mb = marble()
    Gd = gold()
    C = material("Crystal", "#9FF3FF", roughness=0.2, emission="#45E0FF", strength=3.0)

    b = m.part("Base", (0, 0, 0))
    b.cyl(Mb, 1.2, 1.2, 0.18, (0, 0, 0.09), segs=16)
    b.cyl(Gd, 1.02, 1.02, 0.10, (0, 0, 0.23), segs=16)
    b.cyl(Mb, 0.88, 0.70, 0.16, (0, 0, 0.36), segs=16)
    b.box(Mb, (0.64, 0.64, 1.80), (0, 0, 1.34), taper=(0.6, 0.6))
    b.box(Gd, (0.68, 0.68, 0.12), (0, 0, 0.56))
    b.box(Gd, (0.46, 0.46, 0.10), (0, 0, 2.27), taper=(1.25, 1.25))
    for sx, sy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        # glowing rune strip on each face (shares the Crystal material)
        b.box_between(C, (sx * 0.295, sy * 0.295, 0.80), (sx * 0.212, sy * 0.212, 2.05), 0.10, 0.04)
    for sx, sy in ((1, 1), (-1, 1), (1, -1), (-1, -1)):
        # gold claws cradling the crystal
        b.box_between(Gd, (sx * 0.20, sy * 0.20, 2.28), (sx * 0.40, sy * 0.40, 2.58), 0.09)
        b.box_between(Gd, (sx * 0.40, sy * 0.40, 2.54), (sx * 0.33, sy * 0.33, 2.86), 0.07, taper=(0.4, 0.4))

    c = m.part("Crystal", (0, 0, 2.78))
    c.lathe(C, [(0, -0.42), (0.27, 0.0), (0, 0.42)], (0, 0, 2.78), segs=6)
    return m.finish()


# ----------------------------------------------------------------------------
def build_miracle():
    """Throwable orb, radius 0.28, origin at centre."""
    m = Model("miracle")
    Gl = material("Glow", "#BFF8FF", emission="#5CE6FF", strength=3.0)
    Gd = gold()
    D = material("Dark", "#1E2333", roughness=0.7)
    p = m.part("Miracle", (0, 0, 0))
    p.ico(Gl, 0.28, (0, 0, 0))
    p.cyl(Gd, 0.292, 0.292, 0.09, (0, 0, 0), segs=12)          # band
    p.cyl(Gd, 0.10, 0.07, 0.06, (0, 0, 0.28), segs=8)          # antenna socket
    p.cyl(D, 0.028, 0.028, 0.16, (0, 0, 0.37), segs=6)         # antenna stub
    p.ico(Gl, 0.05, (0, 0, 0.47), subdiv=1)
    return m.finish()


# ----------------------------------------------------------------------------
def build_pod():
    """Resurrection Bell: ~2.4 tall, 1.8 wide, origin at base centre."""
    m = Model("pod")
    Gd = gold()
    Gt = material("GoldTrim", "#FFD766", metallic=0.3, roughness=0.35)
    D = material("Dark", "#3B2A12", roughness=0.8)
    Gl = material("Glow", "#FFF3B0", emission="#FFE066", strength=2.5)
    p = m.part("Bell", (0, 0, 0))
    S = 16
    p.lathe(Gt, [(0.90, 0.0), (0.90, 0.12), (0.76, 0.30)], segs=S)                        # flared lip
    p.lathe(Gd, [(0.76, 0.30), (0.66, 0.80), (0.60, 1.25)], segs=S)
    p.lathe(Gt, [(0.63, 1.25), (0.61, 1.40)], segs=S)                                     # band
    p.lathe(Gd, [(0.58, 1.40), (0.48, 1.78), (0.28, 2.00), (0.0, 2.08)], segs=S)
    p.cyl(Gt, 0.16, 0.12, 0.10, (0, 0, 2.10), segs=8)
    p.torus(Gt, 0.14, 0.05, (0, 0, 2.26), rot=(90, 0, 0), major=10, minor=4)              # crown loop
    # glowing porthole on the front (-Y)
    p.cyl(Gt, 0.27, 0.27, 0.10, (0, -0.66, 0.78), rot=(90 - 11, 0, 0), segs=10)
    p.cyl(Gl, 0.20, 0.20, 0.10, (0, -0.69, 0.78), rot=(90 - 11, 0, 0), segs=10)
    return m.finish()
