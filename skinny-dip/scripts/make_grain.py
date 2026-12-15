"""Make src/assets/grain.png, the grain mask on theme glows (`.glow::before` in src/index.css).

A white tile whose alpha is per-pixel noise: mostly opaque, with see-through speckles where the glow
shows the canvas behind it. A PNG rather than an SVG feTurbulence data URI because Chromium
re-renders SVG noise at every zoom step (25 fps vs 40 fps zooming one theme); a PNG is decoded once.
Pixels are independent, so the tile wraps without seams.

    python scripts/make_grain.py [--strength 0.13] [--opacity 0.9] [--size 256] [--seed 7]

--strength: spread of the noise; higher = more and deeper speckles.
--opacity: average alpha before clipping; lower = more see-through overall (dimmer glow).
For coarser grain, raise `mask-size` in index.css instead of changing the tile.
"""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image

p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
p.add_argument("--strength", type=float, default=0.13)
p.add_argument("--opacity", type=float, default=0.9)
p.add_argument("--size", type=int, default=256)
p.add_argument("--seed", type=int, default=7)
a = p.parse_args()

rng = np.random.default_rng(a.seed)
# Same distribution as the SVG it replaces: fractalNoise ~ N(0.5, 0.13), then alpha = 2v - 0.1.
alpha = np.clip(a.opacity + 2 * a.strength * rng.standard_normal((a.size, a.size)), 0, 1)
tile = np.full((a.size, a.size, 4), 255, np.uint8)
tile[..., 3] = (alpha * 255).round()
out = Path(__file__).resolve().parent.parent / "src/assets/grain.png"
Image.fromarray(tile, "RGBA").save(out, optimize=True)
print(f"{out}: {a.size}px, mean alpha {alpha.mean():.3f}")
