# Standard proxy benchmarks

These measurements predate the [95% source limit and expanded standard suite](SOURCE-BUDGETS.md).

All 24 standard cases at each setting, including the original encoder defaults. Each case contributes equally to each available metric. VMAF uses 23 SDR cases, full-reference CAMBI uses all 24, and the three grain columns use the 13 annotated cases. Strength measures texture amplitude, Fine measures high-frequency amplitude and Gain measures projection onto source grain. Values closer to 1 are better for all three. File size sums actual MP4 bytes in decimal MB.

## Findings

**Balanced** improved all three suite averages and used 15.5% more storage than the pre-PR settings. The increases by encoder ranged from 14.8% to 16.3%. **High** used 2.90 times the original storage. Compact saved about 42%.

The suite averages improved from Compact to Balanced to High on all five quality measures. High improved VMAF on 21 of 23 scored cases, reduced added banding on 21 of 24 and improved all three texture measurements on all 13 annotated cases compared with Balanced.

The largest regression was on the light synthetic H.264 sample. High increased CAMBI from 0.87 to 6.83 even as VMAF rose from 76.95 to 80.97. VMAF dropped 0.10 points on the radial H.264 gradient. See [calibration](CALIBRATION.md) for the alternatives tested.

The same source hashes, frame counts, models and actual encoders were verified for each matched case. No hardware fallback occurred. Each VideoToolbox codec has one standard case, the same 4K SDR clip. VideoToolbox handles speed automatically. The PQ clip has no HDR VMAF score. Treat the SDR mean across HD and 4K models as a summary of this fixed suite. Different clip durations affect the byte totals. A single run per setting cannot establish the significance of small differences.

## All encoders

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 83.283 | 5.707 | 0.201 | 0.179 | 0.044 | 84.628 | +0.0% |
| Compact | 80.029 | 6.453 | 0.131 | 0.143 | 0.015 | 49.197 | -41.9% |
| Balanced | 84.065 | 5.189 | 0.231 | 0.198 | 0.058 | 97.717 | +15.5% |
| High | 89.218 | 3.868 | 0.439 | 0.373 | 0.208 | 245.127 | +189.7% |

## libx264 · 13 cases

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 85.895 | 9.376 | 0.204 | 0.205 | 0.062 | 23.187 | +0.0% |
| Compact | 81.309 | 10.504 | 0.112 | 0.144 | 0.018 | 13.444 | -42.0% |
| Balanced | 86.600 | 8.497 | 0.240 | 0.238 | 0.082 | 26.708 | +15.2% |
| High | 91.488 | 6.503 | 0.443 | 0.431 | 0.244 | 67.372 | +190.6% |

## libx265 · 9 cases

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 79.368 | 0.265 | 0.221 | 0.187 | 0.042 | 30.714 | +0.0% |
| Compact | 77.823 | 0.537 | 0.156 | 0.163 | 0.017 | 16.486 | -46.3% |
| Balanced | 80.372 | 0.202 | 0.252 | 0.194 | 0.057 | 35.706 | +16.3% |
| High | 86.680 | 0.110 | 0.517 | 0.406 | 0.238 | 101.986 | +232.1% |

## h264_videotoolbox · 1 case

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 82.498 | 12.505 | 0.083 | 0.075 | 0.002 | 15.117 | +0.0% |
| Compact | 80.884 | 13.094 | 0.064 | 0.060 | 0.001 | 9.819 | -35.0% |
| Balanced | 82.947 | 12.112 | 0.090 | 0.080 | 0.003 | 17.382 | +15.0% |
| High | 85.625 | 7.173 | 0.149 | 0.113 | 0.020 | 45.268 | +199.4% |

