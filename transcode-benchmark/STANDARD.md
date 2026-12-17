# Standard proxy benchmarks

All 24 standard cases at each setting, including the original encoder defaults. Each case contributes equally to each available metric. VMAF uses 23 SDR cases, full-reference CAMBI uses all 24, and the three grain columns use the 13 annotated cases. Strength measures texture amplitude, Fine measures high-frequency amplitude and Gain measures projection onto source grain. Values closer to 1 are better for all three. File size sums actual MP4 bytes in decimal MB.

## Findings

**Balanced / Balanced** improved all three suite averages and used 15.5% more storage than the pre-PR settings. The increases by encoder ranged from 14.8% to 16.3%. **High / Balanced** used 2.90 times the original storage. Compact saved about 42% at the same speed.

At every speed, the suite averages improved from Compact to Balanced to High on all five quality measures. Individual cases varied. Compared with Balanced at the same speed, High improved the following counts of cases, using the unrounded scores.

| Speed | Higher VMAF | Lower CAMBI | Closer to source on all three texture measures |
|---|---:|---:|---:|
| Faster | 22 / 23 | 20 / 24 | 13 / 13 |
| Balanced | 21 / 23 | 21 / 24 | 13 / 13 |
| Slower | 20 / 23 | 21 / 24 | 13 / 13 |

The largest regression was on the light synthetic H.264 sample. At Balanced speed, High increased CAMBI from 0.87 to 6.83 even as VMAF rose from 76.95 to 80.97. The largest VMAF loss across speeds was 0.24 points on the linear HEVC gradient at Faster. See [calibration](CALIBRATION.md) for the alternatives tested.

The same source hashes, frame counts, models and actual encoders were verified for each matched case. No hardware fallback occurred. Each VideoToolbox codec has one standard case, the same 4K SDR clip. VideoToolbox handles speed automatically. The PQ clip has no HDR VMAF score. Treat the SDR mean across HD and 4K models as a summary of this fixed suite. Different clip durations affect the byte totals. A single run per setting cannot establish the significance of small differences.

## All encoders

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 83.283 | 5.707 | 0.201 | 0.179 | 0.044 | 84.628 | +0.0% |
| Compact / Balanced | 80.029 | 6.453 | 0.131 | 0.143 | 0.015 | 49.197 | -41.9% |
| Balanced / Balanced | 84.065 | 5.189 | 0.231 | 0.198 | 0.058 | 97.717 | +15.5% |
| High / Balanced | 89.218 | 3.868 | 0.439 | 0.373 | 0.208 | 245.127 | +189.7% |
| Compact / Faster | 79.550 | 6.685 | 0.116 | 0.115 | 0.014 | 48.048 | -43.2% |
| Balanced / Faster | 83.694 | 5.630 | 0.210 | 0.169 | 0.054 | 96.506 | +14.0% |
| High / Faster | 88.827 | 4.012 | 0.404 | 0.333 | 0.194 | 243.286 | +187.5% |
| Compact / Slower | 79.701 | 6.736 | 0.104 | 0.125 | 0.013 | 46.773 | -44.7% |
| Balanced / Slower | 84.482 | 5.253 | 0.236 | 0.196 | 0.067 | 97.907 | +15.7% |
| High / Slower | 89.851 | 3.864 | 0.467 | 0.376 | 0.232 | 245.067 | +189.6% |

## libx264 · 13 cases

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 85.895 | 9.376 | 0.204 | 0.205 | 0.062 | 23.187 | +0.0% |
| Compact / Balanced | 81.309 | 10.504 | 0.112 | 0.144 | 0.018 | 13.444 | -42.0% |
| Balanced / Balanced | 86.600 | 8.497 | 0.240 | 0.238 | 0.082 | 26.708 | +15.2% |
| High / Balanced | 91.488 | 6.503 | 0.443 | 0.431 | 0.244 | 67.372 | +190.6% |
| Compact / Faster | 80.643 | 10.890 | 0.100 | 0.135 | 0.017 | 13.363 | -42.4% |
| Balanced / Faster | 86.403 | 9.254 | 0.226 | 0.232 | 0.079 | 26.570 | +14.6% |
| High / Faster | 90.942 | 6.764 | 0.397 | 0.392 | 0.208 | 65.723 | +183.5% |
| Compact / Slower | 81.351 | 10.494 | 0.112 | 0.144 | 0.018 | 13.470 | -41.9% |
| Balanced / Slower | 86.621 | 8.552 | 0.241 | 0.238 | 0.083 | 26.791 | +15.5% |
| High / Slower | 91.510 | 6.487 | 0.444 | 0.431 | 0.244 | 67.758 | +192.2% |

