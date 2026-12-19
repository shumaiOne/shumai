# Intel Quick Sync proxy calibration

The Compact figures below predate the [updated Compact budgets](COMPACT.md).

These measurements predate the [95% source limit and expanded standard suite](SOURCE-BUDGETS.md).

The original QSV settings produced very large proxies on this Intel system. On ten seconds of 4K SDR Nocturne, H.264 averaged 137 Mbps and HEVC Main10 averaged 649 Mbps, despite a requested maximum of 12 Mbps. FFmpeg reported constant quantization (CQP) with `-global_quality 26` in verbose probes for both codecs.

The new profiles use variable bitrate (VBR) for MP4 and HLS. Balanced used 51.1 MB across the suite, compared with 1,485.9 MB before the PR. This reduction comes with lower quality on demanding material. High improved average VMAF and CAMBI over the original settings across both codecs combined, while retaining less texture. The HEVC baseline alone still scored better than HEVC High on all five averages.

## Standard fixtures on QSV

The [replay plan](config/qsv.json) uses the same 22 source and codec pairs as the [VA-API comparison](VAAPI.md). The 14 unique inputs total 3,918.606 MB. Both encoders use seven synthetic clips and 4K SDR Nocturne. H.264 adds five AOM clips and HEVC adds PQ Nocturne. The three 4K outputs account for over 98% of the original bytes, so the percentage savings are specific to this mix.

Each case contributes equally to each available metric. VMAF averages 21 SDR cases using HD and 4K models. Full-reference CAMBI covers all 22. Strength measures texture amplitude, Fine measures high-frequency amplitude and Gain measures projection onto source grain on 11 annotated cases. Values closer to 1 are better for these three measures. Sizes sum actual MP4 bytes in decimal MB.

### Both codecs

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Pre-PR | 87.423 | 4.205 | 0.536 | 0.532 | 0.299 | 1485.892 | — |
| Compact | 77.761 | 6.201 | 0.168 | 0.158 | 0.017 | 29.906 | -98.0% |
| Balanced | 82.867 | 5.263 | 0.284 | 0.249 | 0.058 | 51.136 | -96.6% |
| High | 87.878 | 3.923 | 0.461 | 0.414 | 0.185 | 136.148 | -90.8% |

### H.264

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Pre-PR | 86.799 | 6.659 | 0.336 | 0.367 | 0.078 | 180.524 | — |
| Compact | 77.102 | 9.563 | 0.149 | 0.197 | 0.007 | 12.429 | -93.1% |
| Balanced | 83.757 | 8.142 | 0.276 | 0.312 | 0.044 | 17.604 | -90.2% |
| High | 88.711 | 5.961 | 0.425 | 0.449 | 0.139 | 44.150 | -75.5% |

### HEVC Main10

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Pre-PR | 88.437 | 0.661 | 0.703 | 0.670 | 0.484 | 1305.367 | — |
| Compact | 78.830 | 1.346 | 0.185 | 0.125 | 0.025 | 17.476 | -98.7% |
| Balanced | 81.421 | 1.104 | 0.291 | 0.197 | 0.070 | 33.532 | -97.4% |
| High | 86.524 | 0.980 | 0.491 | 0.386 | 0.224 | 91.998 | -93.0% |

For each codec, all five averages improved from Compact to Balanced to High. Compared with Balanced, High improved VMAF on 17 of 21 SDR cases, reduced added banding on 19 of 22 cases and improved all three texture measures on all 11 annotated cases. On the light synthetic H.264 clip, CAMBI increased from 3.09 to 8.87 even as VMAF increased from 77.93 to 82.97.

### 4K SDR Nocturne

| Codec | Quality | VMAF ↑ | CAMBI ↓ | Strength | MB |
| --- | --- | ---: | ---: | ---: | ---: |
| H.264 | Pre-PR | 89.91 | 0.001 | 0.567 | 171.45 |
| H.264 | Balanced | 82.50 | 4.343 | 0.155 | 12.55 |
| H.264 | High | 86.21 | 0.524 | 0.229 | 30.62 |
| HEVC | Pre-PR | 95.89 | 0.000 | 0.871 | 810.97 |
| HEVC | Balanced | 84.23 | 0.197 | 0.149 | 15.76 |
| HEVC | High | 87.00 | 0.011 | 0.243 | 42.63 |

## Rate selection

The [screening plan](config/qsv-screen.json) covers 112 distinct combinations. Initial trials tested eight scales. A follow-up compared five High candidates on seven HEVC clips, including three repeated combinations. Both encoders use fast. The [profile table](CALIBRATION.md) gives the final scales.

- H.264 uses 60%, 125% and 300%. Across six screening clips, going from 125% to 150% cost 22% more bytes for 1.20 VMAF points. Going from 300% to 400% cost 39% more bytes and slightly increased average CAMBI.
- HEVC uses 80%, 150% and 400%. On the four initial clips, 80% improved VMAF from 58.15 to 60.08 over 60% and improved strength from 0.162 to 0.219. At 150%, average CAMBI was 0.404, compared with 0.620 at 200%.
- On the seven synthetic HEVC clips, 300% produced worse CAMBI than Balanced (1.533 vs 1.351). At 400%, CAMBI fell to 1.254 and VMAF rose from 84.76 to 86.46 compared with 300%. This costs 42% more bytes on those clips. At 4K, High requests a 33.10 Mbps target and 48 Mbps maximum before source and frame-rate constraints. One minute at that target uses about 248 MB of video.

FFmpeg rate settings are requests to the driver. Short clips can overshoot. For example, H.264 Compact averaged 8.41 Mbps on the 4K SDR clip with a requested maximum of 7.2 Mbps.

## Additional H.264 web samples

The 1080p sample uses 20 evenly spaced windows of 120 frames for quality scoring. The 720p sample was scored in full. Sizes include the entire file. Neither has a labeled grain region.

| Sample | Quality | VMAF ↑ | CAMBI ↓ | MB |
| --- | --- | ---: | ---: | ---: |
| 1080p, 10 min, 385.69 MB source | Pre-PR | 92.745 | 0.337 | 607.535 |
| | Compact | 64.996 | 0.695 | 160.347 |
| | Balanced | 78.557 | 0.631 | 275.511 |
| | High | 80.203 | 0.625 | 293.124 |
| 720p, 10 s, 6.62 MB source | Pre-PR | 95.662 | 1.268 | 3.521 |
| | Compact | 78.722 | 1.196 | 1.492 |
| | Balanced | 94.341 | 1.376 | 2.880 |
| | High | 99.188 | 1.548 | 5.509 |

The existing source bitrate cap reduced the High maximum to 6.002 and 6.188 Mbps respectively. On the 10-minute clip, the old proxy exceeded the source size and scored 12.54 VMAF points above High. On the short clip High improved VMAF but increased banding.

## Reproduction and limits

Follow the [sweep instructions](README.md#calibrate-browser-proxies). Measurements used a Xeon E-2286G, Debian 13, Intel iHD 25.2.3, the Intel Media SDK runtime 22.5.4, FFmpeg 7.1.6 and VMAF 3.2.0. The worker benchmark ran as a Bun bundle. The baseline and named profiles ran in separate batches. All nine HEVC High cases were replayed with the selected 400% rate. The report uses that replay once per case.

Source hashes, dimensions, frame counts, models and actual encoders matched across comparisons. Some inputs needed software decoding. All 88 reported encodes used QSV. These observations cover one Linux driver and GPU. Windows and newer Intel devices may differ.
