"""The only interface to Shumai is its local transcode command."""

import argparse
import json
import platform
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

from .common import RESULTS, ROOT, digest, dimensions, probe, run, write
from .fixtures import file_for, load, prepare, sheet
from .metrics import analyze, reference
from .report import report

GROUPS = ["quick", "standard", "full"]


def environment(standalone=False):
    tools = {}
    for name, args in {
        "bun": ["--version"],
        "ffmpeg": ["-version"],
        "ffprobe": ["-version"],
        "vmaf": ["-v"],
    }.items():
        if standalone and name == "bun":
            continue
        tools[name] = (
            run(name, *args, stderr=subprocess.STDOUT).decode().splitlines()[0]
        )
    commit = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=ROOT,
        check=False,
        capture_output=True,
        text=True,
    )
    return dict(
        tools,
        commit=commit.stdout.strip(),
        platform=platform.platform(),
        cpu=platform.processor(),
        python=sys.version,
        lock=digest(ROOT / "uv.lock"),
    )


def select(args, config):
    videos, profiles, cases = load(config)
    for c in cases.values():
        v, p = videos[c["video"]], profiles[c["profile"]]
        if c["enabled"] != "true":
            continue
        if (
            args.case
            and args.case != c["id"]
            or args.video
            and args.video != v["id"]
            or args.profile
            and args.profile != p["id"]
        ):
            continue
        if args.tag and args.tag not in v["tags"].split("|"):
            continue
        if not (
            args.all or args.case or args.video or args.tag or args.profile
        ) and GROUPS.index(c["group"]) > GROUPS.index(args.group):
            continue
        yield c, v, p


def apply_settings(cases, settings, explicit):
    for case, video, profile in cases:
        overrides = [k for k in ("crf", "maxrate", "bufsize") if profile[k]]
        if overrides and explicit:
            raise ValueError(
                f"Case {case['id']} uses {', '.join(overrides)}. "
                "Select cases without raw overrides when using --quality."
            )
        yield case, video, profile if overrides else {**profile, **settings}


def encode(src, output, profile):
    flags = [
        arg
        for k, v in profile.items()
        if k != "id" and v
        for arg in ("--" + k.replace("_", "-"), v)
    ]
    app = ROOT.parent / "apps/transcode/src/index.ts"
    return json.loads(
        run(
            "bun",
            app,
            "benchmark",
            "--input",
            src,
            "--output",
            output,
            "--json",
            *flags,
        )
    )


