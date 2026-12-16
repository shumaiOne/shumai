import base64
import csv
import json
from pathlib import Path

from jinja2 import Environment

from .common import table, write
from .interpret import BY_KEY, METRICS, highlights


def read(path):
    return json.loads(path.read_text()) if path.exists() else {}


def series(path, keys):
    if not path.exists():
        return {}
    with path.open() as f:
        rows = list(csv.DictReader(f))
    return {k: [float(r[k]) for r in rows] for k in keys if k in rows[0]}


def report(folder, baseline=None):
    if not (folder / "environment.json").exists():
        raise ValueError("Expected a benchmark run directory")
    old = (
        {r["case"]: r for r in json.loads((baseline / "summary.json").read_text())}
        if baseline
        else {}
    )
    manifest = folder / "config" / "cases.csv"
    sources = {}
    if manifest.exists():
        with manifest.open(newline="") as f:
            sources = {case["id"]: case["video"] for case in csv.DictReader(f)}
    groups = {}
    summary = []
    details = []
    failures = read(folder / "failures.json")
    for path in sorted(folder.glob("cases/*/analysis.json")):
        dest = path.parent
        if dest.name in failures:
            continue
        enc = read(dest / "encoding.json")
        row = {
            "case": dest.name,
            "sha256": enc["input"]["sha256"],
            **{k: v for k, v in enc.items() if k not in ("ffmpegArgs", "input")},
            **read(path),
        }
        if row.get("actualBitrate"):
            row["Mbps"] = row["actualBitrate"] / 1e6
        if dest.name in old:
            prev = old[dest.name]
            if any(
                prev.get(k) != row.get(k)
                for k in ["sha256", "model", "width", "height", "transfer"]
            ):
                raise ValueError("Mismatched reference or model for " + dest.name)
            for k in ("vmaf", "cambi", "strength", "fine", "Mbps", "encodingFps"):
                if row.get(k) is not None and prev.get(k) is not None:
                    row["delta_" + k] = row[k] - prev[k]
        source = sources.get(
            dest.name,
            "External file" if dest.name == "standalone" else row["sha256"][:12],
        )
        groups.setdefault(source, []).append(row)
        summary.append(row)
        details.append(
            {
                "row": row,
                "frames": series(
                    dest / "frames.csv", ["vmaf", "cambi", "cambi_source"]
                ),
                "spectrum": series(
                    dest / "spectrum.csv", ["frequency", "source", "proxy"]
                ),
                "image": base64.b64encode((dest / "crop.png").read_bytes()).decode(),
            }
        )
    stem = "comparison" if baseline else "summary"
    write(folder / (stem + ".json"), summary)
    table(folder / (stem + ".csv"), summary)
    template = Environment(autoescape=True).from_string(
        Path(__file__).with_name("report.html").read_text()
    )
    output = folder / ("comparison.html" if baseline else "report.html")
    output.write_text(
        template.render(
            plots=[{"frames": d["frames"], "spectrum": d["spectrum"]} for d in details],
            details=details,
            rows=summary,
            failures=failures,
            env=read(folder / "environment.json"),
            baseline=baseline.name if baseline else None,
            current=folder.name,
            previous=old,
            groups=groups,
            metrics=METRICS,
            metric=BY_KEY,
            highlights=list(highlights(summary, old if baseline else None)),
            matched=len(old.keys() & {r["case"] for r in summary}),
            unavailable=sum(
                str(row.get("model", "")).startswith("Unavailable") for row in summary
            ),
        )
    )
    print(output)