## libx265 · 9 cases

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 79.368 | 0.265 | 0.221 | 0.187 | 0.042 | 30.714 | +0.0% |
| Compact / Balanced | 77.823 | 0.537 | 0.156 | 0.163 | 0.017 | 16.486 | -46.3% |
| Balanced / Balanced | 80.372 | 0.202 | 0.252 | 0.194 | 0.057 | 35.706 | +16.3% |
| High / Balanced | 86.680 | 0.110 | 0.517 | 0.406 | 0.238 | 101.986 | +232.1% |
| Compact / Faster | 77.529 | 0.596 | 0.134 | 0.110 | 0.015 | 15.419 | -49.8% |
| Balanced / Faster | 79.626 | 0.285 | 0.217 | 0.137 | 0.049 | 34.634 | +12.8% |
| High / Faster | 86.446 | 0.117 | 0.478 | 0.351 | 0.238 | 101.794 | +231.4% |
| Compact / Slower | 76.814 | 1.305 | 0.097 | 0.123 | 0.013 | 14.035 | -54.3% |
| Balanced / Slower | 81.536 | 0.293 | 0.262 | 0.190 | 0.074 | 35.815 | +16.6% |
| High / Slower | 88.466 | 0.120 | 0.577 | 0.411 | 0.290 | 101.541 | +230.6% |

## h264_videotoolbox · 1 case

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 82.498 | 12.505 | 0.083 | 0.075 | 0.002 | 15.117 | +0.0% |
| Compact / Balanced | 80.884 | 13.094 | 0.064 | 0.060 | 0.001 | 9.819 | -35.0% |
| Balanced / Balanced | 82.947 | 12.112 | 0.090 | 0.080 | 0.003 | 17.382 | +15.0% |
| High / Balanced | 85.625 | 7.173 | 0.149 | 0.113 | 0.020 | 45.268 | +199.4% |
| Compact / Faster | 80.884 | 13.094 | 0.064 | 0.060 | 0.001 | 9.819 | -35.0% |
| Balanced / Faster | 82.947 | 12.112 | 0.090 | 0.080 | 0.003 | 17.382 | +15.0% |
| High / Faster | 85.625 | 7.173 | 0.149 | 0.113 | 0.020 | 45.268 | +199.4% |
| Compact / Slower | 80.884 | 13.094 | 0.064 | 0.060 | 0.001 | 9.819 | -35.0% |
| Balanced / Slower | 82.947 | 12.112 | 0.090 | 0.080 | 0.003 | 17.382 | +15.0% |
| High / Slower | 85.625 | 7.173 | 0.149 | 0.113 | 0.020 | 45.268 | +199.4% |

## hevc_videotoolbox · 1 case

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 81.429 | 0.200 | 0.174 | 0.099 | 0.006 | 15.611 | +0.0% |
| Compact / Balanced | 80.178 | 0.409 | 0.139 | 0.103 | 0.002 | 9.448 | -39.5% |
| Balanced / Balanced | 81.767 | 0.153 | 0.199 | 0.134 | 0.008 | 17.921 | +14.8% |
| High / Balanced | 83.590 | 0.145 | 0.243 | 0.149 | 0.034 | 30.501 | +95.4% |
| Compact / Faster | 80.178 | 0.409 | 0.139 | 0.103 | 0.002 | 9.448 | -39.5% |
| Balanced / Faster | 81.767 | 0.153 | 0.199 | 0.134 | 0.008 | 17.921 | +14.8% |
| High / Faster | 83.590 | 0.145 | 0.243 | 0.149 | 0.034 | 30.501 | +95.4% |
| Compact / Slower | 80.178 | 0.409 | 0.139 | 0.103 | 0.002 | 9.448 | -39.5% |
| Balanced / Slower | 81.767 | 0.153 | 0.199 | 0.134 | 0.008 | 17.921 | +14.8% |
| High / Slower | 83.590 | 0.145 | 0.243 | 0.149 | 0.034 | 30.501 | +95.4% |

## Case comparisons

Expand each case for all nine presets. A dash indicates a metric that the standard suite does not measure for this case.

<details><summary>linear_default · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 100.000 | 17.465 | — | — | — | 0.007 | +0.0% |
| Compact / Balanced | 100.000 | 17.417 | — | — | — | 0.005 | -23.9% |
| Balanced / Balanced | 100.000 | 17.836 | — | — | — | 0.008 | +10.7% |
| High / Balanced | 100.000 | 17.451 | — | — | — | 0.008 | +20.6% |
| Compact / Faster | 98.216 | 17.717 | — | — | — | 0.005 | -25.9% |
| Balanced / Faster | 98.177 | 18.703 | — | — | — | 0.007 | +6.5% |
| High / Faster | 100.000 | 17.423 | — | — | — | 0.040 | +475.6% |
| Compact / Slower | 100.000 | 17.417 | — | — | — | 0.006 | -19.9% |
| Balanced / Slower | 100.000 | 17.836 | — | — | — | 0.008 | +14.7% |
| High / Slower | 100.000 | 17.451 | — | — | — | 0.009 | +24.6% |

