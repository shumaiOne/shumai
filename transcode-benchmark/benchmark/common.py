import csv
import hashlib
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VIDEOS = ROOT / "videos"
CACHE = ROOT / "cache"
RESULTS = ROOT / "results"


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2, allow_nan=False))
    tmp.replace(path)


def table(path, rows):
    with path.open("w", newline="") as f:
        writer = csv.DictWriter(
            f, fieldnames=list(dict.fromkeys(k for row in rows for k in row))
        )
        writer.writeheader()
        writer.writerows(rows)


def run(*args, **kw):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, **kw).stdout


def ff(*args, **kw):
    return run("ffmpeg", "-nostdin", "-v", "error", "-xerror", "-y", *args, **kw)


def probe(path):
    return json.loads(
        run(
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "V:0",
            "-show_streams",
            "-show_entries",
            "packet=pts_time",
            "-of",
            "json",
            path,
        )
    )


def dimensions(info):
    s = info["streams"][0]
    rotation = next(
        (d["rotation"] for d in s.get("side_data_list", []) if "rotation" in d), 0
    )
    return (s["height"], s["width"]) if rotation % 180 else (s["width"], s["height"])


def planes(file, w, h):
    """Memory map luma from our own FFmpeg yuv420p10le Y4M files."""
    import numpy as np

    with file.open("rb") as f:
        header = f.readline()
        if b"C420p10" not in header or f.readline() != b"FRAME\n":
            raise ValueError("Unexpected Y4M format")
    stride = w * h * 3 + 6
    n, rem = divmod(file.stat().st_size - len(header), stride)
    if rem:
        raise ValueError("Truncated reference or unsupported frame tags")
    return np.ndarray(
        (n, h, w),
        dtype="<u2",
        buffer=np.memmap(file, mode="r", dtype="u1"),
        offset=len(header) + 6,
        strides=(stride, w * 2, 2),
    )
