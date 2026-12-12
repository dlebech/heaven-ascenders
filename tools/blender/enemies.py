"""cherub.glb, seraphim.glb, golem.glb, weaver.glb. Front = -Y (Blender)."""
from common import Model, material, gold, marble


# ----------------------------------------------------------------------------
def build_cherub():
    m = Model("cherub", scale=0.93)
    S = material("Skin", "#FFB49A", roughness=0.7)
    W = material("White", "#FFFFFF", roughness=0.6)
    Gd = gold()
    D = material("Dark", "#3A1D2B", roughness=0.8)
    E = material("EyeGlow", "#FF3B2F", emission="#FF3B2F", strength=2.0)
    Hm = material("Halo", "#FFE9A0", emission="#FFD860", strength=2.0)

    b = m.part("Body", (0, 0, 0.36))
    b.ico(S, 0.30, (0, 0, 0.37), scale=(1.0, 0.92, 0.95))
    b.ico(W, 0.30, (0, 0, 0.27), scale=(1.05, 0.98, 0.62))            # diaper
    b.ico(S, 0.24, (0, -0.03, 0.66))                                   # head
    for s in (1, -1):
        b.box(E, (0.075, 0.05, 0.06), (s * 0.09, -0.245, 0.675))
        b.box(D, (0.15, 0.06, 0.045), (s * 0.095, -0.25, 0.735), rot=(0, -24 * s, 0))  # angry brow
        b.box(W, (0.03, 0.04, 0.04), (s * 0.04, -0.262, 0.575))        # fangs
        b.box_between(S, (s * 0.25, -0.02, 0.46), (s * 0.40, -0.16, 0.42), 0.11)       # arm stub
        b.box(S, (0.13, 0.13, 0.13), (s * 0.42, -0.18, 0.42), bevel=0.02)              # fist
        b.ico(S, 0.09, (s * 0.13, -0.07, 0.06), scale=(1, 1.35, 0.7), subdiv=1)        # foot
    b.box(D, (0.15, 0.05, 0.05), (0, -0.25, 0.59))                     # mouth
    b.cyl(Gd, 0.08, 0.0, 0.12, (0, -0.06, 0.92), rot=(-25, 0, 0), segs=5)  # hair curl
    b.ico(Gd, 0.07, (0, 0.03, 0.89), subdiv=1)

    for name, s in (("WingL", 1), ("WingR", -1)):
        w = m.part(name, (s * 0.16, 0.22, 0.50))
        w.fan(W, (s * 0.16, 0.23, 0.50), s, [58, 26, -8], [0.38, 0.46, 0.34], 0.19, sweep=-0.12)

    m.part("Halo", (0, -0.03, 1.02)).torus(Hm, 0.14, 0.03, (0, -0.03, 1.02), major=10, minor=5)
    return m.finish()


# ----------------------------------------------------------------------------
def build_seraphim():
    m = Model("seraphim")
    V = material("Violet", "#7B35D6", roughness=0.55)
    Mg = material("Magenta", "#E53DB2", roughness=0.55)
    Pk = material("Pink", "#FF8ADB", roughness=0.55)
    Gd = gold()
    W = material("Sclera", "#FFF8F0", roughness=0.4)
    E = material("EyeGlow", "#FFD21F", emission="#FFC400", strength=3.0)
    D = material("Pupil", "#1A0B26", roughness=0.4)

    cz = 1.2
    b = m.part("Body", (0, 0, cz))
    b.ico(V, 0.36, (0, 0, cz), scale=(1.0, 0.85, 1.25))
    b.cyl_between(Gd, (0, 0, 0.92), (0, 0, 0.30), 0.22, 0.0, segs=6)          # tail spike
    b.torus(Gd, 0.25, 0.05, (0, -0.265, cz), rot=(90, 0, 0), major=10, minor=4)  # eyelid ring
    b.cyl_between(Gd, (0, 0, 1.58), (0, 0, 1.92), 0.12, 0.0, segs=6)          # crown spike
    for s in (1, -1):
        b.cyl_between(Gd, (s * 0.14, 0, 1.55), (s * 0.26, 0, 1.80), 0.07, 0.0, segs=5)

    e = m.part("Eye", (0, -0.30, cz))
    e.ico(W, 0.22, (0, -0.25, cz), scale=(1, 0.6, 1))
    e.cyl(E, 0.13, 0.13, 0.06, (0, -0.385, cz), rot=(90, 0, 0), segs=10)
    e.box(D, (0.055, 0.04, 0.19), (0, -0.41, cz))

    specs = (
        ("Wing1", 1.44, [82, 62, 42], [0.76, 0.74, 0.58], [Mg, Pk]),
        ("Wing2", 1.20, [22, 3, -16], [0.88, 0.96, 0.80], [V, Mg]),
        ("Wing3", 0.98, [-38, -56, -74], [0.62, 0.68, 0.68], [Mg, Pk]),
    )
    for base, z, angles, lengths, mats in specs:
        for suffix, s in (("L", 1), ("R", -1)):
            root = (s * 0.24, 0.10, z)
            w = m.part(base + suffix, root)
            w.fan(mats, root, s, angles, lengths, 0.26, sweep=0.18)
            w.ico(Gd, 0.09, root, subdiv=1)
    return m.finish()