</details>

<details><summary>linear_main10 · libx265</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 97.551 | 1.157 | — | — | — | 0.009 | +0.0% |
| Compact / Balanced | 97.895 | 2.466 | — | — | — | 0.009 | +1.7% |
| Balanced / Balanced | 97.417 | 0.609 | — | — | — | 0.009 | +3.7% |
| High / Balanced | 97.449 | 0.091 | — | — | — | 0.010 | +7.5% |
| Compact / Faster | 98.043 | 2.921 | — | — | — | 0.009 | -0.6% |
| Balanced / Faster | 97.661 | 1.356 | — | — | — | 0.009 | +1.5% |
| High / Faster | 97.418 | 0.038 | — | — | — | 0.010 | +7.7% |
| Compact / Slower | 97.837 | 2.312 | — | — | — | 0.009 | +0.3% |
| Balanced / Slower | 97.553 | 1.100 | — | — | — | 0.009 | +4.3% |
| High / Slower | 97.400 | 0.020 | — | — | — | 0.010 | +12.2% |

</details>

<details><summary>radial_default · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 97.647 | 17.907 | — | — | — | 0.023 | +0.0% |
| Compact / Balanced | 97.812 | 17.836 | — | — | — | 0.012 | -45.3% |
| Balanced / Balanced | 97.473 | 13.659 | — | — | — | 0.031 | +36.1% |
| High / Balanced | 97.372 | 10.240 | — | — | — | 0.047 | +106.7% |
| Compact / Faster | 97.662 | 17.814 | — | — | — | 0.014 | -39.1% |
| Balanced / Faster | 97.408 | 14.543 | — | — | — | 0.056 | +145.9% |
| High / Faster | 97.493 | 13.212 | — | — | — | 0.110 | +385.7% |
| Compact / Slower | 97.817 | 17.836 | — | — | — | 0.012 | -45.9% |
| Balanced / Slower | 97.472 | 13.659 | — | — | — | 0.031 | +37.5% |
| High / Slower | 97.374 | 10.185 | — | — | — | 0.045 | +99.3% |

</details>

<details><summary>radial_main10 · libx265</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 96.492 | 0.734 | — | — | — | 0.011 | +0.0% |
| Compact / Balanced | 96.458 | 0.826 | — | — | — | 0.011 | -6.0% |
| Balanced / Balanced | 96.481 | 0.718 | — | — | — | 0.012 | +2.7% |
| High / Balanced | 96.784 | 0.373 | — | — | — | 0.020 | +78.5% |
| Compact / Faster | 96.504 | 0.822 | — | — | — | 0.010 | -10.7% |
| Balanced / Faster | 96.481 | 0.778 | — | — | — | 0.011 | -4.4% |
| High / Faster | 96.770 | 0.413 | — | — | — | 0.019 | +67.7% |
| Compact / Slower | 96.464 | 0.820 | — | — | — | 0.011 | -6.7% |
| Balanced / Slower | 96.581 | 0.751 | — | — | — | 0.012 | +1.6% |
| High / Slower | 96.779 | 0.509 | — | — | — | 0.017 | +53.9% |

</details>

<details><summary>moving_default · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 97.961 | 17.850 | — | — | — | 0.085 | +0.0% |
| Compact / Balanced | 98.006 | 17.771 | — | — | — | 0.066 | -22.4% |
| Balanced / Balanced | 98.000 | 17.846 | — | — | — | 0.100 | +17.2% |
| High / Balanced | 98.024 | 17.882 | — | — | — | 0.128 | +49.9% |
| Compact / Faster | 98.080 | 17.760 | — | — | — | 0.097 | +13.4% |
| Balanced / Faster | 97.835 | 17.869 | — | — | — | 0.137 | +61.0% |
| High / Faster | 97.956 | 17.803 | — | — | — | 0.179 | +110.2% |
| Compact / Slower | 98.016 | 17.771 | — | — | — | 0.066 | -22.8% |
| Balanced / Slower | 97.997 | 17.849 | — | — | — | 0.099 | +16.5% |
| High / Slower | 98.044 | 17.882 | — | — | — | 0.127 | +49.1% |

</details>

