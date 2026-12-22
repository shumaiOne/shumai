import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from benchmark.common import write
from benchmark.interpret import BY_KEY, highlights
from benchmark.report import report


class ReportTests(unittest.TestCase):
    def test_change_directions(self):
        for name, current, old, expected in [
            ("vmaf", 89, 90, "worse"),
            ("cambi", 1, 5, "better"),
            ("cambi_full_reference", 2, 1, "worse"),
            ("strength", 1.25, 1.05, "worse"),
            ("strength", 1.1, 0.9, "neutral"),
            ("fine", 1.05, 0.8, "better"),
            ("Mbps", 2, 4, "neutral"),
            ("coverage", 0.9, 0.2, "neutral"),
            ("encodingFps", 75, 30, "better"),
        ]:
            with self.subTest(name=name, current=current):
                self.assertEqual(BY_KEY[name].verdict(current, old)[0], expected)
        self.assertEqual(BY_KEY["strength"].display(0.182), "18.2%")
        self.assertEqual(BY_KEY["strength"].display(0.02, True), "+2.0 pp")
        self.assertEqual(BY_KEY["fine"].display(None), "—")
        self.assertEqual(BY_KEY["outputBytes"].display(1250000), "1.25")
        self.assertEqual(BY_KEY["strength"].display(0), "0.0%")

    def test_paired_findings_exclude_unmatched_or_missing_metrics(self):
        rows = [
            {"case": "one", "encodingFps": 100, "strength": 0.9},
            {"case": "two", "encodingFps": 50},
            {"case": "new", "strength": 0.1},
        ]
        old = {
            "one": {"encodingFps": 25, "strength": 0.6},
            "two": {"encodingFps": 50, "strength": 0.5},
        }
        self.assertEqual([x[1] for x in highlights(rows, old)], ["2.50×", "1 of 1"])
        self.assertEqual(list(highlights(rows, {})), [])
        self.assertEqual(list(highlights([], None)), [])

    @patch("builtins.print")
    def test_render_legacy_run_and_comparison(self, _):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write(root / "environment.json", {"commit": "test"})
            (root / "config").mkdir()
            (root / "config/cases.csv").write_text("id,video\na,wall\nb,wall\n")
            for name in ["a", "b"]:
                case = root / "cases" / name
                write(
                    case / "encoding.json",
                    {"input": {"sha256": "same"}, "encoder": "<unsafe>"},
                )
                write(
                    case / "analysis.json",
                    {"model": "Unavailable (HDR)", "strength": 0.25, "coverage": 0.75},
                )
                (case / "crop.png").write_bytes(b"preview")
            report(root)
            html = (root / "report.html").read_text()
            self.assertEqual(html.count('data-source="wall"'), 1)
            self.assertIn("75.0%", html)
            self.assertIn("&lt;unsafe&gt;", html)
            self.assertIn("VMAF unavailable for 2", html)
            (root / "config/videos.csv").write_text("id,label\nwall,Netflix & grain\n")
            for name in ("a", "b"):
                dest = root / "cases" / name
                for role in ("reference", "proxy"):
                    (dest / f"grain-{role}.png").write_bytes(b"preview")
                path = dest / "analysis.json"
                write(path, dict(json.loads(path.read_text()), grainFrame=315))
            report(root)
            html = (root / "report.html").read_text()
            self.assertIn("Matched grain crops · Netflix &amp; grain · Frame 315", html)
            self.assertEqual(html.count('alt="Reference grain"'), 1)
            self.assertIn('alt="b grain"', html)
            old = root / "old"
            (old / "config").mkdir(parents=True)
            for name in ("videos", "cases"):
                (old / f"config/{name}.csv").write_bytes(
                    (root / f"config/{name}.csv").read_bytes()
                )
            write(
                old / "summary.json",
                [
                    {
                        "case": "a",
                        "sha256": "same",
                        "strength": 0.3,
                        "model": "Unavailable (HDR)",
                    }
                ],
            )
            report(root, old)
            html = (root / "comparison.html").read_text()
            self.assertIn("-5.0 pp", html)
            self.assertIn("unpaired", html)
            self.assertAlmostEqual(
                json.loads((root / "comparison.json").read_text())[0]["delta_strength"],
                -0.05,
            )
            current = json.loads((root / "cases/a/analysis.json").read_text())
            write(
                root / "cases/a/analysis.json", dict(current, grainWindow="different")
            )
            with self.assertRaisesRegex(ValueError, "grain"):
                report(root, old)
            write(old / "summary.json", [{"case": "a", "sha256": "different"}])
            with self.assertRaises(ValueError):
                report(root, old)
