"""Frame-aligned SDR/HDR comparisons. Never feed an HDR pair to an SDR model."""

import json
import os
import subprocess
import tempfile
from pathlib import Path

import numpy as np

from .common import (
    CACHE,
    digest,
    dimensions,
    ff,
    grain_window,
    probe,
    run,
    table,
    write,
)


def align(a, b):
    def pts(info):
        t = np.sort([float(p.get("pts_time", "nan")) for p in info.get("packets", [])])
        if len(t) < 2 or not np.isfinite(t).all() or np.any(np.diff(t) <= 0):
            raise ValueError("Missing or duplicate frame timestamps")
        return t - t[0]

    x, y = pts(a), pts(b)
    if len(x) != len(y) or np.max(abs(x - y)) > min(0.002, np.median(np.diff(x)) * 0.2):
        raise ValueError("Frame counts or timestamps differ")
    if abs(np.log(np.divide(*dimensions(a)) / np.divide(*dimensions(b)))) > 0.01:
        raise ValueError("Aspect ratios differ")

    def transfer(info):
        value = info["streams"][0].get("color_transfer")
        return value if value in ("smpte2084", "arib-std-b67") else "sdr"

    if transfer(a) != transfer(b):
        raise ValueError("HDR/SDR mismatch. Supply a matching reference")
    return transfer(a), len(x)


def reference(path, sha, w, h):
    version = run("ffmpeg", "-version").splitlines()[0].decode()
    key = f"{sha}-{w}x{h}-v1"
    dest = CACHE / key
    dest.mkdir(parents=True, exist_ok=True)
    file = dest / "ref.y4m"
    meta = dest / "info.json"
    if (
        not file.exists()
        or not meta.exists()
        or file.stat().st_size
        != json.loads(meta.read_text()).get("bytes", file.stat().st_size)
        or json.loads(meta.read_text())["version"] != version
    ):
        with tempfile.TemporaryDirectory(dir=dest) as tmp:
            out = Path(tmp) / "ref.y4m"
            normalize(path, out, w, h)
            out.replace(file)
        write(
            meta,
            {
                "version": version,
                "sha256": sha,
                "source": probe(path),
                "bytes": file.stat().st_size,
            },
        )
    return file


def normalize(src, dst, w, h):
    ff(
        "-i",
        src,
        "-map",
        "0:V:0",
        "-vf",
        f"scale={w}:{h}:flags=lanczos:out_range=tv,format=yuv420p10le",
        "-fps_mode",
        "passthrough",
        "-strict",
        "-1",
        dst,
    )


def models(hdr, a, b, height):
    if hdr == "sdr":
        version = "vmaf_4k_v0.6.1" if height >= 2160 else "vmaf_v0.6.1"
        return ["--model", "version=" + version], version
    model = os.getenv("VMAF_HDR_MODEL")
    if not model:
        return [], "Unavailable (set VMAF_HDR_MODEL with a compatible libvmaf)"
    data = json.loads(Path(model).read_text())
    if "conversion_target" not in json.dumps(data):
        raise ValueError("Expected an HDR conversion model")
    help_text = subprocess.run(["vmaf", "--help"], check=False, capture_output=True)
    if b"color_trc_ref" not in help_text.stdout + help_text.stderr:
        return [], "Unavailable (libvmaf lacks HDR color flags)"
    args = ["--model", "path=" + model]
    for suffix, info in [("ref", a), ("dist", b)]:
        s = info["streams"][0]
        for k, v in [
            ("range", "limited"),
            ("primaries", s.get("color_primaries")),
            ("trc", {"smpte2084": "pq", "arib-std-b67": "hlg"}[hdr]),
            ("matrix", s.get("color_space")),
        ]:
            if not v:
                return [], "Unavailable (missing HDR color metadata)"
            args.extend(["--color_" + k + "_" + suffix, v])
    return args, model + " " + digest(Path(model))


def measure(ref, dist, directory, hdr, a, b, n, vmaf, cambi):
    args, model = models(hdr, a, b, min(dimensions(b))) if vmaf else ([], "Disabled")
    result = {"model": model}
    if not args and not cambi:
        return result
    if not args:
        args = ["--no_prediction"]
    if cambi:
        args += ["--feature", "cambi=full_ref=true"]
    log = directory / "metrics.json"
    run(
        "vmaf",
        "-r",
        ref,
        "-d",
        dist,
        "--threads",
        "4",
        "--json",
        "-o",
        log,
        "--quiet",
        *args,
    )
    frames = json.loads(log.read_text())["frames"]
    if len(frames) != n:
        raise ValueError("Incomplete libvmaf comparison")
    rows = [{"frame": f["frameNum"]} for f in frames]
    keys = ["cambi_source", "cambi", "cambi_full_reference"] if cambi else []
    if "--model" in args:
        keys.append("vmaf")
    for key in keys:
        if any(key not in f["metrics"] for f in frames):
            raise ValueError(f"Installed model did not emit {key}")
        values = np.array([f["metrics"][key] for f in frames])
        if not np.isfinite(values).all():
            raise ValueError("Non-finite " + key)
        for row, v in zip(rows, values):
            row[key] = float(v)
        up = key == "vmaf"
        pct = 5 if up else 95
        result.update(
            {
                key: float(values.mean()),
                key + "_p" + str(pct): float(np.percentile(values, pct)),
                key + "_worst": float(values.min() if up else values.max()),
                key + "_frame": int(values.argmin() if up else values.argmax()),
            }
        )
    table(directory / "frames.csv", rows)
    return result


def analyze(source, output, directory, case, video):
    from .grain import areas, grain
    from .visual import crops

    a, b = probe(source), probe(output)
    hdr, n = align(a, b)
    w, h = dimensions(b)
    directory.mkdir(exist_ok=True, parents=True)
    ref = reference(source, digest(source), w, h)
    with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
        dist = Path(tmp) / "dist.y4m"
        normalize(output, dist, w, h)
        result = measure(
            ref,
            dist,
            directory,
            hdr,
            a,
            b,
            n,
            case["vmaf"] == "true",
            case["cambi"] == "true",
        )
        result.update(
            width=w,
            height=h,
            transfer=hdr,
            sourceBytes=source.stat().st_size,
            compression=source.stat().st_size / output.stat().st_size,
        )
        if case["grain"] == "true":
            result.update(grain(ref, dist, directory, video, w, h, n, dimensions(a)))
            result["grainWindow"] = grain_window(video)
            if video.get("regions"):
                first = int(video.get("first_frame") or 0)
                middle = first + int(video.get("frames") or n - first) // 2
                result["grainFrame"] = middle
                crops(
                    ref,
                    dist,
                    middle,
                    w,
                    h,
                    directory,
                    next(areas(video, w, h, dimensions(a))),
                )
        frame = result.get("cambi_frame", result.get("vmaf_frame", n // 2))
        result["cropFrame"] = frame
        crops(ref, dist, frame, w, h, directory)
    write(directory / "analysis.json", result)
    return result