<details><summary>moving_main10 · libx265</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 96.834 | 0.445 | — | — | — | 0.015 | +0.0% |
| Compact / Balanced | 96.918 | 0.449 | — | — | — | 0.014 | -1.7% |
| Balanced / Balanced | 96.784 | 0.449 | — | — | — | 0.015 | +2.4% |
| High / Balanced | 96.884 | 0.524 | — | — | — | 0.022 | +48.8% |
| Compact / Faster | 96.781 | 0.416 | — | — | — | 0.014 | -8.0% |
| Balanced / Faster | 96.759 | 0.329 | — | — | — | 0.015 | -0.9% |
| High / Faster | 96.860 | 0.508 | — | — | — | 0.021 | +43.8% |
| Compact / Slower | 96.743 | 0.639 | — | — | — | 0.013 | -10.2% |
| Balanced / Slower | 96.716 | 0.591 | — | — | — | 0.015 | -0.1% |
| High / Slower | 96.945 | 0.552 | — | — | — | 0.024 | +63.9% |

</details>

<details><summary>fine_default · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 67.454 | 10.373 | 0.264 | 0.166 | 0.068 | 0.811 | +0.0% |
| Compact / Balanced | 58.687 | 14.453 | 0.108 | 0.079 | 0.008 | 0.201 | -75.2% |
| Balanced / Balanced | 66.915 | 5.275 | 0.319 | 0.218 | 0.099 | 0.922 | +13.7% |
| High / Balanced | 78.964 | 0.377 | 0.605 | 0.494 | 0.332 | 2.560 | +215.6% |
| Compact / Faster | 57.245 | 12.336 | 0.101 | 0.070 | 0.009 | 0.153 | -81.2% |
| Balanced / Faster | 67.467 | 8.306 | 0.294 | 0.207 | 0.089 | 0.923 | +13.8% |
| High / Faster | 76.885 | 0.894 | 0.514 | 0.420 | 0.257 | 2.190 | +170.0% |
| Compact / Slower | 58.687 | 14.453 | 0.108 | 0.079 | 0.008 | 0.201 | -75.2% |
| Balanced / Slower | 67.190 | 5.573 | 0.320 | 0.218 | 0.099 | 0.929 | +14.5% |
| High / Slower | 78.964 | 0.377 | 0.605 | 0.494 | 0.332 | 2.560 | +215.6% |

</details>

<details><summary>fine_main10 · libx265</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 58.206 | 0.002 | 0.186 | 0.115 | 0.012 | 0.095 | +0.0% |
| Compact / Balanced | 55.488 | 0.299 | 0.107 | 0.078 | 0.002 | 0.025 | -73.4% |
| Balanced / Balanced | 61.079 | 0.000 | 0.250 | 0.149 | 0.028 | 0.199 | +109.8% |
| High / Balanced | 74.287 | 0.000 | 0.606 | 0.498 | 0.293 | 2.288 | +2308.9% |
| Compact / Faster | 55.103 | 0.269 | 0.109 | 0.077 | 0.002 | 0.024 | -74.2% |
| Balanced / Faster | 58.848 | 0.003 | 0.200 | 0.116 | 0.021 | 0.153 | +61.5% |
| High / Faster | 74.199 | 0.000 | 0.578 | 0.475 | 0.300 | 2.312 | +2333.7% |
| Compact / Slower | 48.273 | 0.074 | 0.000 | 0.000 | -0.000 | 0.009 | -90.4% |
| Balanced / Slower | 62.169 | 0.018 | 0.249 | 0.133 | 0.027 | 0.197 | +107.0% |
| High / Slower | 77.744 | 0.000 | 0.716 | 0.595 | 0.381 | 2.323 | +2345.9% |

</details>

<details><summary>coarse_default · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 68.409 | 6.665 | 0.415 | 0.617 | 0.178 | 0.866 | +0.0% |
| Compact / Balanced | 61.488 | 9.276 | 0.279 | 0.495 | 0.073 | 0.479 | -44.7% |
| Balanced / Balanced | 70.163 | 5.964 | 0.451 | 0.653 | 0.211 | 1.001 | +15.6% |
| High / Balanced | 84.042 | 0.058 | 0.732 | 0.945 | 0.534 | 2.291 | +164.7% |
| Compact / Faster | 59.948 | 9.949 | 0.270 | 0.499 | 0.070 | 0.462 | -46.6% |
| Balanced / Faster | 69.526 | 5.862 | 0.449 | 0.655 | 0.215 | 1.004 | +16.0% |
| High / Faster | 83.245 | 0.116 | 0.706 | 0.921 | 0.508 | 2.220 | +156.5% |
| Compact / Slower | 61.435 | 9.347 | 0.278 | 0.494 | 0.072 | 0.477 | -44.8% |
| Balanced / Slower | 69.677 | 6.292 | 0.457 | 0.652 | 0.219 | 1.005 | +16.1% |
| High / Slower | 84.042 | 0.058 | 0.732 | 0.945 | 0.534 | 2.291 | +164.7% |

