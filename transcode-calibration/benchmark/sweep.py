"""Generate pinned, interleaved local MP4 trials using the normal case runner."""

import argparse
import itertools
import json
import shutil
import subprocess
from pathlib import Path

from .cli import environment, process
from .common import ROOT, table, write
from .fixtures import prepare, read
from .frontier import render
from .report import report
from .storage import report_storage

ENCODERS = {
    "libx264": ("h264", "off"),
    "libx265": ("hevc", "off"),
    "h264_rkmpp": ("h264", "auto"),
    "h264_amf": ("h264", "auto"),
    "hevc_amf": ("hevc", "auto"),
    "h264_nvenc": ("h264", "auto"),
    "hevc_nvenc": ("hevc", "auto"),
    "h264_qsv": ("h264", "auto"),
    "hevc_qsv": ("hevc", "auto"),
    "h264_vaapi": ("h264", "auto"),
    "hevc_vaapi": ("hevc", "auto"),
    "h264_videotoolbox": ("h264", "auto"),
    "hevc_videotoolbox": ("hevc", "auto"),
}


def expand(plan, videos):
    seen = set()
    trials = []
    for grid in plan["grids"]:
        keys = list(grid)
        if not {"video", "encoder"} <= set(keys) or set(keys) - {
            "video",
            "encoder",
            "quality",
            "resolution",
            "rate_scale",
            "crf",
            "cq",
            "detail",
            "threads",
            "bufsize",
        }:
            raise ValueError("Invalid grid fields")
        if not all(isinstance(v, list) and v for v in grid.values()):
            raise ValueError("Each grid axis needs a nonempty array")
        for values in itertools.product(*grid.values()):
            p = dict(zip(keys, map(str, values)))
            video = p.pop("video")
            codec, hw = ENCODERS[p["encoder"]]
            p.update(codec=codec, hardware_acceleration=hw)
            signature = (video, tuple(sorted(p.items())))
            if signature in seen:
                continue
            seen.add(signature)
            p["id"] = f"trial_{len(seen):04}"
            trials.append((videos[video], p))
    if not trials or not 1 <= plan.get("repeat", 1) <= 20:
        raise ValueError("Expected trials and 1–20 repetitions")
    for repeat in range(plan.get("repeat", 1)):
        for v, p in reversed(trials) if repeat % 2 else trials:
            yield (
                {
                    "id": f"{p['id']}_{repeat}",
                    "video": v["id"],
                    "profile": p["id"],
                    "vmaf": "true",
                    "cambi": "true",
                    "grain": "true" if "grain" in v["tags"].split("|") else "false",
                },
                v,
                p,
            )


def sweep(plan_path, folder, resume, encode_only=False):
    plan = json.loads(plan_path.read_text())
    config = folder / "config"
    env = environment()
    if resume:
        saved_plan = json.loads((folder / "plan.json").read_text())
        if plan != saved_plan or env != json.loads(
            (folder / "environment.json").read_text()
        ):
            raise ValueError("Plan or environment changed. Start a new sweep.")
        # JSON equality ignores axis order, but the Cartesian product assigns IDs in that order.
        plan = saved_plan
    else:
        folder.mkdir(parents=True, exist_ok=False)
        shutil.copytree(ROOT / "config", config)
        write(folder / "plan.json", plan)
        write(folder / "environment.json", env)
    videos = read("videos", config)
    trials = list(expand(plan, videos))
    hashes = {}
    failures = {}
    stage = "transcode" if encode_only else "run"
    for i, (case, video, profile) in enumerate(trials, 1):
        print(i, "/", len(trials), video["id"], profile, flush=True)
        try:
            if video["id"] not in hashes:
                hashes[video["id"]] = prepare(video)
            process(stage, folder, case, video, profile, hashes[video["id"]], resume)
        except (ValueError, OSError, subprocess.CalledProcessError) as exc:
            failures[case["id"]] = str(exc)
    write(folder / "failures.json", failures)
    table(config / "cases.csv", [c for c, _, _ in trials])
    report_storage(folder, trials, failures)
    if not encode_only:
        report(folder)
        render(folder)
    if failures:
        raise SystemExit(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("plan", type=Path)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--resume", action="store_true")
    parser.add_argument(
        "--encode-only",
        action="store_true",
        help="Measure storage without decoding outputs for quality analysis",
    )
    args = parser.parse_args()
    sweep(args.plan, args.folder, args.resume, args.encode_only)
