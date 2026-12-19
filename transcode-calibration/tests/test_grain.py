import unittest

import numpy as np
from scipy.ndimage import gaussian_filter

from benchmark.grain import areas, fft, registration, stats


class GrainTests(unittest.TestCase):
    def setUp(self):
        self.rng = np.random.default_rng(575)
        self.x = self.noise()
        self.a = fft(self.x)

    def noise(self):
        return gaussian_filter(
            self.rng.standard_normal((30, 6, 64, 64), dtype="f"), (0, 0, 0.7, 0.7)
        )

    def matched(self, output):
        b = fft(output)
        return stats(self.a, b / stats(self.a, b)["raw_strength"])

    def test_fixed_detail_does_not_count_as_grain(self):
        bg = self.noise()[:1] * 2
        for strength in [1, 0.5, 0.25]:
            with self.subTest(strength=strength):
                z = stats(fft(bg + self.x), fft(bg + self.x * strength))
                self.assertAlmostEqual(z["gain"], strength, places=4)
                self.assertAlmostEqual(z["strength"], strength, places=4)
                self.assertLess(z["shape_tv"], 0.001)
                if strength < 1:
                    self.assertGreater(z["raw_gain"], 0.8)

    def test_frozen_and_periodic(self):
        z = self.matched(np.broadcast_to(self.x[:1], self.x.shape))
        self.assertLess(z["strength"], 0.001)
        self.assertGreater(z["static_error"], 0.9)
        self.assertTrue(np.isnan(z["shape_tv"]))
        self.assertGreater(
            self.matched(np.tile(self.x[:2], (15, 1, 1, 1)))["out_lag2"], 0.99
        )

    def test_independent_replacement(self):
        z = self.matched(self.noise())
        self.assertLess(abs(z["gain"]), 0.02)
        self.assertAlmostEqual(z["strength"], 1, delta=0.01)
        self.assertGreater(z["residual_power"], 0.95)

    def test_blur_and_block_artifacts(self):
        z = self.matched(gaussian_filter(self.x, (0, 0, 0.9, 0.9)))
        self.assertLess(z["fine"], 0.6)
        self.assertGreater(z["shape_tv"], 0.25)
        blocks = (
            self.rng.standard_normal((30, 6, 8, 8), dtype="f").repeat(8, 2).repeat(8, 3)
        )
        z = self.matched(blocks)
        self.assertGreater(z["out_axis"], z["src_axis"] + 0.1)

    def test_registration(self):
        self.assertEqual(registration(self.x, self.x), "aligned")
        for axis in (0, 2, 3):
            self.assertEqual(
                registration(self.x, np.roll(self.x, 1, axis=axis)), "possible shift"
            )
        self.assertEqual(registration(self.x, self.x * 0), "indeterminate")
        with self.assertRaises(ValueError):
            stats(self.a * 0, self.a)
        with self.assertRaises(ValueError):
            list(areas({"regions": "0:0:128:128"}, 64, 64, (64, 64)))