</details>

<details><summary>coarse_main10 · libx265</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 68.321 | 0.000 | 0.555 | 0.594 | 0.197 | 0.599 | +0.0% |
| Compact / Balanced | 61.820 | 0.000 | 0.447 | 0.618 | 0.088 | 0.316 | -47.2% |
| Balanced / Balanced | 70.669 | 0.000 | 0.601 | 0.567 | 0.254 | 0.748 | +24.8% |
| High / Balanced | 83.392 | 0.000 | 0.808 | 0.719 | 0.624 | 2.304 | +284.5% |
| Compact / Faster | 60.741 | 0.000 | 0.364 | 0.360 | 0.075 | 0.279 | -53.4% |
| Balanced / Faster | 68.842 | 0.000 | 0.546 | 0.400 | 0.221 | 0.650 | +8.5% |
| High / Faster | 83.587 | 0.000 | 0.803 | 0.616 | 0.633 | 2.308 | +285.2% |
| Compact / Slower | 64.557 | 0.000 | 0.420 | 0.591 | 0.071 | 0.293 | -51.1% |
| Balanced / Slower | 75.794 | 0.000 | 0.721 | 0.623 | 0.369 | 0.838 | +39.8% |
| High / Slower | 88.287 | 0.000 | 0.916 | 0.639 | 0.755 | 2.305 | +284.6% |

</details>

<details><summary>light_default · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 76.059 | 0.307 | 0.021 | 0.016 | 0.000 | 0.017 | +0.0% |
| Compact / Balanced | 74.485 | 0.001 | 0.001 | 0.001 | 0.000 | 0.014 | -17.3% |
| Balanced / Balanced | 76.953 | 0.867 | 0.043 | 0.033 | 0.001 | 0.030 | +74.5% |
| High / Balanced | 80.969 | 6.827 | 0.175 | 0.139 | 0.015 | 0.193 | +1019.8% |
| Compact / Faster | 74.510 | 0.011 | 0.003 | 0.003 | 0.000 | 0.029 | +68.1% |
| Balanced / Faster | 77.335 | 1.068 | 0.046 | 0.036 | 0.001 | 0.049 | +187.1% |
| High / Faster | 79.834 | 4.292 | 0.146 | 0.111 | 0.011 | 0.146 | +745.6% |
| Compact / Slower | 74.485 | 0.001 | 0.001 | 0.001 | 0.000 | 0.014 | -17.3% |
| Balanced / Slower | 76.953 | 0.867 | 0.043 | 0.033 | 0.001 | 0.030 | +74.5% |
| High / Slower | 80.969 | 6.827 | 0.175 | 0.139 | 0.015 | 0.193 | +1019.8% |

</details>

<details><summary>light_main10 · libx265</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 74.474 | 0.000 | 0.000 | 0.000 | 0.000 | 0.009 | +0.0% |
| Compact / Balanced | 74.594 | 0.011 | 0.002 | 0.002 | 0.000 | 0.009 | +0.4% |
| Balanced / Balanced | 74.497 | 0.010 | 0.002 | 0.001 | 0.000 | 0.009 | +1.0% |
| High / Balanced | 83.653 | 0.000 | 0.434 | 0.307 | 0.109 | 0.703 | +7722.7% |
| Compact / Faster | 74.474 | 0.001 | 0.001 | 0.001 | -0.000 | 0.009 | +0.2% |
| Balanced / Faster | 74.844 | 0.012 | 0.004 | 0.004 | 0.000 | 0.009 | +2.7% |
| High / Faster | 82.325 | 0.082 | 0.344 | 0.236 | 0.081 | 0.540 | +5903.0% |
| Compact / Slower | 74.474 | 0.000 | 0.000 | 0.000 | 0.000 | 0.009 | +0.5% |
| Balanced / Slower | 74.474 | 0.000 | 0.000 | 0.000 | 0.000 | 0.009 | +0.0% |
| High / Slower | 84.257 | 0.002 | 0.426 | 0.249 | 0.098 | 0.563 | +6166.8% |

</details>

