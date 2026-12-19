# Intel VA-API proxy calibration

The Compact figures below predate the [updated Compact budgets](COMPACT.md).

These measurements predate the [95% source limit and expanded standard suite](SOURCE-BUDGETS.md).

Balanced improved average VMAF, added banding and all three texture measurements for each codec, using 16.3% more storage for H.264 and 9.4% more for HEVC. High improved all five averages again and used 3.13 times the pre-PR bytes overall.

## Standard fixtures on VA-API

The [replay plan](config/vaapi.json) maps the standard fixtures to 22 source and codec pairs. Both codecs use seven synthetic clips and 4K SDR Nocturne. H.264 also uses five AOM clips and HEVC Main10 includes PQ Nocturne. The 14 unique inputs total 3,918.606 MB. The [Mac report](STANDARD.md) covers a different encoder mix.

Each case has equal weight where the metric is available. VMAF covers 21 SDR cases using HD and 4K models. Full-reference CAMBI covers all 22. Strength, high-frequency amplitude (Fine) and projection onto source grain (Gain) use 11 annotated cases, with 1 as the reference. Sizes sum actual MP4 bytes in decimal MB. Changes use the original encoder defaults as the baseline.

### Both codecs

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Pre-PR | 81.251 | 5.553 | 0.238 | 0.208 | 0.036 | 35.555 | — |
| Compact | 77.401 | 6.685 | 0.139 | 0.139 | 0.011 | 20.785 | -41.5% |
| Balanced | 82.029 | 5.401 | 0.252 | 0.221 | 0.042 | 39.851 | +12.1% |
| High | 87.031 | 3.471 | 0.425 | 0.368 | 0.148 | 111.440 | +213.4% |

### H.264

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Pre-PR | 82.028 | 8.372 | 0.238 | 0.270 | 0.030 | 13.899 | — |
| Compact | 77.011 | 10.190 | 0.146 | 0.195 | 0.009 | 8.040 | -42.2% |
| Balanced | 83.095 | 8.134 | 0.263 | 0.297 | 0.038 | 16.160 | +16.3% |
| High | 88.504 | 5.131 | 0.423 | 0.446 | 0.137 | 44.503 | +220.2% |

### HEVC Main10

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB | vs pre-PR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Pre-PR | 79.989 | 1.480 | 0.238 | 0.156 | 0.042 | 21.656 | — |
| Compact | 78.036 | 1.621 | 0.134 | 0.093 | 0.013 | 12.745 | -41.1% |
| Balanced | 80.296 | 1.452 | 0.244 | 0.158 | 0.045 | 23.691 | +9.4% |
| High | 84.638 | 1.074 | 0.427 | 0.303 | 0.157 | 66.937 | +209.1% |

High beat Balanced on VMAF in 15 of 21 SDR cases. All six synthetic gradient comparisons lost less than one VMAF point. Added banding fell in 20 of 22 cases, with increases on H.264 light (2.783 to 9.223) and HEVC moving (2.189 to 2.695). All three texture measurements improved in every annotated case. On the full 4K SDR Nocturne clip, H.264 VMAF rose from 82.17 to 86.23 and HEVC from 82.79 to 86.26.

## Rate selection

The [screening plan](config/vaapi-screen.json) combines 56 trials across seven rate scales and 28 more around HEVC Balanced. Both encoders retain variable bitrate and compression level 4. The [profile table](CALIBRATION.md) gives the final rates.

- Compact at 60% saved about 42% of total bytes.
- H.264 Balanced at 115% kept storage growth under 20% overall for that codec. On seven synthetic HEVC clips, 110% reduced CAMBI from 1.909 at 115% to 1.740, with VMAF moving from 79.958 to 79.940 and strength from 0.303 to 0.296.
- On the HD Nocturne crop, moving from 200% to 300% improved H.264 VMAF from 51.23 to 54.55 and HEVC from 53.60 to 57.76. Moving to 400% added about three points per codec at another 35% in bytes. High uses 300%, giving a nominal 1080p target of 9.31 Mbps and maximum of 13.5 Mbps before source and frame-rate limits.

## Additional H.264 web samples

These separate tests used the same rate factors. The 1080p sample used 20 evenly spaced windows of 120 frames for quality scoring. The 720p sample was scored in full. All sizes cover complete files. Neither sample has an annotated grain region.

| Sample | Quality | VMAF ↑ | CAMBI ↓ | MB |
| --- | --- | ---: | ---: | ---: |
| 1080p, 10 min, 385.69 MB source | Pre-PR | 75.052 | 0.636 | 219.126 |
| | Compact | 62.427 | 0.656 | 139.264 |
| | Balanced | 78.255 | 0.644 | 250.084 |
| | High | 81.187 | 0.612 | 288.206 |
| 720p, 10 s, 6.62 MB source | Pre-PR | 90.702 | 1.353 | 2.342 |
| | Compact | 77.905 | 1.241 | 1.465 |
| | Balanced | 92.735 | 1.369 | 2.628 |
| | High | 99.171 | 1.580 | 5.464 |

The source bitrate limit reduced the High maximum to 6.002 and 6.188 Mbps respectively. The 720p sample had higher CAMBI at High despite the VMAF gain.

## Reproduction and limits

Follow the [sweep instructions](README.md#calibrate-browser-proxies). Measurements used a Xeon E-2286G, Debian 13, Intel iHD 25.2.3, FFmpeg 7.1.6 and VMAF 3.2.0. The worker benchmark ran as a Bun bundle. The nine HEVC Balanced cases were replayed separately after tuning and replace the initial candidates. Source hashes, frame counts, models and actual encoders matched across each comparison. Some sources required software decoding. All 88 reported encodes used VA-API.

These are single observations on one Intel system. Small differences may vary between runs. Other drivers and GPUs can implement rate control differently.
