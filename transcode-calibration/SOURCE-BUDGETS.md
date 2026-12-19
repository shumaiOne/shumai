# Proxy bitrate and review quality

The Compact figures below predate the [updated Compact budgets](COMPACT.md).

Shumai starts with a budget for the output resolution, encoder and quality. Below 24 fps it reduces that budget. If the source video bitrate is known, Shumai takes the smaller of the adjusted budget and 95% of the source video bitrate, subject to the existing 50 or 100 kbps safety minimum. The same rule applies to web downloads and camera originals. Encoders use this budget differently. VideoToolbox targets an average and x264 uses a rate limit with quality-based encoding. Audio, container overhead and encoder variation can take a file above the original size.

For Apple H.264 at 1080p and at least 24 fps, Compact now targets 4.2 Mbps instead of 2.925. Other encoders and resolutions retain their calibrated presets. With a 5 Mbps source, the resulting budgets are 4.2, 4.75 and 4.75 Mbps. At 4K all three budgets for that source converge at 4.75 Mbps. The high-bitrate 4K Nocturne clips stay below the source limit at every setting.

## Standard suite

The original 24 cases allow a direct comparison with the [pre-PR baseline](STANDARD.md). Balanced used 15.5% more storage and improved all five average quality measures. High improved those averages further, at about 2.9 times the original storage. Individual clips can still regress.

| Original 24 | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB |
|---|---:|---:|---:|---:|---:|---:|
| Pre-PR | 83.283 | 5.707 | 0.201 | 0.179 | 0.044 | 84.628 |
| Compact | 80.023 | 6.454 | 0.131 | 0.143 | 0.015 | 49.160 |
| Balanced | 84.059 | 5.211 | 0.230 | 0.197 | 0.058 | 97.715 |
| High | 89.210 | 3.868 | 0.439 | 0.373 | 0.208 | 244.903 |

The expanded suite adds two web clips, each encoded with x264 and Apple VideoToolbox. These cases have no pre-PR baseline.

| All 28 | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB |
|---|---:|---:|---:|---:|---:|---:|
| Compact | 79.280 | 5.663 | 0.131 | 0.143 | 0.015 | 105.462 |
| Balanced | 84.210 | 4.601 | 0.230 | 0.197 | 0.058 | 173.111 |
| High | 88.758 | 3.430 | 0.439 | 0.373 | 0.208 | 325.580 |

Each scored case has equal weight. VMAF covers 27 SDR cases (23 originally), full-reference CAMBI covers all cases and grain covers 13 annotated cases. Strength measures texture amplitude, Fine measures high-frequency amplitude and Gain measures projection onto source grain. The reference is 1 for each. MB sums actual MP4 bytes in decimal units.

We matched input hashes, frames, models and actual encoders across presets on Mac. No hardware fallback occurred. High reuses the 22 original cases whose settings were unaffected by the new source cap. Both linear gradient encodes and the four web cases were run with the final cap. Results are single runs. See the [benchmark instructions](README.md) for local media requirements.

### Full web clips

| Source | Encoder | Quality | Budget Mbps | VMAF ↑ | CAMBI ↓ | MB |
|---|---|---|---:|---:|---:|---:|
| test1 | Apple | Compact | 4.200 | 70.378 | 0.684 | 32.161 |
| test1 | Apple | Balanced | 4.607 | 73.428 | 0.676 | 35.044 |
| test1 | Apple | High | 4.607 | 73.428 | 0.676 | 35.044 |
| test1 | x264 | Compact | 2.700 | 54.475 | 0.335 | 19.749 |
| test1 | x264 | Balanced | 4.607 | 72.229 | 0.292 | 32.546 |
| test1 | x264 | High | 4.607 | 72.438 | 0.293 | 33.377 |
| test2 | Apple | Compact | 1.625 | 86.489 | 1.556 | 2.207 |
| test2 | Apple | Balanced | 2.875 | 96.183 | 1.679 | 3.782 |
| test2 | Apple | High | 4.899 | 99.154 | 1.583 | 6.326 |
| test2 | x264 | Compact | 1.500 | 88.682 | 1.077 | 2.185 |
| test2 | x264 | Balanced | 2.875 | 98.469 | 1.113 | 4.024 |
| test2 | x264 | High | 4.899 | 99.607 | 0.659 | 5.930 |