## hevc_videotoolbox · 1 case

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 81.429 | 0.200 | 0.174 | 0.099 | 0.006 | 15.611 | +0.0% |
| Compact | 80.178 | 0.409 | 0.139 | 0.103 | 0.002 | 9.448 | -39.5% |
| Balanced | 81.767 | 0.153 | 0.199 | 0.134 | 0.008 | 17.921 | +14.8% |
| High | 83.590 | 0.145 | 0.243 | 0.149 | 0.034 | 30.501 | +95.4% |

## Case comparisons

Expand each case for all three quality levels. A dash indicates a metric that the standard suite does not measure for this case.

<details><summary>linear_default · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 100.000 | 17.465 | — | — | — | 0.007 | +0.0% |
| Compact | 100.000 | 17.417 | — | — | — | 0.005 | -23.9% |
| Balanced | 100.000 | 17.836 | — | — | — | 0.008 | +10.7% |
| High | 100.000 | 17.451 | — | — | — | 0.008 | +20.6% |

</details>

<details><summary>linear_main10 · libx265</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 97.551 | 1.157 | — | — | — | 0.009 | +0.0% |
| Compact | 97.895 | 2.466 | — | — | — | 0.009 | +1.7% |
| Balanced | 97.417 | 0.609 | — | — | — | 0.009 | +3.7% |
| High | 97.449 | 0.091 | — | — | — | 0.010 | +7.5% |

</details>

<details><summary>radial_default · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 97.647 | 17.907 | — | — | — | 0.023 | +0.0% |
| Compact | 97.812 | 17.836 | — | — | — | 0.012 | -45.3% |
| Balanced | 97.473 | 13.659 | — | — | — | 0.031 | +36.1% |
| High | 97.372 | 10.240 | — | — | — | 0.047 | +106.7% |

</details>

<details><summary>radial_main10 · libx265</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 96.492 | 0.734 | — | — | — | 0.011 | +0.0% |
| Compact | 96.458 | 0.826 | — | — | — | 0.011 | -6.0% |
| Balanced | 96.481 | 0.718 | — | — | — | 0.012 | +2.7% |
| High | 96.784 | 0.373 | — | — | — | 0.020 | +78.5% |

</details>

<details><summary>moving_default · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 97.961 | 17.850 | — | — | — | 0.085 | +0.0% |
| Compact | 98.006 | 17.771 | — | — | — | 0.066 | -22.4% |
| Balanced | 98.000 | 17.846 | — | — | — | 0.100 | +17.2% |
| High | 98.024 | 17.882 | — | — | — | 0.128 | +49.9% |

</details>

<details><summary>moving_main10 · libx265</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 96.834 | 0.445 | — | — | — | 0.015 | +0.0% |
| Compact | 96.918 | 0.449 | — | — | — | 0.014 | -1.7% |
| Balanced | 96.784 | 0.449 | — | — | — | 0.015 | +2.4% |
| High | 96.884 | 0.524 | — | — | — | 0.022 | +48.8% |

</details>

<details><summary>fine_default · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 67.454 | 10.373 | 0.264 | 0.166 | 0.068 | 0.811 | +0.0% |
| Compact | 58.687 | 14.453 | 0.108 | 0.079 | 0.008 | 0.201 | -75.2% |
| Balanced | 66.915 | 5.275 | 0.319 | 0.218 | 0.099 | 0.922 | +13.7% |
| High | 78.964 | 0.377 | 0.605 | 0.494 | 0.332 | 2.560 | +215.6% |

</details>

<details><summary>fine_main10 · libx265</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 58.206 | 0.002 | 0.186 | 0.115 | 0.012 | 0.095 | +0.0% |
| Compact | 55.488 | 0.299 | 0.107 | 0.078 | 0.002 | 0.025 | -73.4% |
| Balanced | 61.079 | 0.000 | 0.250 | 0.149 | 0.028 | 0.199 | +109.8% |
| High | 74.287 | 0.000 | 0.606 | 0.498 | 0.293 | 2.288 | +2308.9% |

</details>

