"""ascender.glb - the player character. Front = -Y (Blender) = +Z (glTF)."""
from common import Model, material, gold


def build():
    m = Model("ascender", scale=0.94)  # body top ~1.8 m, halo floats above
    A = material("Armor", "#F2F4F8", roughness=0.5)
    T = gold("Trim")
    D = material("Dark", "#1E2333", roughness=0.7)
    G = material("Gun", "#56627E", metallic=0.2, roughness=0.45)
    H = material("Halo", "#FFE9A0", emission="#FFD860", strength=2.0)

    # ---- legs (pivot at hip) ----
    for name, s in (("LegL", 1), ("LegR", -1)):
        p = m.part(name, (s * 0.19, 0, 0.84))
        p.box(D, (0.24, 0.27, 0.42), (s * 0.19, 0, 0.63))
        p.box(T, (0.28, 0.31, 0.11), (s * 0.19, -0.02, 0.45))
        p.box(A, (0.32, 0.36, 0.40), (s * 0.20, 0, 0.20), taper=(0.85, 0.85))
        p.box(A, (0.32, 0.24, 0.17), (s * 0.20, -0.25, 0.085), taper=(0.9, 0.7))

    # ---- body ----
    b = m.part("Body", (0, 0, 0.86))
    b.box(D, (0.52, 0.34, 0.20), (0, 0, 0.87))
    b.box(T, (0.60, 0.42, 0.09), (0, 0, 0.98))
    b.box(A, (0.60, 0.40, 0.46), (0, 0, 1.25), taper=(1.42, 1.2))
    b.box(T, (0.30, 0.08, 0.22), (0, -0.215, 1.30), taper=(0.6, 1))
    b.box(D, (0.40, 0.34, 0.08), (0, 0, 1.51))
    b.box(D, (0.46, 0.20, 0.42), (0, 0.31, 1.26), taper=(0.85, 0.8))
    b.box(T, (0.30, 0.10, 0.08), (0, 0.38, 1.47))

    # ---- arms (pivot at shoulder), posed gripping the rifle ----
    aL = m.part("ArmL", (0.52, 0, 1.38))
    aL.box(A, (0.36, 0.46, 0.30), (0.56, 0, 1.44), taper=(0.7, 0.75), bevel=0.03)
    aL.box(T, (0.38, 0.48, 0.07), (0.56, 0, 1.30))
    aL.box_between(D, (0.55, 0, 1.30), (0.45, -0.32, 1.10), 0.17)
    aL.box_between(A, (0.45, -0.32, 1.10), (-0.02, -0.76, 1.00), 0.19)
    aL.box(D, (0.17, 0.17, 0.17), (-0.06, -0.78, 0.98))

    aR = m.part("ArmR", (-0.52, 0, 1.38))
    aR.box(A, (0.36, 0.46, 0.30), (-0.56, 0, 1.44), taper=(0.7, 0.75), bevel=0.03)
    aR.box(T, (0.38, 0.48, 0.07), (-0.56, 0, 1.30))
    aR.box_between(D, (-0.55, 0, 1.30), (-0.52, -0.12, 1.04), 0.17)
    aR.box_between(A, (-0.52, -0.12, 1.04), (-0.18, -0.40, 0.96), 0.19)
    aR.box(D, (0.17, 0.17, 0.17), (-0.15, -0.42, 0.94))

    # ---- head (pivot at neck) ----
    h = m.part("Head", (0, 0, 1.53))
    h.box(D, (0.18, 0.18, 0.08), (0, 0, 1.55))
    h.box(A, (0.38, 0.40, 0.30), (0, 0, 1.70), taper=(0.82, 0.85), bevel=0.04)
    h.box(D, (0.32, 0.12, 0.10), (0, -0.165, 1.70))
    h.box(T, (0.07, 0.36, 0.08), (0, 0.01, 1.86))

    # ---- halo (pivot at ring centre) ----
    m.part("Halo", (0, 0, 2.02)).torus(H, 0.21, 0.04, (0, 0, 2.02), major=12, minor=6)

    # ---- oversized rifle pointing forward (pivot at grip) ----
    gx, gz = -0.12, 1.04
    g = m.part("Gun", (gx, -0.42, 1.0))
    g.box(G, (0.19, 0.60, 0.25), (gx, -0.60, gz), bevel=0.03)
    g.box(T, (0.09, 0.34, 0.08), (gx, -0.60, gz + 0.16))
    g.box(H, (0.21, 0.20, 0.07), (gx, -0.72, gz))
    g.box(D, (0.10, 0.15, 0.22), (gx, -0.62, gz - 0.20), rot=(-12, 0, 0))
    g.box(D, (0.08, 0.10, 0.16), (gx, -0.40, gz - 0.15))
    g.cyl_between(G, (gx, -0.88, gz), (gx, -1.30, gz), 0.075, segs=8)
    g.cyl_between(T, (gx, -1.26, gz), (gx, -1.42, gz), 0.11, segs=8)
    return m.finish()