def process(stage, folder, c, v, p, sha, resume):
    dest = folder / "cases" / c["id"]
    dest.mkdir(parents=True, exist_ok=True)
    output = dest / "output.mp4"
    log = dest / "encoding.json"
    src = file_for(v)
    key = {"sha256": sha, "profile": p}
    if log.exists():
        info = json.loads(log.read_text())
        if (
            info["input"] != key
            or not output.exists()
            or digest(output) != info["outputHash"]
        ):
            raise ValueError("Changed source, profile or output. Start a new run.")
    elif stage == "analyze":
        raise ValueError("Run transcode first")
    else:
        info = encode(src, output, p)
        info.update(
            input=key,
            outputHash=digest(output),
            realTime=info["durationSeconds"] / info["encodingSeconds"],
        )
        write(log, info)
    if stage == "transcode":
        return
    if resume and (dest / "analysis.json").exists():
        return
    # Publish analysis.json last. A failed retry must never look complete.
    (dest / "analysis.json").unlink(missing_ok=True)
    analyze(src, output, dest, c, v)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "stage",
        choices=[
            "setup",
            "prepare",
            "reference",
            "transcode",
            "analyze",
            "run",
            "report",
            "compare",
            "inspect",
        ],
    )
    for k in ("video", "tag", "case", "profile"):
        parser.add_argument("--" + k)
    for k in ("reference", "output", "baseline", "current", "run-dir"):
        parser.add_argument("--" + k, type=Path)
    parser.add_argument("--group", choices=GROUPS, default="standard")
    parser.add_argument(
        "--quality",
        choices=["compact", "balanced", "high"],
        help="Production proxy quality for run or transcode (default: balanced)",
    )
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    stage = args.stage
    requested = {"quality": args.quality} if args.quality else {}
    if requested and stage not in ("run", "transcode"):
        parser.error("--quality applies only to run and transcode")
    if stage == "setup":
        print(json.dumps(environment(), indent=2))
        for tool, flag, needed in [
            ("ffmpeg", "-encoders", ["libx264", "libx265", "ffv1"]),
            ("ffmpeg", "-filters", ["zscale", "tonemap"]),
            ("vmaf", "--help", ["--feature", "--no_prediction"]),
        ]:
            text = subprocess.run(
                [tool, flag], check=False, capture_output=True, text=True
            )
            for name in needed:
                if name not in text.stdout + text.stderr:
                    parser.error("Missing " + name)
        return
    if stage == "inspect":
        if not args.reference or not args.output:
            parser.error("Pass --reference movie --output sheet.png")
        if args.output.exists() or args.output.suffix != ".png":
            parser.error("Expected new .png output")
        return sheet(args.reference, args.output)
    if stage == "compare":
        if not args.baseline or not args.current:
            parser.error("Specify --baseline and --current run folders")
        return report(args.current, args.baseline)
    standalone = stage == "analyze" and args.reference
    new = standalone or (stage in ("run", "transcode") and not args.resume)
    folder = args.run_dir
    if folder and stage in ("prepare", "reference"):
        parser.error("Preparation uses videos/ and cache/ directly")
    if not folder:
        if new:
            folder = RESULTS / datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        elif stage not in ("prepare", "reference"):
            folder = max(
                (
                    p
                    for p in RESULTS.glob("*")
                    if (p / "environment.json").exists()
                    and (stage == "report" or (p / "selection.json").exists())
                ),
                key=lambda p: (p / "environment.json").stat().st_mtime,
                default=None,
            )
            if not folder:
                parser.error("No previous run. Specify --run-dir or start a run.")
    if stage == "report":
        return report(folder)
    if standalone:
        if not args.output:
            parser.error("Pass --output encoded.mp4")
        folder.mkdir(parents=True, exist_ok=False)
        dest = folder / "cases" / "standalone"
        write(folder / "environment.json", environment(standalone=True))
        write(
            dest / "encoding.json",
            {
                "input": {"sha256": digest(args.reference)},
                "outputBytes": args.output.stat().st_size,
            },
        )
        analyze(
            args.reference,
            args.output,
            dest,
            {"vmaf": "true", "cambi": "true", "grain": "true"},
            {},
        )
        return report(folder)
    config = ROOT / "config" if new or not folder else folder / "config"
    cases = list(select(args, config))
    # Local web fixtures are not distributed. Keep saved runs and explicit
    # selections strict so that missing inputs cannot change a comparison.
    if (new or not folder) and not any((args.case, args.video, args.tag, args.profile)):
        missing = {
            file_for(v)
            for _, v, _ in cases
            if "web" in v["tags"].split("|")
            and not v["source_url"]
            and not file_for(v).is_file()
        }
        if missing:
            for path in sorted(missing):
                print(f"Skipping missing local web fixture {path}", file=sys.stderr)
            cases = [row for row in cases if file_for(row[1]) not in missing]
    if not cases:
        parser.error("No enabled cases matched")
    if not new and folder:
        selection = folder / "selection.json"
        if not selection.exists():
            parser.error("Expected a run directory with a saved case selection")
        selected = json.loads(selection.read_text())
        if not any((args.case, args.profile, args.video, args.tag)):
            args.all = True
            cases = list(select(args, config))
        cases = [row for row in cases if row[0]["id"] in selected]
        if not cases:
            parser.error("Case is outside this run")

    if folder:
        snapshot = folder / "config" / "production.json"
        if new:
            settings = {"quality": args.quality or "balanced"}
        else:
            settings = json.loads(snapshot.read_text()) if snapshot.exists() else {}
            if any(settings.get(k) != v for k, v in requested.items()):
                parser.error("Quality differs from the saved run. Start a new run.")
        try:
            cases = list(apply_settings(cases, settings, bool(requested)))
        except ValueError as exc:
            parser.error(str(exc))
    if new:
        folder.mkdir(parents=True, exist_ok=False)
        print("Results:", folder, flush=True)
        write(folder / "environment.json", environment())
        shutil.copytree(config, folder / "config")
        write(snapshot, settings)
        write(folder / "selection.json", [c["id"] for c, v, p in cases])
    failures = (
        json.loads((folder / "failures.json").read_text())
        if folder and (folder / "failures.json").exists()
        else {}
    )
    hashes = {}
    for c, v, p in cases:
        print(stage, c["id"], flush=True)
        try:
            if v["id"] not in hashes:
                hashes[v["id"]] = prepare(v)
            sha = hashes[v["id"]]
            if stage == "prepare":
                continue
            if stage == "reference":
                src = file_for(v)
                reference(src, sha, *dimensions(probe(src)))
                continue
            process(
                stage, folder, c, v, p, sha, args.resume and c["id"] not in failures
            )
            failures.pop(c["id"], None)
        except (ValueError, OSError, subprocess.CalledProcessError) as err:
            failures[c["id"]] = str(err)
            print(err, file=sys.stderr)
    if folder:
        write(folder / "failures.json", failures)
        if stage in ("run", "analyze"):
            report(folder)
    if failures:
        raise SystemExit(1)