<details><summary>coarse_default · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 68.409 | 6.665 | 0.415 | 0.617 | 0.178 | 0.866 | +0.0% |
| Compact | 61.488 | 9.276 | 0.279 | 0.495 | 0.073 | 0.479 | -44.7% |
| Balanced | 70.163 | 5.964 | 0.451 | 0.653 | 0.211 | 1.001 | +15.6% |
| High | 84.042 | 0.058 | 0.732 | 0.945 | 0.534 | 2.291 | +164.7% |

</details>

<details><summary>coarse_main10 · libx265</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 68.321 | 0.000 | 0.555 | 0.594 | 0.197 | 0.599 | +0.0% |
| Compact | 61.820 | 0.000 | 0.447 | 0.618 | 0.088 | 0.316 | -47.2% |
| Balanced | 70.669 | 0.000 | 0.601 | 0.567 | 0.254 | 0.748 | +24.8% |
| High | 83.392 | 0.000 | 0.808 | 0.719 | 0.624 | 2.304 | +284.5% |

</details>

<details><summary>light_default · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 76.059 | 0.307 | 0.021 | 0.016 | 0.000 | 0.017 | +0.0% |
| Compact | 74.485 | 0.001 | 0.001 | 0.001 | 0.000 | 0.014 | -17.3% |
| Balanced | 76.953 | 0.867 | 0.043 | 0.033 | 0.001 | 0.030 | +74.5% |
| High | 80.969 | 6.827 | 0.175 | 0.139 | 0.015 | 0.193 | +1019.8% |

</details>

<details><summary>light_main10 · libx265</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 74.474 | 0.000 | 0.000 | 0.000 | 0.000 | 0.009 | +0.0% |
| Compact | 74.594 | 0.011 | 0.002 | 0.002 | 0.000 | 0.009 | +0.4% |
| Balanced | 74.497 | 0.010 | 0.002 | 0.001 | 0.000 | 0.009 | +1.0% |
| High | 83.653 | 0.000 | 0.434 | 0.307 | 0.109 | 0.703 | +7722.7% |

</details>

<details><summary>mixed_default · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 67.480 | 11.678 | 0.257 | 0.161 | 0.064 | 0.794 | +0.0% |
| Compact | 59.123 | 20.267 | 0.106 | 0.081 | 0.007 | 0.204 | -74.3% |
| Balanced | 67.204 | 9.592 | 0.318 | 0.217 | 0.098 | 0.915 | +15.3% |
| High | 79.030 | 0.241 | 0.604 | 0.491 | 0.331 | 2.564 | +223.2% |

</details>

<details><summary>mixed_main10 · libx265</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 58.117 | 0.002 | 0.185 | 0.116 | 0.012 | 0.097 | +0.0% |
| Compact | 55.581 | 0.387 | 0.113 | 0.079 | 0.002 | 0.027 | -72.3% |
| Balanced | 60.902 | 0.000 | 0.251 | 0.148 | 0.028 | 0.202 | +107.9% |
| High | 74.163 | 0.000 | 0.606 | 0.500 | 0.293 | 2.290 | +2257.8% |

</details>

<details><summary>nocturne_sdr_h264 · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 78.800 | 11.553 | 0.065 | 0.067 | 0.000 | 16.117 | +0.0% |
| Compact | 73.656 | 10.170 | 0.065 | 0.066 | 0.000 | 9.645 | -40.2% |
| Balanced | 79.946 | 11.750 | 0.066 | 0.068 | 0.000 | 18.586 | +15.3% |
| High | 84.571 | 6.233 | 0.100 | 0.085 | 0.008 | 49.475 | +207.0% |

</details>

<details><summary>nocturne_sdr_hevc · libx265</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 84.951 | 0.039 | 0.164 | 0.125 | 0.008 | 15.645 | +0.0% |
| Compact | 83.828 | 0.202 | 0.124 | 0.093 | 0.004 | 9.426 | -39.8% |
| Balanced | 85.149 | 0.028 | 0.175 | 0.134 | 0.010 | 17.299 | +10.6% |
| High | 86.832 | 0.000 | 0.291 | 0.195 | 0.043 | 47.138 | +201.3% |

