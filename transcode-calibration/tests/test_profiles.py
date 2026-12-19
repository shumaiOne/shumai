import csv
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from benchmark.cli import main
from benchmark.common import write
from benchmark.report import report


class ProductionProfileTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.process = self.enterContext(patch("benchmark.cli.process"))
        self.enterContext(patch("benchmark.cli.environment", return_value={}))
        self.enterContext(patch("benchmark.cli.prepare", return_value="hash"))
        self.enterContext(patch("benchmark.cli.report"))
        self.enterContext(redirect_stdout(io.StringIO()))

    def invoke(self, folder, *args):
        with patch("sys.argv", ["benchmark", *args, "--run-dir", str(folder)]):
            main()

    def reject(self, folder, *args):
        with (
            redirect_stderr(io.StringIO()) as err,
            self.assertRaises(SystemExit) as exc,
        ):
            self.invoke(folder, *args)
        self.assertEqual(exc.exception.code, 2)
        return err.getvalue()

    def test_standard_web_inputs_and_saved_selection(self):
        media = self.root / "media"
        web = media / "web"
        web.mkdir(parents=True)
        run = self.root / "with-web"
        for name in ("test1.mp4", "test2.mp4"):
            (web / name).touch()
        with patch("benchmark.fixtures.VIDEOS", media):
            self.invoke(run, "transcode", "--group", "standard")
            web_rows = [
                call.args
                for call in self.process.call_args_list
                if "web" in call.args[3]["tags"].split("|")
            ]
            self.assertCountEqual(
                [
                    (v["path"], p["codec"], p["hardware_acceleration"])
                    for _, _, _, v, p, *_ in web_rows
                ],
                [
                    (f"web/test{i}.mp4", "h264", hw)
                    for i in (1, 2)
                    for hw in ("off", "auto")
                ],
            )
            for _, _, c, v, *_ in web_rows:
                self.assertEqual(
                    (c["vmaf"], c["cambi"], c["grain"]), ("true", "true", "false")
                )
                self.assertEqual(len(v["sha256"]), 64)
            (web / "test1.mp4").unlink()
            self.process.reset_mock()
            with redirect_stderr(io.StringIO()) as err:
                self.invoke(self.root / "partial", "transcode")
            self.assertIn("test1.mp4", err.getvalue())
            self.assertEqual(
                sum(
                    call.args[3]["id"] == "web_test1"
                    for call in self.process.call_args_list
                ),
                0,
            )
            for flags in [("transcode", "--resume"), ("analyze", "--tag", "web")]:
                self.process.reset_mock()
                self.invoke(run, *flags)
                self.assertEqual(
                    sum(
                        call.args[3]["id"] == "web_test1"
                        for call in self.process.call_args_list
                    ),
                    2,
                )

    def test_defaults_and_single_flags(self):
        for quality, flags in [
            ("balanced", []),
            ("compact", ["--quality", "compact"]),
        ]:
            with self.subTest(flags=flags):
                folder = self.root / quality
                self.invoke(folder, "run", "--video", "nocturne_dark_wall_sdr", *flags)
                profiles = [call.args[4] for call in self.process.call_args_list]
                self.assertEqual(len(profiles), 4)
                for p in profiles:
                    self.assertEqual(p["quality"], quality)
                    self.assertNotIn("speed", p)
                self.process.reset_mock()

    def test_resume_and_analyze_use_original_settings_even_for_pending_cases(self):
        folder = self.root / "trial"
        self.invoke(
            folder,
            "transcode",
            "--group",
            "quick",
            "--quality",
            "high",
        )
        original = [call.args[4] for call in self.process.call_args_list]
        self.assertEqual(len(original), 4)
        self.assertEqual(original[0]["quality"], "high")
        for args in [
            ("run", "--resume"),
            ("transcode", "--resume", "--quality", "high"),
            ("analyze",),
        ]:
            self.process.reset_mock()
            self.invoke(folder, *args)
            self.assertEqual(
                [call.args[4] for call in self.process.call_args_list], original
            )
        self.process.reset_mock()
        self.assertIn(
            "saved run", self.reject(folder, "run", "--resume", "--quality", "compact")
        )
        self.process.assert_not_called()

    def test_rejects_removed_speed_flag(self):
        for stage in ("run", "transcode"):
            self.assertIn(
                "unrecognized arguments",
                self.reject(self.root / "trial", stage, "--speed", "faster"),
            )
        self.process.assert_not_called()

    def test_raw_profiles_remain_explicit_experiments(self):
        folder = self.root / "trial"
        self.assertIn(
            "wall_quality", self.reject(folder, "run", "--all", "--quality", "high")
        )
        self.assertFalse(folder.exists())
        self.assertIn("only", self.reject(folder, "analyze", "--quality", "high"))
        self.process.assert_not_called()
        self.invoke(folder, "transcode", "--case", "wall_quality")
        profile = self.process.call_args.args[4]
        self.assertEqual(profile["crf"], "18")
        self.assertNotIn("quality", profile)
        self.assertNotIn("speed", profile)

    def test_report_labels_and_columns(self):
        write(self.root / "environment.json", {})
        case = self.root / "cases" / "example"
        settings = {"quality": "high"}
        write(
            case / "encoding.json", {"input": {"sha256": "same"}, "profile": settings}
        )
        write(case / "analysis.json", {})
        (case / "crop.png").write_bytes(b"preview")
        report(self.root)
        self.assertIn("Quality high", (self.root / "report.html").read_text())
        with (self.root / "summary.csv").open(newline="") as f:
            csv_row = next(csv.DictReader(f))
        for row in [csv_row, json.loads((self.root / "summary.json").read_text())[0]]:
            self.assertEqual(row["quality"], "high")
            self.assertNotIn("speed", row)
