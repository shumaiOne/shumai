import csv
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from benchmark.storage import storage_rows
from benchmark.sweep import sweep


def sample(source, size, encoder="libx264", width=1280, **options):
    return source, {
        "encoder": encoder,
        "width": width,
        "height": 720,
        "threads": 0,
        "frameRate": 24,
        "frames": 48,
        "outputBytes": size,
        "input": {"sha256": source, "profile": options},
    }


class StorageTests(unittest.TestCase):
    def test_explicit_unit_scale_can_switch_rate_control(self):
        for encoder in ("hevc_qsv", "h264_qsv", "h264_amf"):
            with self.subTest(encoder=encoder):
                rows = list(
                    storage_rows(
                        [
                            sample("a", 900, encoder),
                            sample("a", 300, encoder, rate_scale="1"),
                        ]
                    )
                )
                self.assertEqual(len(rows), 1)
                self.assertEqual(rows[0]["sizeRatio"], 1 / 3)

    def test_compare_total_bytes_and_flag_outliers(self):
        rows = list(
            storage_rows(
                [
                    sample("large", 890),
                    sample("large", 910, rate_scale="1"),
                    sample("large", 1000, quality="balanced"),
                    sample("small", 100),
                    sample("small", 200, quality="balanced"),
                    sample("large", 500, "libx265", quality="balanced"),
                    sample("large", 450, width=1024, quality="balanced"),
                    sample("missing", 100, quality="balanced"),
                ]
            )
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["pairs"], 2)
        self.assertEqual(rows[0]["sizeRatio"], 1.2)
        self.assertEqual(rows[0]["largestRatio"], 2)
        self.assertEqual(rows[0]["largestRatioSource"], "small")

    def test_encode_only_reports_successful_pairs_and_keeps_failures(self):
        def encode(stage, folder, case, video, profile, sha, resume):
            self.assertEqual(stage, "transcode")
            if profile.get("detail") == "dark":
                raise ValueError("unavailable")
            dest = folder / "cases" / case["id"]
            dest.mkdir(parents=True)
            _, row = sample(video["id"], 110 if "detail" in profile else 100)
            row["input"]["profile"] = profile
            (dest / "encoding.json").write_text(json.dumps(row))

        grid = {"video": ["mixed"], "encoder": ["libx265"]}
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch("benchmark.sweep.environment", return_value={}),
            patch("benchmark.sweep.prepare", return_value="hash"),
            patch("benchmark.sweep.process", side_effect=encode),
            patch("benchmark.sweep.report") as report,
            patch("benchmark.sweep.render") as render,
        ):
            folder = Path(tmp) / "output"
            plan = Path(tmp) / "plan.json"
            plan.write_text(
                json.dumps({"grids": [grid, dict(grid, detail=["grain", "dark"])]})
            )
            with self.assertRaises(SystemExit) as failure:
                sweep(plan, folder, False, encode_only=True)
            self.assertEqual(failure.exception.code, 1)
            report.assert_not_called()
            render.assert_not_called()
            self.assertEqual(
                json.loads((folder / "failures.json").read_text()),
                {"trial_0003_0": "unavailable"},
            )
            with (folder / "storage.csv").open() as csv_file:
                (row,) = csv.DictReader(csv_file)
            self.assertEqual(row["sizeRatio"], "1.1")
            self.assertEqual(row["options"], "detail=grain")

    def test_repeated_quality_runs_share_a_single_comparison(self):
        rows = list(
            storage_rows(
                [
                    sample("a", 100),
                    sample("a", 110, quality="balanced"),
                    sample("a", 130, quality="balanced", id="repeat"),
                    sample("b", 150),
                    sample("b", 150, quality="balanced"),
                ]
            )
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["pairs"], 2)
        self.assertEqual(rows[0]["sizeRatio"], 1.08)