</details>

<details><summary>nocturne_sdr_auto_h264 · h264_videotoolbox</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 82.498 | 12.505 | 0.083 | 0.075 | 0.002 | 15.117 | +0.0% |
| Compact | 80.884 | 13.094 | 0.064 | 0.060 | 0.001 | 9.819 | -35.0% |
| Balanced | 82.947 | 12.112 | 0.090 | 0.080 | 0.003 | 17.382 | +15.0% |
| High | 85.625 | 7.173 | 0.149 | 0.113 | 0.020 | 45.268 | +199.4% |

</details>

<details><summary>nocturne_sdr_auto_hevc · hevc_videotoolbox</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 81.429 | 0.200 | 0.174 | 0.099 | 0.006 | 15.611 | +0.0% |
| Compact | 80.178 | 0.409 | 0.139 | 0.103 | 0.002 | 9.448 | -39.5% |
| Balanced | 81.767 | 0.153 | 0.199 | 0.134 | 0.008 | 17.921 | +14.8% |
| High | 83.590 | 0.145 | 0.243 | 0.149 | 0.034 | 30.501 | +95.4% |

</details>

<details><summary>wall · libx265</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | — | 0.003 | 0.239 | 0.172 | 0.020 | 14.233 | +0.0% |
| Compact | — | 0.191 | 0.145 | 0.108 | 0.005 | 6.648 | -53.3% |
| Balanced | — | 0.001 | 0.232 | 0.166 | 0.020 | 17.214 | +20.9% |
| High | — | 0.000 | 0.355 | 0.216 | 0.069 | 47.211 | +231.7% |

</details>

<details><summary>johnny · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 92.287 | 11.577 | — | — | — | 0.288 | +0.0% |
| Compact | 89.001 | 11.564 | — | — | — | 0.177 | -38.5% |
| Balanced | 93.284 | 11.644 | — | — | — | 0.349 | +21.4% |
| High | 94.588 | 11.270 | — | — | — | 0.578 | +100.6% |

</details>

<details><summary>westwindeasy · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 92.950 | 0.935 | — | — | — | 0.872 | +0.0% |
| Compact | 82.528 | 0.993 | — | — | — | 0.521 | -40.3% |
| Balanced | 95.135 | 0.947 | — | — | — | 1.001 | +14.7% |
| High | 99.910 | 0.709 | — | — | — | 2.606 | +198.8% |

</details>

<details><summary>drivingpov · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 87.606 | 0.911 | — | — | — | 0.858 | +0.0% |
| Compact | 80.377 | 1.706 | — | — | — | 0.517 | -39.7% |
| Balanced | 89.166 | 0.757 | — | — | — | 0.987 | +15.1% |
| High | 96.080 | 0.155 | — | — | — | 2.329 | +171.4% |

</details>

<details><summary>glasshalf · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 97.310 | 12.586 | — | — | — | 0.938 | +0.0% |
| Compact | 95.706 | 12.833 | — | — | — | 0.693 | -26.2% |
| Balanced | 97.641 | 12.256 | — | — | — | 1.035 | +10.3% |
| High | 98.118 | 11.554 | — | — | — | 1.258 | +34.1% |

</details>

<details><summary>life · libx264</summary>

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
|---|---:|---:|---:|---:|---:|---:|---:|
| Pre-PR | 92.672 | 2.075 | — | — | — | 1.511 | +0.0% |
| Compact | 86.151 | 2.262 | — | — | — | 0.909 | -39.9% |
| Balanced | 93.922 | 2.069 | — | — | — | 1.743 | +15.3% |
| High | 97.675 | 1.537 | — | — | — | 3.334 | +120.7% |

</details>
