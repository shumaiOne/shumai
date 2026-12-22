# Compact review quality

See the [current budgets by resolution](CALIBRATION.md#compact-video-budgets-in-mbps). The source limit still applies. These numbers describe video budgets. Actual bitrate depends on the encoder and clip.

## Standard suite on Mac

Compact improved all five suite averages. It used 21.9% more storage than the previous Compact settings and 25.7% less than Balanced.

| All 28 cases | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Previous Compact | 79.280 | 5.663 | 0.131 | 0.143 | 0.015 | 105.462 |
| Compact | 81.476 | 5.587 | 0.155 | 0.153 | 0.024 | 128.587 |
| Balanced | 84.210 | 4.601 | 0.230 | 0.197 | 0.058 | 173.111 |
| High | 88.758 | 3.430 | 0.439 | 0.373 | 0.208 | 325.580 |

On the original 24 cases, Compact scored 81.554 VMAF, 6.358 CAMBI and 0.155 grain strength in 62.653 MB. The [pre-PR baseline](STANDARD.md) scored 83.283, 5.707 and 0.201 in 84.628 MB.

| Compact by encoder | Cases | VMAF ↑ | CAMBI ↓ | Strength | MB |
| --- | ---: | ---: | ---: | ---: | ---: |
| x264 | 15 | 80.001 → 83.089 | 9.199 → 9.224 | 0.112 → 0.124 | 35.379 → 49.249 |
| x265 | 9 | 77.827 → 78.746 | 0.537 → 0.294 | 0.156 → 0.194 | 16.448 → 21.464 |
| Apple H.264 | 3 | 79.250 → 81.031 | 5.111 → 5.034 | 0.064 → 0.080 | 44.187 → 47.443 |
| Apple HEVC | 1 | 80.178 → 80.459 | 0.409 → 0.322 | 0.139 → 0.142 | 9.448 → 10.431 |

Arrows compare previous and new Compact. The case mix differs across encoders. Mean CAMBI worsened slightly for x264 and fine grain amplitude on the single Apple HEVC case fell from 0.103 to 0.091.

The previous Compact results, Balanced and High come from the [source limit comparison](SOURCE-BUDGETS.md). We compared 28 cases per setting with matching input hashes, frames, dimensions, models and actual encoders. There was no hardware fallback. The first eight software HEVC cases were replayed with the final named preset after selecting CRF 25. We checked all nine x265 FFmpeg commands against the CRF 25 trials, excluding the output paths.

VMAF averages 27 SDR cases, full-reference CAMBI covers all 28 cases and grain covers 13 annotated cases. Strength measures texture amplitude, Fine measures high-frequency amplitude and Gain measures projection onto source grain. Each has a reference value of 1. MB totals actual MP4 bytes in decimal units. Each case contributes equally to each available score. A single run per setting cannot establish the significance of small differences.

### Web clips

| Compact H.264 | Actual video Mbps | VMAF ↑ | CAMBI ↓ | MP4 MB |
| --- | ---: | ---: | ---: | ---: |
| test1 1080p60 x264 | 2.493 → 3.629 | 54.475 → 68.294 | 0.335 → 0.314 | 19.749 → 28.271 |
| test1 1080p60 Apple | 4.147 → 4.147 | 70.378 → 70.378 | 0.684 → 0.684 | 32.161 → 32.161 |
| test2 720p24 x264 | 1.614 → 2.125 | 88.682 → 94.561 | 1.077 → 1.200 | 2.185 → 2.824 |
| test2 720p24 Apple | 1.632 → 2.010 | 86.489 → 90.896 | 1.556 → 1.637 | 2.207 → 2.680 |

Both 1080p encoders now have a 4.2 Mbps budget. x264 uses a capped quality setting and Apple targets an average. On test2 both encoders gained VMAF with slightly more banding.

### How we selected the software settings

We tested 180 frames starting three seconds into each clip, using lossless FFV1 intermediates. The 1080p H.264 sample used test1. The 720p H.264 sample used test2. HEVC and 1440p tests used resized 10-bit Nocturne SDR. The short trials isolate settings and can overshoot their requested rates. They are excluded from the standard suite.

| Sample | Encoder | Old → new Mbps | Old → new VMAF ↑ | Old → new CAMBI ↓ |
| --- | --- | --- | --- | --- |
| 720p | x264 | 1.5 → 2 | 88.90 → 94.55 | 1.024 → 1.150 |
| 1080p | x264 | 2.7 → 4.2 | 38.13 → 57.34 | 1.002 → 0.839 |
| 1080p | x265 | 2.7 → 3.2 | 78.42 → 81.34 | 0.512 → 0.081 |
| 1080p | Apple HEVC | 2.7 → 3.2 | 79.00 → 79.09 | 0.294 → 0.273 |
| 1440p | x264 | 4.8 → 6.5 | 67.97 → 71.43 | 12.692 → 12.222 |
| 1440p | Apple H.264 | 5.2 → 6.5 | 74.02 → 74.89 | 10.785 → 9.915 |
| 1440p | x265 | 4.8 → 5 | 74.72 → 76.62 | 0.267 → 0.148 |
| 1440p | Apple HEVC | 4.8 → 5 | 74.53 → 74.72 | 0.334 → 0.321 |

- x264 stays at CRF 26. CRF 24 scored 57.31 at 1080p and 71.12 at 1440p with the new limits. On 4K SDR Nocturne the higher limit improved VMAF from 73.66 to 77.40, but CAMBI rose from 10.17 to 11.28 and grain strength slipped from 0.065 to 0.062.
- x265 moves from CRF 27 to 25. At the new budgets CRF 27 scored 78.55 at 1080p and 74.82 at 1440p. Across nine standard HEVC software cases, the selected settings used 21.46 MB versus 16.45 MB previously and 35.73 MB for Balanced.

## Intel results and limits

No new Intel encodes were run. We matched archived clips by source hash within each encoder. The H.264 screening results cover 720p and 1080p. Increasing the budget from 60% to 100% of the resolution reference improved VMAF on every matched H.264 clip.

| Encoder | Cases | Reference share | VMAF ↑ | CAMBI ↓ | Grain strength |
| --- | ---: | --- | ---: | ---: | ---: |
| H.264 QSV | 6 | 60% → 80% → 100% | 61.31 → 65.53 → 68.02 | 5.124 → 3.400 → 3.111 | 0.171 → 0.223 → 0.258 |
| H.264 VA-API | 5 | 60% → 100% | 58.63 → 66.12 | 6.699 → 3.497 | 0.234 → 0.318 |
| HEVC VA-API | 3 | 60% → 100% | 52.97 → 57.32 | 0.435 → 0.411 | 0.242 → 0.350 |

The new H.264 maxima of 2 and 4.2 Mbps fall within that range. The 1080p HEVC VA-API maximum rises to 3.2 Mbps based on limited evidence, including one 1080p case. These Intel changes need hardware verification. The VBR targets are lower than the maxima, about 2.90 Mbps for a 4.2 Mbps maximum. QSV HEVC already exceeds the proposed budgets, so it retains its previous settings. Intel 1440p and 4K settings are unchanged. See the subsequent [NVIDIA NVENC results](NVENC.md).
