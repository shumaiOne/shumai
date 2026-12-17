import csv
import json
import math
import re
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter

from .common import ROOT, VIDEOS, digest, ff, probe, write


def read(name, config):
    with (config / (name + ".csv")).open(newline="") as f:
        rows = {}
        for row in csv.DictReader(f):
            key = row["id"]
            if (
                None in row
                or None in row.values()
                or not re.fullmatch(r"[\w-]+", key)
                or key in rows
            ):
                raise ValueError(f"Invalid or duplicate row in {name}: {row}")
            rows[key] = row
        return rows


def file_for(video):
    p = (VIDEOS / video["path"]).resolve()
    if not p.is_relative_to(VIDEOS.resolve()):
        raise ValueError("Unsafe video path")
    return p


def load(config=ROOT / "config"):
    videos, profiles, cases = [read(n, config) for n in ("videos", "profiles", "cases")]
    paths = set()
    for v in videos.values():
        path = file_for(v)
        if path in paths or not v["path"]:
            raise ValueError("Duplicate or empty video path")
        paths.add(path)
        if v["source_url"].startswith("synthetic:") and v["source_url"][10:] not in (
            "linear",
            "radial",
            "moving",
            "fine",
            "light",
            "coarse",
            "mixed",
        ):
            raise ValueError("Unknown generator")
        if v["source_url"]:
            start = float(v["start"] or 0)
            seconds = float(v["duration"])
            if not math.isfinite(start + seconds) or start < 0 or seconds <= 0:
                raise ValueError("Invalid clip interval")
        if (
            v["first_frame"]
            and int(v["first_frame"]) < 0
            or v["frames"]
            and int(v["frames"]) < 10
        ):
            raise ValueError("Invalid grain window")
        if v["regions"] and any(
            not re.fullmatch(r"[0-9]+:[0-9]+:[0-9]+:[0-9]+", a)
            for a in v["regions"].split("|")
        ):
            raise ValueError("Invalid grain region")

        if v["sha256"] and not re.fullmatch("[a-f0-9]{64}", v["sha256"]):
            raise ValueError("Invalid SHA-256")
    for p in profiles.values():
        if set(p) != {
            "id",
            "codec",
            "resolution",
            "hardware_acceleration",
            "threads",
            "crf",
            "preset",
            "maxrate",
            "bufsize",
        }:
            raise ValueError("Unexpected profile columns")
        if (
            p["codec"] not in ("h264", "hevc")
            or p["hardware_acceleration"] not in ("auto", "off")
            or p["resolution"] not in ("", "480p", "720p", "1080p", "1440p", "2160p")
        ):
            raise ValueError(p)
        if p["hardware_acceleration"] == "auto" and any(
            p[k] for k in ("preset", "crf", "bufsize")
        ):
            raise ValueError(p)
        for k in ("maxrate", "bufsize"):
            if p[k] and not re.fullmatch("[1-9][0-9]{0,6}k", p[k]):
                raise ValueError(p)
        if p["maxrate"] and int(p["maxrate"][:-1]) < 50:
            raise ValueError("Minimum maxrate is 50k")
        for k, maximum in [("threads", 1024), ("crf", 51)]:
            if p[k] and (not p[k].isdecimal() or int(p[k]) > maximum):
                raise ValueError(p)
        if p["preset"] and p["preset"] not in [
            "ultrafast",
            "superfast",
            "veryfast",
            "faster",
            "fast",
            "medium",
            "slow",
            "slower",
            "veryslow",
            "placebo",
        ]:
            raise ValueError(p)
    for c in cases.values():
        if (
            c["group"] not in ("quick", "standard", "full")
            or c["video"] not in videos
            or c["profile"] not in profiles
            or any(
                c[k] not in ("true", "false")
                for k in ("enabled", "grain", "cambi", "vmaf")
            )
        ):
            raise ValueError(c)
    return videos, profiles, cases


def synthetic(kind, path, seconds):
    # Fixed 10-bit limited-range luma and neutral chroma. Vary only the intended distortion.
    w, h = 1280, 720
    y, x = np.mgrid[:h, :w].astype("f")
    rng = np.random.default_rng(575)
    chroma = np.full(w * h // 2, 512, "<u2").tobytes()
    with subprocess.Popen(
        [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "yuv420p10le",
            "-s",
            "1280x720",
            "-r",
            "30",
            "-i",
            "-",
            "-fflags",
            "+bitexact",
            "-flags:v",
            "+bitexact",
            "-c:v",
            "ffv1",
            "-color_range",
            "tv",
            "-colorspace",
            "bt709",
            "-color_primaries",
            "bt709",
            "-color_trc",
            "bt709",
            path,
        ],
        stdin=subprocess.PIPE,
    ) as proc:
        with proc.stdin:
            for i in range(round(30 * seconds)):
                base = 110 + 170 * x / w
                if kind in ("radial", "moving"):
                    center = w / 2 + (180 * np.sin(i / 15) if kind == "moving" else 0)
                    base = 300 - 210 * np.hypot((x - center) / w, (y - h / 2) / h)
                if kind in ("fine", "coarse", "light", "mixed"):
                    if kind != "mixed":
                        base = 200
                    noise = gaussian_filter(
                        rng.standard_normal((h, w), dtype="f"),
                        1.2 if kind == "coarse" else 0.55,
                    )
                    base = base + noise * (4 if kind == "light" else 12) / noise.std()
                proc.stdin.write(
                    np.clip(np.rint(base), 64, 940).astype("<u2").tobytes() + chroma
                )
        if proc.wait():
            raise ValueError("Synthetic encode failed")


def prepare(v):
    path = file_for(v)
    path.parent.mkdir(parents=True, exist_ok=True)
    expected = v["sha256"]
    sidecar = path.with_suffix(path.suffix + ".sha256")
    if path.exists() and not expected and sidecar.exists():
        expected = sidecar.read_text().strip()
    spec = path.with_suffix(path.suffix + ".source.json")
    recipe = {k: v[k] for k in ("source_url", "start", "duration")}
    if path.exists() and spec.exists() and json.loads(spec.read_text()) != recipe:
        raise ValueError(f"Clip definition changed. Choose a new path for {path.name}")
    if not path.exists():
        with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
            out = Path(tmp) / path.name
            url = v["source_url"]
            if url.startswith("synthetic:"):
                synthetic(url.split(":")[1], out, float(v["duration"]))
            elif url.startswith("https://"):
                # Seek before opening the input so ProRes MOVs are fetched using HTTP ranges.
                ff(
                    "-protocol_whitelist",
                    "https,tls,tcp",
                    "-ss",
                    v["start"] or "0",
                    "-i",
                    url,
                    "-t",
                    v["duration"],
                    "-map",
                    "0:v:0",
                    "-c:v",
                    "copy",
                    "-strict",
                    "-1",
                    out,
                )
            else:
                raise FileNotFoundError(path)
            if expected and digest(out) != expected:
                raise ValueError(f"Checksum mismatch: {path}")
            out.replace(path)
    sha = digest(path)
    if expected and sha != expected:
        raise ValueError(f"Checksum mismatch: {path}")
    info = probe(path)
    if not info.get("streams") or not info.get("packets"):
        raise ValueError("Missing video frames")
    sidecar.write_text(sha)
    write(spec, recipe)
    write(path.with_suffix(path.suffix + ".json"), info)
    return sha


def sheet(path, out):
    step = max(1, len(probe(path)["packets"]) // 16)
    ff(
        "-i",
        path,
        "-vf",
        f"select=not(mod(n\\,{step})),scale=320:-2,tile=4x4",
        "-frames:v",
        "1",
        out,
    )
