"""Presentation rules. CSV and JSON measurements stay in their original units."""

from dataclasses import dataclass
from statistics import median


@dataclass(frozen=True)
class Metric:
    key: str
    label: str
    direction: str
    help: str
    percent: bool = False

    def display(self, value, change=False):
        if value is None:
            return "—"
        number = value * 100 if self.percent else value
        if self.key == "outputBytes":
            number /= 1_000_000
        unit = (" pp" if change else "%") if self.percent else ""
        digits = 1 if self.percent or self.key == "encodingFps" else 2
        if number and abs(number) < 0.1:
            digits = 4
        if number and round(number, digits) == 0:
            return f"{number:+.1e}{unit}" if change else f"{number:.1e}{unit}"
        sign = "+" if change and number > 0 else ""
        return f"{sign}{number:.{digits}f}{unit}"

    def verdict(self, current, previous):
        if self.direction == "100%":
            # Excess residual amplitude can be compression noise.
            distance = abs(1 - previous) - abs(1 - current)
            if abs(distance) < 1e-10:
                return "neutral", "Equally close to the source"
            return (
                ("better", "Closer to source amplitude")
                if distance > 0
                else ("worse", "Further from source amplitude")
            )
        if current == previous:
            return "neutral", "Unchanged"
        if self.direction not in ("↑", "↓"):
            return "neutral", "Increased" if current > previous else "Decreased"
        if (current > previous) == (self.direction == "↑"):
            return "better", "Improved"
        return "worse", "Regressed"


METRICS = (
    Metric(
        "vmaf",
        "VMAF",
        "↑",
        "Overall perceptual fidelity. Higher is better. Check banding and grain separately, even at high VMAF.",
    ),
    Metric(
        "cambi_source",
        "Source CAMBI",
        "",
        "Banding already present in the resolution-matched reference. Use it as context for proxy CAMBI.",
    ),
    Metric(
        "cambi",
        "CAMBI",
        "↓",
        "Mean banding in the proxy. Lower is better. Compare with the source to see how much was already present.",
    ),
    Metric(
        "cambi_full_reference",
        "Added",
        "↓",
        "Mean of positive frame-by-frame increases in banding over the source. Closer to zero is better.",
    ),
    Metric(
        "strength",
        "Grain",
        "100%",
        "Changing luma texture amplitude relative to the source. Below 100% suggests smoothing. Above 100% can include artifacts.",
        True,
    ),
    Metric(
        "fine",
        "Fine",
        "100%",
        "Amplitude of texture with 2–4 pixel wavelengths. A match is 100%. Compare with coarser bands to spot loss of fine detail.",
        True,
    ),
    Metric(
        "coverage",
        "Coverage",
        "",
        "Share of sampled tiles accepted for analysis. More coverage gives broader evidence, not a higher quality score.",
        True,
    ),
    Metric(
        "Mbps",
        "Mb/s",
        "",
        "Actual video bitrate. Lower means less bandwidth for the same duration. Compare at similar quality.",
    ),
    Metric(
        "outputBytes",
        "File MB",
        "",
        "Total file size in decimal megabytes, including audio and container overhead. Compare files of the same duration.",
    ),
    Metric(
        "encodingFps",
        "FPS",
        "↑",
        "Frames per second across the transcode call, including encoder probes and retries. Compare under similar load.",
    ),
)


BY_KEY = {m.key: m for m in METRICS}


def highlights(rows, previous):
    """Describe observed extremes or paired changes without inventing pass thresholds."""
    if previous is not None:
        for key, label in (
            ("encodingFps", "Encoding speed"),
            ("Mbps", "Video bitrate"),
            ("strength", "Grain amplitude"),
        ):
            pairs = [
                (row[key], previous[row["case"]][key])
                for row in rows
                if row.get(key) is not None
                and previous.get(row["case"], {}).get(key) is not None
            ]
            if key == "strength":
                if pairs:
                    closer = sum(
                        BY_KEY[key].verdict(a, b)[0] == "better" for a, b in pairs
                    )
                    yield (
                        label,
                        f"{closer} of {len(pairs)}",
                        "cases closer to source amplitude",
                    )
            else:
                ratios = [a / b for a, b in pairs if b > 0]
                if ratios:
                    yield (
                        label,
                        f"{median(ratios):.2f}×",
                        f"median ratio to baseline · {len(ratios)} paired cases",
                    )
        return
    for key, label, extreme in (
        ("vmaf", "Lowest VMAF", min),
        ("cambi_full_reference", "Most added banding", max),
        ("fine", "Lowest fine amplitude", min),
    ):
        measured = [r for r in rows if r.get(key) is not None]
        if measured:
            row = extreme(measured, key=lambda r: r[key])
            metric = BY_KEY[key]
            yield label, metric.display(row[key]), row["case"]
