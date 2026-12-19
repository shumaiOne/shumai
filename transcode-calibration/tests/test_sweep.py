import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from benchmark.common import ROOT
from benchmark.fixtures import read
from benchmark.frontier import summarize
from benchmark.sweep import expand, sweep


class SweepTests(unittest.TestCase):
    def test_resume_uses_saved_grid_order(self):
        plan = json.loads((ROOT / "config/replay.json").read_text())
        reordered = {"grids": [dict(reversed(list(g.items()))) for g in plan["grids"]]}
        with (
            TemporaryDirectory() as tmp,
            patch("benchmark.sweep.environment", return_value={}),
            patch("benchmark.sweep.prepare", return_value="hash"),
            patch("benchmark.sweep.process") as process,
            patch("benchmark.sweep.report_storage"),
        ):
            folder = Path(tmp)
            (folder / "config").mkdir()
            (folder / "config/videos.csv").write_bytes(
                (ROOT / "config/videos.csv").read_bytes()
            )
            (folder / "plan.json").write_text(json.dumps(plan))
            (folder / "environment.json").write_text("{}")
            path = folder / "reordered.json"
            path.write_text(json.dumps(reordered))
            sweep(path, folder, True, encode_only=True)
            actual = [call.args[2:5] for call in process.call_args_list]
            self.assertEqual(
                actual, list(expand(plan, read("videos", ROOT / "config")))
            )

    def test_interleave_pinned_trials(self):
        grid = {
            "video": ["a"],
            "encoder": ["libx265", "hevc_videotoolbox"],
            "rate_scale": [0.5, 0.5],
        }
        rows = list(
            expand(
                {"grids": [grid, grid], "repeat": 2},
                {"a": {"id": "a", "tags": "sdr|grain"}},
            )
        )
        self.assertEqual(
            [p["hardware_acceleration"] for _, _, p in rows],
            ["off", "auto", "auto", "off"],
        )
        self.assertEqual(len({c["id"] for c, _, _ in rows}), 4)
        self.assertTrue(
            all(c["grain"] == "true" and p["codec"] == "hevc" for c, _, p in rows)
        )

    def test_intel_trials_pin_matching_codecs(self):
        plan = {
            "grids": [
                {
                    "video": ["a"],
                    "encoder": ["h264_vaapi", "hevc_vaapi", "h264_qsv", "hevc_qsv"],
                    "quality": ["high"],
                }
            ]
        }
        trials = expand(plan, {"a": {"id": "a", "tags": "sdr"}})
        self.assertEqual(
            [
                (p["encoder"], p["codec"], p["hardware_acceleration"], p["quality"])
                for _, _, p in trials
            ],
            [
                ("h264_vaapi", "h264", "auto", "high"),
                ("hevc_vaapi", "hevc", "auto", "high"),
                ("h264_qsv", "h264", "auto", "high"),
                ("hevc_qsv", "hevc", "auto", "high"),
            ],
        )

    def test_nvenc_plans_pin_encoders_and_keep_the_baseline(self):
        videos = read("videos", ROOT / "config")
        for name, count in (
            ("nvenc-screen", 96),
            ("nvenc-natural", 36),
            ("nvenc-refine", 70),
            ("nvenc-hevc", 18),
            ("nvenc", 96),
        ):
            with self.subTest(name=name):
                plan = json.loads((ROOT / "config" / f"{name}.json").read_text())
                trials = list(expand(plan, videos))
                self.assertEqual(len(trials), count)
                for _, _, profile in trials:
                    self.assertEqual(profile["hardware_acceleration"], "auto")
                    self.assertEqual(profile["encoder"], profile["codec"] + "_nvenc")
                    if name != "nvenc":
                        self.assertIn(int(profile["cq"]), range(18, 31))
                if name == "nvenc":
                    for quality in (None, "compact", "balanced", "high"):
                        self.assertEqual(
                            {
                                (v["id"], p["encoder"])
                                for _, v, p in trials
                                if p.get("quality") == quality
                            },
                            {(v["id"], p["encoder"]) for _, v, p in trials[:24]},
                        )

    def test_amf_plans_pin_both_codecs(self):
        videos = read("videos", ROOT / "config")
        for name, count in (("amf-screen", 64), ("amf", 96)):
            with self.subTest(name=name):
                plan = json.loads((ROOT / "config" / f"{name}.json").read_text())
                trials = list(expand(plan, videos))
                self.assertEqual(len(trials), count)
                for _, _, profile in trials:
                    self.assertEqual(profile["hardware_acceleration"], "auto")
                    self.assertEqual(profile["encoder"], profile["codec"] + "_amf")
                if name == "amf":
                    baseline = {
                        (v["id"], p["encoder"])
                        for _, v, p in trials
                        if "quality" not in p
                    }
                    self.assertEqual(len(baseline), 24)
                    for quality in ("compact", "balanced", "high"):
                        self.assertEqual(
                            {
                                (v["id"], p["encoder"])
                                for _, v, p in trials
                                if p.get("quality") == quality
                            },
                            baseline,
                        )

    def test_rkmpp_plans_use_h264_and_separate_local_inputs(self):
        videos = read("videos", ROOT / "config")
        for name, count in (("rkmpp", 12), ("rkmpp-web", 2), ("rkmpp-nocturne", 2)):
            with self.subTest(name=name):
                plan = json.loads((ROOT / "config" / f"{name}.json").read_text())
                trials = list(expand(plan, videos))
                self.assertEqual(len(trials), 4 * count)
                inputs = {video["id"] for _, video, _ in trials}
                self.assertEqual(len(inputs), count)
                for _, video, profile in trials:
                    self.assertEqual(bool(video["source_url"]), name == "rkmpp")
                    if name == "rkmpp-nocturne":
                        self.assertIn(video["id"], {"wall_hd", "wall_uhd"})
                        self.assertNotIn("resolution", profile)
                    if name == "rkmpp-web":
                        self.assertIn("web", video["tags"].split("|"))
                    self.assertEqual(profile["encoder"], "h264_rkmpp")
                    self.assertEqual(profile["codec"], "h264")
                    self.assertEqual(profile["hardware_acceleration"], "auto")
                for quality in (None, "compact", "balanced", "high"):
                    self.assertEqual(
                        {v["id"] for _, v, p in trials if p.get("quality") == quality},
                        inputs,
                    )

    def test_invalid_axes(self):
        for grid in [{"input": ["unsafe"]}, {"video": ["a"], "encoder": []}]:
            with self.assertRaises(ValueError):
                list(expand({"grids": [grid]}, {}))

    def test_speed_overrides_are_not_sweep_axes(self):
        for key in ("speed", "preset", "prio_speed", "realtime"):
            grid = {"video": ["a"], "encoder": ["libx264"], key: ["faster"]}
            with self.assertRaisesRegex(ValueError, "Invalid grid fields"):
                list(expand({"grids": [grid]}, {"a": {"id": "a", "tags": ""}}))

    def test_matched_frontier(self):
        row = {
            "source": "a",
            "encoder": "libx264",
            "width": 720,
            "height": 480,
            "transfer": "sdr",
            "candidate": "base",
            "options": "default",
            "attemptFps": 100,
            "outputBytes": 100,
            "actualBitrate": 1000,
            "vmaf": 80,
            "vmaf_p5": 77,
            "cambi_full_reference": 1,
            "cambi_full_reference_p95": 2,
        }
        groups = summarize(
            [
                row,
                dict(row, attemptFps=110),
                dict(row, candidate="slow", attemptFps=90),
                dict(row, candidate="efficient", attemptFps=90, outputBytes=80),
                dict(row, candidate="bands", cambi_full_reference_p95=1, attemptFps=80),
                dict(row, encoder="libx265"),
                dict(row, transfer="smpte2084", vmaf=None),
            ]
        )
        self.assertEqual(len(groups), 3)
        self.assertEqual(
            [r["status"] for r in groups[0]],
            ["frontier", "dominated", "frontier", "frontier"],
        )
        self.assertEqual(groups[0][0]["attemptFps"], 105)
        self.assertEqual(groups[-1][0]["status"], "unscored")
        self.assertFalse(groups[0][0]["useGrain"])