<details><summary>mixed_default · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 67.480 | 11.678 | 0.257 | 0.161 | 0.064 | 0.794 | +0.0% |
| Compact / Balanced | 59.123 | 20.267 | 0.106 | 0.081 | 0.007 | 0.204 | -74.3% |
| Balanced / Balanced | 67.204 | 9.592 | 0.318 | 0.217 | 0.098 | 0.915 | +15.3% |
| High / Balanced | 79.030 | 0.241 | 0.604 | 0.491 | 0.331 | 2.564 | +223.2% |
| Compact / Faster | 57.421 | 21.794 | 0.100 | 0.073 | 0.008 | 0.155 | -80.4% |
| Balanced / Faster | 68.076 | 10.839 | 0.294 | 0.206 | 0.089 | 0.922 | +16.2% |
| High / Faster | 76.760 | 0.889 | 0.509 | 0.412 | 0.252 | 2.155 | +171.5% |
| Compact / Slower | 59.123 | 20.267 | 0.106 | 0.081 | 0.007 | 0.204 | -74.3% |
| Balanced / Slower | 67.256 | 10.097 | 0.318 | 0.217 | 0.098 | 0.914 | +15.2% |
| High / Slower | 79.030 | 0.241 | 0.604 | 0.491 | 0.331 | 2.564 | +223.2% |

</details>

<details><summary>mixed_main10 · libx265</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 58.117 | 0.002 | 0.185 | 0.116 | 0.012 | 0.097 | +0.0% |
| Compact / Balanced | 55.581 | 0.387 | 0.113 | 0.079 | 0.002 | 0.027 | -72.3% |
| Balanced / Balanced | 60.902 | 0.000 | 0.251 | 0.148 | 0.028 | 0.202 | +107.9% |
| High / Balanced | 74.163 | 0.000 | 0.606 | 0.500 | 0.293 | 2.290 | +2257.8% |
| Compact / Faster | 55.104 | 0.364 | 0.106 | 0.075 | 0.002 | 0.026 | -73.6% |
| Balanced / Faster | 58.779 | 0.002 | 0.197 | 0.117 | 0.021 | 0.156 | +60.5% |
| High / Faster | 74.028 | 0.000 | 0.573 | 0.471 | 0.296 | 2.290 | +2257.9% |
| Compact / Slower | 50.446 | 6.950 | 0.005 | 0.005 | 0.000 | 0.009 | -90.3% |
| Balanced / Slower | 62.154 | 0.021 | 0.246 | 0.128 | 0.028 | 0.198 | +103.8% |
| High / Slower | 77.939 | 0.000 | 0.716 | 0.575 | 0.380 | 2.301 | +2269.4% |

</details>

<details><summary>nocturne_sdr_h264 · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 78.800 | 11.553 | 0.065 | 0.067 | 0.000 | 16.117 | +0.0% |
| Compact / Balanced | 73.656 | 10.170 | 0.065 | 0.066 | 0.000 | 9.645 | -40.2% |
| Balanced / Balanced | 79.946 | 11.750 | 0.066 | 0.068 | 0.000 | 18.586 | +15.3% |
| High / Balanced | 84.571 | 6.233 | 0.100 | 0.085 | 0.008 | 49.475 | +207.0% |
| Compact / Faster | 73.563 | 12.131 | 0.027 | 0.030 | 0.000 | 9.644 | -40.2% |
| Balanced / Faster | 80.517 | 12.531 | 0.049 | 0.054 | 0.000 | 18.379 | +14.0% |
| High / Faster | 84.856 | 6.260 | 0.112 | 0.094 | 0.011 | 48.900 | +203.4% |
| Compact / Slower | 73.384 | 10.030 | 0.067 | 0.067 | 0.001 | 9.680 | -39.9% |
| Balanced / Slower | 79.720 | 11.633 | 0.067 | 0.069 | 0.000 | 18.682 | +15.9% |
| High / Slower | 84.557 | 6.295 | 0.103 | 0.087 | 0.009 | 49.991 | +210.2% |

</details>

<details><summary>nocturne_sdr_hevc · libx265</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 84.951 | 0.039 | 0.164 | 0.125 | 0.008 | 15.645 | +0.0% |
| Compact / Balanced | 83.828 | 0.202 | 0.124 | 0.093 | 0.004 | 9.426 | -39.8% |
| Balanced / Balanced | 85.149 | 0.028 | 0.175 | 0.134 | 0.010 | 17.299 | +10.6% |
| High / Balanced | 86.832 | 0.000 | 0.291 | 0.195 | 0.043 | 47.138 | +201.3% |
| Compact / Faster | 83.483 | 0.281 | 0.111 | 0.068 | 0.004 | 9.405 | -39.9% |
| Balanced / Faster | 84.791 | 0.081 | 0.148 | 0.078 | 0.010 | 17.295 | +10.5% |
| High / Faster | 86.380 | 0.005 | 0.262 | 0.148 | 0.047 | 47.125 | +201.2% |
| Compact / Slower | 85.716 | 0.218 | 0.108 | 0.087 | 0.004 | 9.170 | -41.4% |
| Balanced / Slower | 86.849 | 0.064 | 0.161 | 0.121 | 0.009 | 17.264 | +10.3% |
| High / Slower | 88.380 | 0.000 | 0.317 | 0.191 | 0.052 | 46.993 | +200.4% |

