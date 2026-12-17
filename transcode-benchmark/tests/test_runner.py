import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from benchmark.cli import process
from benchmark.common import digest, planes, probe, write
from benchmark.fixtures import file_for, load, read
from benchmark.metrics import align, measure, models


def info(ts=(0, 0.04, 0.08), transfer="bt709"):
    return {
        "streams": [{"width": 1280, "height": 720, "color_transfer": transfer}],
        "packets": [{"pts_time": str(t)} for t in ts],
    }


class RunnerTests(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.folder = Path(t.name)

    def test_ambiguous_source(self):
        with (
            patch("benchmark.common.run", return_value=b'{"streams":[{},{}]}') as run,
            self.assertRaises(ValueError),
        ):
            probe("two.mp4")
        self.assertIn("V", run.call_args.args)

    def test_missing_pts(self):
        for packet in [{}, {"pts_time": "nan"}]:
            bad = info()
            bad["packets"][0] = packet
            with self.assertRaises(ValueError):
                align(bad, info())

    def test_alignment(self):
        self.assertEqual(align(info(), info((1, 1.08, 1.04))), ("sdr", 3))
        for bad in [
            info((0, 0.02, 0.08)),
            info((0, 0.04)),
            info((0, 0, 0.08)),
            info(transfer="smpte2084"),
        ]:
            with self.assertRaises(ValueError):
                align(info(), bad)
        with patch.dict(os.environ, VMAF_HDR_MODEL=""):
            self.assertEqual(models("smpte2084", {}, {}, 2160)[0], [])

    def test_per_frame_and_tails(self):
        frames = [
            {
                "frameNum": i,
                "metrics": {
                    "vmaf": 90 - i,
                    "cambi": i,
                    "cambi_source": 1,
                    "cambi_full_reference": max(0, i - 1),
                },
            }
            for i in range(3)
        ]
        write(self.folder / "metrics.json", {"frames": frames})
        with patch("benchmark.metrics.run"):
            row = measure(None, None, self.folder, "sdr", info(), info(), 3, True, True)
            self.assertEqual(row["cambi_full_reference"], 1 / 3)
            self.assertEqual(row["cambi_frame"], 2)
            self.assertEqual(row["vmaf_worst"], 88)
            self.assertAlmostEqual(row["cambi_p95"], 1.9)
            with self.assertRaises(ValueError):
                measure(None, None, self.folder, "sdr", info(), info(), 4, True, True)

    def test_nocturne_matrix(self):
        videos, profiles, cases = load()
        sdr = "nocturne_dark_wall_sdr"
        hdr = cases["wall"]["video"]
        for field in ("start", "duration", "regions", "first_frame", "frames"):
            self.assertEqual(videos[sdr][field], videos[hdr][field])
        self.assertTrue(videos[sdr]["source_url"].endswith("_sdr.mov"))
        self.assertTrue(videos[hdr]["source_url"].endswith("_hdr.mov"))
        rows = [
            c
            for c in cases.values()
            if c["video"] == sdr and c["group"] == "standard" and c["enabled"] == "true"
        ]
        self.assertTrue(
            all(c[m] == "true" for c in rows for m in ("grain", "cambi", "vmaf"))
        )
        self.assertCountEqual(
            [
                (
                    profiles[c["profile"]]["codec"],
                    profiles[c["profile"]]["hardware_acceleration"],
                )
                for c in rows
            ],
            [(codec, hw) for codec in ("h264", "hevc") for hw in ("off", "auto")],
        )

    def test_manifest(self):
        videos, _, cases = load()
        self.assertGreaterEqual(len(videos), 16)
        self.assertIn("wall", cases)
        with self.assertRaises(ValueError):
            file_for({"path": "../secret"})
        for data in ["id\na\na\n", "id\n../bad\n", "id,value\nshort\n"]:
            (self.folder / "test.csv").write_text(data)
            with self.assertRaises(ValueError):
                read("test", self.folder)

    def test_resume_integrity(self):
        dest = self.folder / "cases" / "a"
        dest.mkdir(parents=True)
        output = dest / "output.mp4"
        output.write_bytes(b"proxy")
        write(
            dest / "encoding.json",
            {"input": {"sha256": "test", "profile": {}}, "outputHash": digest(output)},
        )
        write(dest / "analysis.json", {})
        args = ("run", self.folder, {"id": "a"}, {"path": "a"}, {}, "test", True)
        with (
            patch("benchmark.cli.encode") as enc,
            patch("benchmark.cli.analyze") as analyze,
        ):
            process(*args)
            enc.assert_not_called()
            analyze.assert_not_called()
            analyze.side_effect = ValueError("failed")
            with self.assertRaises(ValueError):
                process(*args[:-1], False)
            self.assertFalse((dest / "analysis.json").exists())
            with self.assertRaises(ValueError):
                process(*args)
            output.write_bytes(b"changed")
            with self.assertRaises(ValueError):
                process(*args)

    def test_y4m(self):
        p = self.folder / "frames.y4m"
        p.write_bytes(
            b"YUV4MPEG2 W2 H2 C420p10\n"
            + b"".join(b"FRAME\n" + np.full(6, v, "<u2").tobytes() for v in (1, 900))
        )
        np.testing.assert_array_equal(planes(p, 2, 2)[:, 0, 0], [1, 900])
        p.write_bytes(p.read_bytes()[:-2])
        with self.assertRaises(ValueError):
            planes(p, 2, 2)