On test1, Balanced and High hit the same source limit. VideoToolbox delivered identical scores and sizes. The x264 quality setting still varies under the shared limit.

## Why 4.2 Mbps for Compact

Two one-minute 1080p excerpts of test1 were encoded at three targets. Production Compact reproduced the 4.2 Mbps trial on both. The middle excerpt starts at 11:19.345 (44.38 MB, 5.775 Mbps video) and the late excerpt at 21:29.255 (37.44 MB, 4.849 Mbps video). The earlier late trial was limited to 60% of source during screening.

| Excerpt | Target Mbps | VMAF ↑ | CAMBI ↓ | MB |
|---|---:|---:|---:|---:|
| Middle | 2.925 | 63.74 | 0.800 | 23.07 |
| Middle | 4.200 | 75.50 | 0.667 | 32.69 |
| Middle | 4.500 | 77.73 | 0.601 | 34.94 |
| Late | 2.909 | 51.92 | 0.514 | 23.45 |
| Late | 4.200 | 67.54 | 0.753 | 32.16 |
| Late | 4.500 | 69.89 | 0.722 | 34.30 |

4.2 Mbps recovers most of the VMAF gain observed at 4.5 Mbps and leaves a 19% gap to the unrestricted Balanced target of 5.175 Mbps. The late excerpt shows a trade-off in banding. A bitrate floor cannot guarantee visual quality.

## Why leave 5% headroom

The four inputs were the two excerpts above, test2 (720p, 10 seconds, 6.62 MB, 5.157 Mbps video) and a 4K60 VP9 PQ WebM excerpt starting at 128.095 seconds (217.61 MB, 29.011 Mbps video). Each percentage sets a video budget relative to the measured source video bitrate. These screening runs isolate the budget using H.264 VideoToolbox or x264 fast CRF 20. They can exceed normal preset limits. Each row gives the mean score across four clips and total output MB per encoder.

| Source share | Apple VMAF ↑ | Apple CAMBI ↓ | Apple MB | x264 VMAF ↑ | x264 CAMBI ↓ | x264 MB |
|---|---:|---:|---:|---:|---:|---:|
| 60% | 77.18 | 0.798 | 185.09 | 78.82 | 0.416 | 185.90 |
| 70% | 80.88 | 0.781 | 214.65 | 81.57 | 0.376 | 211.20 |
| 80% | 83.60 | 0.754 | 244.81 | 83.85 | 0.328 | 232.40 |
| 85% | 84.72 | 0.771 | 259.94 | 84.87 | 0.309 | 241.97 |
| 90% | 85.67 | 0.757 | 274.97 | 85.83 | 0.303 | 250.40 |
| 95% | 86.54 | 0.735 | 290.02 | — | — | — |
| 100% | 87.39 | 0.735 | 304.93 | 87.50 | 0.295 | 266.47 |
| 110% | 89.01 | 0.713 | 335.39 | 89.03 | 0.282 | 281.20 |
| 120% | 90.38 | 0.680 | 365.47 | 90.33 | 0.276 | 295.47 |

The 95% follow-up on Apple gave up 0.85 VMAF versus 100% for about 5% less storage. The WebM alone produced 260.42 MB at 120%, 216.99 MB at 100% and 206.29 MB at 95%. VMAF fell from 95.34 to 94.34 to 94.07 and CAMBI rose from 0.066 to 0.090 to 0.093. The production High replay also produced 206.29 MB at 27.56 Mbps target. HEVC VideoToolbox reached its 24 Mbps budget before the source limit, producing 180.65 MB with zero added CAMBI. No HDR VMAF model was used.

For these screening tables, every minute was encoded in full and scored in eight evenly spaced 30-frame windows. All 240 frames of test2 were scored. The H.264 PQ comparison uses a matching tone-mapped SDR reference. Unannotated web clips have no grain score. The standard tables above score full clips.

As a cross-check, we compressed DrivingPOV, Nocturne wall HD and synthetic mixed with x264 medium at 1.9, 3.2 and 1.7 Mbps respectively, then re-encoded them at eight source shares. Raising the share from 60% to 100% improved mean VMAF from 70.44 to 76.21 on Apple and 80.00 to 85.40 on x264. Mean CAMBI dropped from 4.50 to 3.37 and 1.69 to 1.33 respectively. These derivatives are excluded from the standard totals.
