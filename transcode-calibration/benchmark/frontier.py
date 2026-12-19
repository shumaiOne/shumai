"""Compare repeated MP4 trials only within a matched content and encoder group."""

import json
from collections import defaultdict
from pathlib import Path
from statistics import median

from jinja2 import Environment

from .common import table, write

MATCH = (
    "sha256",
    "encoder",
    "width",
    "height",
    "transfer",
    "model",
    "grainWindow",
    "frames",
    "frameRate",
)
QUALITY = ("vmaf", "vmaf_p5", "cambi_full_reference", "cambi_full_reference_p95")
GRAIN = ("strength", "fine", "gain")


def objectives(row):
    # All objectives are minimized. Grain amplitude alone can reward noise.
    scores = [
        row["outputBytes"],
        -row["attemptFps"],
        -row["vmaf"],
        -row["vmaf_p5"],
        row["cambi_full_reference"],
        row["cambi_full_reference_p95"],
    ]
    if row["useGrain"]:
        scores.extend(abs(1 - row[k]) for k in GRAIN)
    return scores


def dominates(a, b):
    pairs = list(zip(objectives(a), objectives(b), strict=True))
    return all(x <= y for x, y in pairs) and any(x < y for x, y in pairs)


def summarize(rows):
    buckets = defaultdict(list)
    for row in rows:
        key = json.dumps([row.get(k) for k in MATCH], sort_keys=True)
        buckets[key, row["candidate"]].append(row)
    groups = defaultdict(list)
    for (key, _), samples in buckets.items():
        first = samples[0]
        r = {
            k: first[k]
            for k in (
                "source",
                "encoder",
                "width",
                "height",
                "transfer",
                "candidate",
                "options",
            )
        }
        speeds = [s["attemptFps"] for s in samples]
        r.update(repeats=len(samples), minFps=min(speeds), maxFps=max(speeds))
        for field in (
            *QUALITY,
            *GRAIN,
            "outputBytes",
            "attemptFps",
            "encodingFps",
            "actualBitrate",
            "coverage",
        ):
            if all(s.get(field) is not None for s in samples):
                r[field] = median(s[field] for s in samples)
        r["useGrain"] = all(
            s.get("coverage", 0) >= 0.1 and all(k in s for k in GRAIN) for s in samples
        )
        r["Mbps"] = r.get("actualBitrate", 0) / 1e6
        groups[key].append(r)
    for group in groups.values():
        grain = all(r["useGrain"] for r in group)
        for r in group:
            r["useGrain"] = grain
        eligible = [
            r for r in group if all(k in r for k in (*QUALITY, "actualBitrate"))
        ]
        for r in group:
            r["status"] = (
                "unscored"
                if r not in eligible
                else "dominated"
                if any(dominates(o, r) for o in eligible)
                else "frontier"
            )
    return list(groups.values())


def render(folder):
    rows = json.loads((folder / "summary.json").read_text())
    for r in rows:
        path = folder / "cases" / r["case"] / "encoding.json"
        p = json.loads(path.read_text())["input"]["profile"]
        r["candidate"] = p["id"]
        r["options"] = (
            " ".join(
                f"{k}={v}"
                for k, v in p.items()
                if k not in ("id", "encoder", "codec", "hardware_acceleration")
            )
            or "default"
        )
    groups = summarize(rows)
    points = [r for group in groups for r in group]
    table(folder / "frontier.csv", points)
    write(folder / "frontier.json", points)
    template = Environment(autoescape=True).from_string(
        Path(__file__).with_name("frontier.html").read_text()
    )
    (folder / "frontier.html").write_text(template.render(groups=groups))
    print(folder / "frontier.html")


if __name__ == "__main__":
    import sys

    render(Path(sys.argv[1]))