</details>

<details><summary>nocturne_sdr_auto_h264 · h264_videotoolbox</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 82.498 | 12.505 | 0.083 | 0.075 | 0.002 | 15.117 | +0.0% |
| Compact / Balanced | 80.884 | 13.094 | 0.064 | 0.060 | 0.001 | 9.819 | -35.0% |
| Balanced / Balanced | 82.947 | 12.112 | 0.090 | 0.080 | 0.003 | 17.382 | +15.0% |
| High / Balanced | 85.625 | 7.173 | 0.149 | 0.113 | 0.020 | 45.268 | +199.4% |
| Compact / Faster | 80.884 | 13.094 | 0.064 | 0.060 | 0.001 | 9.819 | -35.0% |
| Balanced / Faster | 82.947 | 12.112 | 0.090 | 0.080 | 0.003 | 17.382 | +15.0% |
| High / Faster | 85.625 | 7.173 | 0.149 | 0.113 | 0.020 | 45.268 | +199.4% |
| Compact / Slower | 80.884 | 13.094 | 0.064 | 0.060 | 0.001 | 9.819 | -35.0% |
| Balanced / Slower | 82.947 | 12.112 | 0.090 | 0.080 | 0.003 | 17.382 | +15.0% |
| High / Slower | 85.625 | 7.173 | 0.149 | 0.113 | 0.020 | 45.268 | +199.4% |

</details>

<details><summary>nocturne_sdr_auto_hevc · hevc_videotoolbox</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 81.429 | 0.200 | 0.174 | 0.099 | 0.006 | 15.611 | +0.0% |
| Compact / Balanced | 80.178 | 0.409 | 0.139 | 0.103 | 0.002 | 9.448 | -39.5% |
| Balanced / Balanced | 81.767 | 0.153 | 0.199 | 0.134 | 0.008 | 17.921 | +14.8% |
| High / Balanced | 83.590 | 0.145 | 0.243 | 0.149 | 0.034 | 30.501 | +95.4% |
| Compact / Faster | 80.178 | 0.409 | 0.139 | 0.103 | 0.002 | 9.448 | -39.5% |
| Balanced / Faster | 81.767 | 0.153 | 0.199 | 0.134 | 0.008 | 17.921 | +14.8% |
| High / Faster | 83.590 | 0.145 | 0.243 | 0.149 | 0.034 | 30.501 | +95.4% |
| Compact / Slower | 80.178 | 0.409 | 0.139 | 0.103 | 0.002 | 9.448 | -39.5% |
| Balanced / Slower | 81.767 | 0.153 | 0.199 | 0.134 | 0.008 | 17.921 | +14.8% |
| High / Slower | 83.590 | 0.145 | 0.243 | 0.149 | 0.034 | 30.501 | +95.4% |

</details>

<details><summary>wall · libx265</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | — | 0.003 | 0.239 | 0.172 | 0.020 | 14.233 | +0.0% |
| Compact / Balanced | — | 0.191 | 0.145 | 0.108 | 0.005 | 6.648 | -53.3% |
| Balanced / Balanced | — | 0.001 | 0.232 | 0.166 | 0.020 | 17.214 | +20.9% |
| High / Balanced | — | 0.000 | 0.355 | 0.216 | 0.069 | 47.211 | +231.7% |
| Compact / Faster | — | 0.290 | 0.113 | 0.076 | 0.004 | 5.643 | -60.4% |
| Balanced / Faster | — | 0.001 | 0.208 | 0.109 | 0.023 | 16.335 | +14.8% |
| High / Faster | — | 0.004 | 0.311 | 0.163 | 0.071 | 47.169 | +231.4% |
| Compact / Slower | — | 0.733 | 0.051 | 0.054 | 0.000 | 4.511 | -68.3% |
| Balanced / Slower | — | 0.089 | 0.192 | 0.136 | 0.013 | 17.273 | +21.4% |
| High / Slower | — | 0.000 | 0.374 | 0.216 | 0.072 | 47.003 | +230.2% |

</details>

