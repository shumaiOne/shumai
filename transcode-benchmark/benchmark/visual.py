import numpy as np
from PIL import Image

from .common import planes


def crops(ref, dist, frame, w, h, directory):
    y, x = max(0, (h - 240) // 2), max(0, (w - 384) // 2)
    a, b = [
        planes(file, w, h)[frame, y : y + 240, x : x + 384].astype("f")
        for file in (ref, dist)
    ]
    pair = np.hstack([a, b])
    Image.fromarray(
        np.vstack(
            [
                np.clip((pair - 64) * 255 / 876, 0, 255),
                np.clip(128 + (pair - a.mean()) * 1.16, 0, 255),
            ]
        ).astype("u1")
    ).save(directory / "crop.png")
