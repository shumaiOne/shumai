"""Measure storage against the matching untuned MP4 from the same sweep."""

import json
from collections import defaultdict
from statistics import median

from .common import table

PROFILE_METADATA = {
    "id",
    "encoder",
    "codec",
    "hardware_acceleration",
    "resolution",
    "threads",
}


def tuning_options(profile, encoder):
    overrides = {k: v for k, v in profile.items() if k not in PROFILE_METADATA}
    # An explicit 1x switches QSV and H.264 AMF to peak-constrained VBR.
    if (
        encoder != "h264_amf"
        and not encoder.endswith("_qsv")
        and float(overrides.get("rate_scale", 1)) == 1
    ):
        overrides.pop("rate_scale", None)
    return tuple(sorted(overrides.items()))


def storage_rows(samples):
    buckets = defaultdict(list)
    for source, enc in samples:
        options = tuning_options(enc["input"]["profile"], enc["encoder"])
        key = (
            enc["input"]["sha256"],
            enc["width"],
            enc["height"],
            enc["frameRate"],
            enc["frames"],
            enc["threads"],
        )
        buckets[enc["encoder"], source, key, options].append(enc["outputBytes"])
    totals = defaultdict(list)
    for (encoder, source, key, options), sizes in buckets.items():
        reference = buckets.get((encoder, source, key, ()))
        if options and reference:
            totals[encoder, options].append((source, median(reference), median(sizes)))
    for (encoder, options), pairs in totals.items():
        baseline = sum(b for _, b, _ in pairs)
        current = sum(c for _, _, c in pairs)
        source, b, c = max(pairs, key=lambda pair: pair[2] / pair[1])
        yield {
            "encoder": encoder,
            "options": " ".join(f"{k}={v}" for k, v in options),
            "pairs": len(pairs),
            "baselineBytes": baseline,
            "outputBytes": current,
            "sizeRatio": current / baseline,
            "largestRatio": c / b,
            "largestRatioSource": source,
        }


def report_storage(folder, trials, failures):
    samples = []
    for case, video, _ in trials:
        if case["id"] in failures:
            continue
        log = folder / "cases" / case["id"] / "encoding.json"
        samples.append((video["id"], json.loads(log.read_text())))
    table(folder / "storage.csv", list(storage_rows(samples)))
