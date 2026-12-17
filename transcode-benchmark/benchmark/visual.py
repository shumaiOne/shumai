import numpy as np
from PIL import Image

from .common import planes


def crops(ref, dist, frame, w, h, directory, region=None):
    y, x = max(0, (h - 240) // 2), max(0, (w - 384) // 2)
    width, height = 384, 240
    if region:
        left, top, rw, rh = region
        width, height = min(width, rw), min(height, rh)
        x, y = left + (rw - width) // 2, top + (rh - height) // 2
    a, b = [
        planes(file, w, h)[frame, y : y + height, x : x + width].astype("f")
        for file in (ref, dist)
    ]
    if region:
        for name, plane in [("reference", a), ("proxy", b)]:
            Image.fromarray(
                np.clip(128 + (plane - a.mean()) * 1.16, 0, 255).astype("u1")
            ).save(directory / f"grain-{name}.png")
        return
    pair = np.hstack([a, b])
    Image.fromarray(
        np.vstack(
            [
                np.clip((pair - 64) * 255 / 876, 0, 255),
                np.clip(128 + (pair - a.mean()) * 1.16, 0, 255),
            ]
        ).astype("u1")
    ).save(directory / "crop.png")
