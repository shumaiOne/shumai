# NVIDIA NVENC proxy calibration

The [replay plan](config/nvenc.json) compares the original MP4 defaults with Compact, Balanced and High on an NVIDIA A10. All four settings use the current 95% source limit. The baseline uses CQ 26 with the unscaled bitrate ladder. Shumai uses NVENC preset p4, variable bitrate, a quality target and a two-second buffer. A lower CQ requests better quality. The bitrate limit can constrain that request.

| Codec | Compact CQ | Balanced CQ | High CQ | Compact maximum at 1080p | Balanced maximum | High maximum |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| H.264 | 26 | 25 | 20 | 4.2 Mbps | 5.175 Mbps | 13.5 Mbps |
| HEVC Main10 | 26 | 25 | 19 | 3.6 Mbps | 5.175 Mbps | 13.5 Mbps |

See [production profiles](CALIBRATION.md) for all resolutions. The maximum is a rate-control parameter. Short encodes can exceed it. MP4 and HLS share the named quality settings. HLS keeps spatial and temporal adaptive quantization and forced IDR frames.

## Standard fixtures

Balanced improved all five suite averages with 10.8% more storage than the original settings. High improved them further and used 2.32 times the baseline storage. Compact saved 15.0%. The 16 unique inputs totaled 3,962.76 MB.

| Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline | 83.130 | 5.364 | 0.236 | 0.205 | 0.068 | 88.266 |
| Compact | 81.825 | 5.670 | 0.213 | 0.185 | 0.052 | 75.006 |
| Balanced | 84.000 | 4.968 | 0.260 | 0.226 | 0.081 | 97.757 |
| High | 88.615 | 3.343 | 0.450 | 0.398 | 0.217 | 204.483 |

| Codec | Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| H.264 | Baseline | 84.368 | 7.951 | 0.237 | 0.273 | 0.052 | 55.547 |
| H.264 | Compact | 82.901 | 8.365 | 0.208 | 0.246 | 0.035 | 49.435 |
| H.264 | Balanced | 85.434 | 7.310 | 0.265 | 0.300 | 0.065 | 60.131 |
| H.264 | High | 90.076 | 4.970 | 0.476 | 0.503 | 0.210 | 104.727 |
| HEVC | Baseline | 80.809 | 1.051 | 0.236 | 0.149 | 0.081 | 32.719 |
| HEVC | Compact | 79.808 | 1.177 | 0.216 | 0.134 | 0.065 | 25.571 |
| HEVC | Balanced | 81.312 | 1.064 | 0.255 | 0.164 | 0.094 | 37.625 |
| HEVC | High | 85.876 | 0.631 | 0.429 | 0.310 | 0.224 | 99.756 |

HEVC Balanced increased CAMBI slightly relative to the baseline. On PQ Nocturne, CAMBI went from 1.275 to 1.414, then fell to 0.652 at High. A [follow-up on nine HEVC cases](config/nvenc-hevc.json) kept CQ 25 and tried 110% and 118% budgets. Those averaged 1.128 and 1.080 CAMBI with 81.014 and 81.294 VMAF respectively. The selected 115% had better averages on both measures.

The suite uses 24 input and codec pairs. Both codecs cover seven synthetic clips and 4K SDR Nocturne. H.264 adds five AOM clips and two web downloads. HEVC adds 4K PQ Nocturne. The [Mac suite](COMPACT.md) includes different software and hardware combinations.

Each case has equal weight where scored. VMAF averages 23 SDR cases using HD and 4K models. Full-reference CAMBI covers all 24 cases. Grain metrics cover 11 annotated cases. Strength measures texture amplitude, Fine measures high-frequency amplitude and Gain measures projection onto source grain. All three have a reference of 1. MB totals actual MP4 bytes in decimal units. Small differences from single runs should be interpreted cautiously.

## Web clips

| Source | H.264 quality | VMAF ↑ | CAMBI ↓ | MB |
| --- | --- | ---: | ---: | ---: |
| test1 1080p60 | Baseline | 72.724 | 0.360 | 32.190 |
| test1 1080p60 | Compact | 70.507 | 0.348 | 30.145 |
| test1 1080p60 | Balanced | 73.441 | 0.358 | 32.999 |
| test1 1080p60 | High | 73.427 | 0.357 | 33.373 |
| test2 720p24 | Baseline | 94.537 | 1.674 | 3.274 |
| test2 720p24 | Compact | 91.311 | 1.654 | 2.647 |
| test2 720p24 | Balanced | 96.296 | 1.676 | 3.776 |
| test2 720p24 | High | 99.493 | 1.592 | 6.375 |

Balanced and High shared the 4.607 Mbps source limit on test1. High used slightly more bytes with essentially unchanged scores. On test2, High had room to raise the budget from 2.875 to 4.899 Mbps.

## Selection

We screened 96 [synthetic](config/nvenc-screen.json) and 36 [natural and web](config/nvenc-natural.json) combinations with CQ 30, 26, 22 and 18 at 80%, 115% and 300% of the reference. On DrivingPOV and test2 together, changing H.264 CQ from 26 to 18 at 80% changed mean VMAF by only 0.03 points. On coarse grain at 300%, the same change improved VMAF from 67.58 to 77.32 and strength from 0.452 to 0.624, increasing size from 1.00 to 2.20 MB. Compact keeps CQ 26 and controls storage primarily through bitrate.

A [70-trial follow-up](config/nvenc-refine.json) compared intermediate CQ values across all seven synthetic clips.

- At 115%, H.264 CQ 25 matched CQ 24 on mean VMAF and reduced CAMBI from 10.252 to 10.183. HEVC CQ 25 reduced CAMBI from 1.150 to 1.053 and used 2.737 MB versus 2.796 MB at CQ 24, giving up 0.078 VMAF.
- At 300%, H.264 CQ 20 gave 85.96 VMAF and 7.006 CAMBI, close to CQ 19 at 85.92 and 7.007 with slightly less storage. CQ 21 raised CAMBI to 8.696. HEVC CQ 19 improved all five averages over CQ 20 for 3.6% more bytes.

## Verification

Run the [pinned sweeps](README.md#calibrate-browser-proxies) on a machine with both hardware encoders. Measurements used Ubuntu 24.04, NVIDIA driver 580.126.09, FFmpeg 6.1.1, VMAF 3.2.0 and Bun 1.4.4. The worker benchmark entry point was bundled with Bun. The pinned encoder rejects software encoding fallback. Some inputs required software decoding. Input hashes, dimensions, frame counts, models and actual encoders were checked across settings.

Separately, all six named HLS combinations encoded and decoded all 60 frames of the coarse grain fixture. H.264 decoded as 8-bit and HEVC as 10-bit. The quality tables measure MP4 only. Other GPU generations and drivers may produce different results.