# ----------------------------------------------------------------------------
def build_golem():
    m = Model("golem")
    Mb = marble()
    Gd = gold()
    Ck = material("Crack", "#8E8A84", roughness=0.9)
    E = material("EyeGlow", "#FF2A1A", emission="#FF2A1A", strength=3.0)

    for name, s in (("LegL", 1), ("LegR", -1)):
        p = m.part(name, (s * 0.42, 0, 1.05))
        p.box(Mb, (0.50, 0.56, 0.62), (s * 0.42, 0, 0.80))
        p.box(Gd, (0.64, 0.74, 0.52), (s * 0.45, -0.04, 0.26), taper=(0.82, 0.82))

    b = m.part("Body", (0, 0, 1.1))
    b.box(Gd, (1.05, 0.72, 0.40), (0, 0, 1.18))
    b.box(Mb, (1.20, 0.90, 1.30), (0, -0.12, 1.95), rot=(14, 0, 0), taper=(1.5, 1.25), bevel=0.05)
    b.box(Gd, (0.62, 0.20, 0.50), (0, -0.70, 1.98), rot=(14, 0, 0), taper=(0.5, 1))   # chest emblem
    b.box(Ck, (0.05, 0.06, 0.50), (0.48, -0.66, 1.9), rot=(14, 25, 0))
    b.box(Ck, (0.05, 0.06, 0.34), (0.58, -0.66, 2.2), rot=(14, -30, 0))
    b.box(Ck, (0.05, 0.06, 0.42), (-0.5, -0.64, 1.75), rot=(14, -20, 0))
    b.box(Ck, (0.06, 0.40, 0.05), (-0.3, -0.2, 2.63), rot=(14, 0, 30))
    for s in (1, -1):
        # crowned / horned shoulder pads
        b.box(Gd, (0.78, 0.95, 0.46), (s * 0.92, -0.18, 2.58), taper=(0.7, 0.75), bevel=0.04)
        b.cyl_between(Gd, (s * 0.95, -0.18, 2.72), (s * 1.24, -0.18, 3.02), 0.17, 0.0, segs=6)
        b.cyl_between(Mb, (s * 0.80, -0.45, 2.74), (s * 0.90, -0.62, 2.96), 0.10, 0.0, segs=5)
        b.cyl_between(Mb, (s * 0.80, 0.10, 2.74), (s * 0.90, 0.28, 2.96), 0.10, 0.0, segs=5)

    h = m.part("Head", (0, -0.42, 2.58))
    h.box(Mb, (0.40, 0.42, 0.34), (0, -0.46, 2.72), taper=(0.85, 0.9))
    h.box(Gd, (0.46, 0.46, 0.10), (0, -0.46, 2.90), taper=(1.15, 1.1))
    h.box(Ck, (0.34, 0.06, 0.07), (0, -0.665, 2.76))
    for s in (1, -1):
        h.box(E, (0.10, 0.06, 0.08), (s * 0.10, -0.68, 2.75))

    for name, s in (("ArmL", 1), ("ArmR", -1)):
        a = m.part(name, (s * 0.98, -0.18, 2.36))
        a.box_between(Mb, (s * 1.00, -0.18, 2.40), (s * 1.02, -0.30, 1.50), 0.42)
        a.box_between(Mb, (s * 1.02, -0.30, 1.55), (s * 0.99, -0.55, 0.80), 0.50, taper=(1.1, 1.1))
        a.box(Gd, (0.56, 0.56, 0.16), (s * 1.02, -0.47, 1.02), rot=(18, 0, 0))
        a.box(Gd, (0.60, 0.68, 0.62), (s * 1.0, -0.62, 0.46), bevel=0.07)
        for k in (-1, 0, 1):
            a.box(Mb, (0.15, 0.12, 0.2), (s * 1.0 + k * 0.19, -0.97, 0.42))  # knuckles
    return m.finish()


# ----------------------------------------------------------------------------
def build_weaver():
    m = Model("weaver")
    Tl = material("Teal", "#17968F", roughness=0.6)
    Td = material("TealDark", "#0C5C63", roughness=0.7)
    C = material("CoreGlow", "#7FF6FF", emission="#35E8FF", strength=3.0)
    Gd = gold()

    c = (0, 0, 1.4)
    p = m.part("Core", c)
    p.ico(C, 0.26, (0, -0.15, 1.44))                                           # glowing core orb / face
    p.ico(Tl, 0.36, (0, 0.03, 1.50), scale=(1, 1, 1.12))                        # hood
    p.cyl_between(Tl, (0, 0.06, 1.74), (0, 0.26, 2.16), 0.24, 0.0, segs=7)      # hood point
    p.cyl_between(Td, (0, 0.02, 1.38), (0, 0.06, 0.62), 0.30, 0.0, segs=7)      # trailing robe
    p.box(Gd, (0.16, 0.08, 0.16), (0, -0.27, 1.14), rot=(0, 45, 0))             # clasp

    m.part("Ring1", c).torus(Gd, 0.56, 0.05, c, rot=(12, 0, 0), major=20, minor=4)
    m.part("Ring2", c).torus(Gd, 0.73, 0.05, c, rot=(62, 0, 25), major=20, minor=4)
    m.part("Ring3", c).torus(Gd, 0.90, 0.055, c, rot=(0, 60, 0), major=20, minor=4)
    return m.finish()