<details><summary>johnny · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 92.287 | 11.577 | — | — | — | 0.288 | +0.0% |
| Compact / Balanced | 89.001 | 11.564 | — | — | — | 0.177 | -38.5% |
| Balanced / Balanced | 93.284 | 11.644 | — | — | — | 0.349 | +21.4% |
| High / Balanced | 94.588 | 11.270 | — | — | — | 0.578 | +100.6% |
| Compact / Faster | 88.388 | 11.583 | — | — | — | 0.178 | -38.2% |
| Balanced / Faster | 92.688 | 11.774 | — | — | — | 0.333 | +15.7% |
| High / Faster | 94.307 | 11.753 | — | — | — | 0.520 | +80.7% |
| Compact / Slower | 89.089 | 11.510 | — | — | — | 0.174 | -39.7% |
| Balanced / Slower | 93.168 | 11.581 | — | — | — | 0.337 | +17.0% |
| High / Slower | 94.655 | 11.198 | — | — | — | 0.567 | +96.9% |

</details>

<details><summary>westwindeasy · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 92.950 | 0.935 | — | — | — | 0.872 | +0.0% |
| Compact / Balanced | 82.528 | 0.993 | — | — | — | 0.521 | -40.3% |
| Balanced / Balanced | 95.135 | 0.947 | — | — | — | 1.001 | +14.7% |
| High / Balanced | 99.910 | 0.709 | — | — | — | 2.606 | +198.8% |
| Compact / Faster | 82.108 | 1.513 | — | — | — | 0.522 | -40.2% |
| Balanced / Faster | 94.607 | 1.398 | — | — | — | 1.004 | +15.1% |
| High / Faster | 99.901 | 1.072 | — | — | — | 2.609 | +199.0% |
| Compact / Slower | 82.553 | 0.950 | — | — | — | 0.523 | -40.1% |
| Balanced / Slower | 95.479 | 0.896 | — | — | — | 0.999 | +14.5% |
| High / Slower | 99.913 | 0.625 | — | — | — | 2.613 | +199.6% |

</details>

<details><summary>drivingpov · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 87.606 | 0.911 | — | — | — | 0.858 | +0.0% |
| Compact / Balanced | 80.377 | 1.706 | — | — | — | 0.517 | -39.7% |
| Balanced / Balanced | 89.166 | 0.757 | — | — | — | 0.987 | +15.1% |
| High / Balanced | 96.080 | 0.155 | — | — | — | 2.329 | +171.4% |
| Compact / Faster | 79.895 | 2.936 | — | — | — | 0.521 | -39.2% |
| Balanced / Faster | 88.442 | 1.874 | — | — | — | 0.993 | +15.8% |
| High / Faster | 95.559 | 0.352 | — | — | — | 2.205 | +157.0% |
| Compact / Slower | 80.460 | 1.695 | — | — | — | 0.518 | -39.7% |
| Balanced / Slower | 89.108 | 0.609 | — | — | — | 0.984 | +14.7% |
| High / Slower | 96.149 | 0.096 | — | — | — | 2.311 | +169.3% |

</details>

<details><summary>glasshalf · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 97.310 | 12.586 | — | — | — | 0.938 | +0.0% |
| Compact / Balanced | 95.706 | 12.833 | — | — | — | 0.693 | -26.2% |
| Balanced / Balanced | 97.641 | 12.256 | — | — | — | 1.035 | +10.3% |
| High / Balanced | 98.118 | 11.554 | — | — | — | 1.258 | +34.1% |
| Compact / Faster | 95.390 | 13.217 | — | — | — | 0.672 | -28.3% |
| Balanced / Faster | 97.583 | 13.133 | — | — | — | 1.011 | +7.8% |
| High / Faster | 98.083 | 11.812 | — | — | — | 1.226 | +30.7% |
| Compact / Slower | 95.732 | 12.897 | — | — | — | 0.688 | -26.7% |
| Balanced / Slower | 97.690 | 12.260 | — | — | — | 1.028 | +9.6% |
| High / Slower | 98.126 | 11.554 | — | — | — | 1.248 | +33.1% |

</details>

<details><summary>life · libx264</summary>

| Quality / Speed | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 92.672 | 2.075 | — | — | — | 1.511 | +0.0% |
| Compact / Balanced | 86.151 | 2.262 | — | — | — | 0.909 | -39.9% |
| Balanced / Balanced | 93.922 | 2.069 | — | — | — | 1.743 | +15.3% |
| High / Balanced | 97.675 | 1.537 | — | — | — | 3.334 | +120.7% |
| Compact / Faster | 85.931 | 2.808 | — | — | — | 0.911 | -39.7% |
| Balanced / Faster | 93.578 | 2.397 | — | — | — | 1.750 | +15.9% |
| High / Faster | 97.369 | 2.050 | — | — | — | 3.224 | +113.4% |
| Compact / Slower | 86.776 | 2.247 | — | — | — | 0.907 | -40.0% |
| Balanced / Slower | 94.370 | 2.022 | — | — | — | 1.744 | +15.4% |
| High / Slower | 97.808 | 1.543 | — | — | — | 3.238 | +114.4% |

</details>
