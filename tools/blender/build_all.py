"""Build and export every model to public/assets/*.glb.

    blender -b -P tools/blender/build_all.py              # everything
    blender -b -P tools/blender/build_all.py -- golem pod  # a subset
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import ascender  # noqa: E402
import enemies   # noqa: E402
import props     # noqa: E402

BUILDERS = {
    "ascender": ascender.build,
    "cherub": enemies.build_cherub,
    "seraphim": enemies.build_seraphim,
    "golem": enemies.build_golem,
    "weaver": enemies.build_weaver,
    "pillar": props.build_pillar,
    "block": props.build_block,
    "beacon": props.build_beacon,
    "miracle": props.build_miracle,
    "pod": props.build_pod,
}


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    names = args or list(BUILDERS)
    for n in names:
        BUILDERS[n]()
    print(f"[build] done: {len(names)} model(s)")


if __name__ == "__main__":
    main()
