# Frame rate and browser proxy quality

At 50 fps or higher the worker multiplies the resolution and quality budget by 1.2, then applies the shared source limit. A 1080p H.264 Compact target of 4.2 Mbps becomes 5.04 Mbps before that limit. The multiplier stays at 1.2 even at 120 fps. A fixed bitrate override in the standalone benchmark bypasses this calculation.

## Nocturne at 1080p60

The 12 paired encodes used the same two-second SDR crop of the dark wall. The baseline uses the quality profiles at commit `264c65b3`, before the frame rate change. Each row averages x264, x265 and VideoToolbox H.264 and HEVC. MB sums the four MP4 sizes. Lower full-reference CAMBI is better. Grain strength, fine strength and gain use 1 as the source reference.

| Quality | Budget | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Compact | 1× | 42.813 | 7.365 | 0.170 | 0.103 | 0.017 | 4.236 |
| Compact | 1.2× | 43.915 | 6.880 | 0.185 | 0.116 | 0.021 | 5.108 |
| Balanced | 1× | 44.293 | 7.136 | 0.199 | 0.131 | 0.029 | 5.932 |
| Balanced | 1.2× | 45.580 | 6.648 | 0.217 | 0.144 | 0.037 | 7.173 |
| High | 1× | 50.522 | 3.836 | 0.314 | 0.216 | 0.089 | 14.731 |
| High | 1.2× | 52.207 | 3.305 | 0.340 | 0.242 | 0.107 | 17.619 |
| All | 1× | 45.876 | 6.112 | 0.227 | 0.150 | 0.045 | 24.899 |
| All | 1.2× | 47.234 | 5.611 | 0.247 | 0.167 | 0.055 | 29.900 |

All 12 pairs improved VMAF and the three grain measurements. CAMBI improved in nine pairs and stayed at zero in two. VideoToolbox HEVC Balanced rose from 0.635 to 0.648. The combined size increased by 20.1%.

## Web video at 59.94 fps

On the 60-second test1 clip (37.44 MB), the source cap limited H.264 Compact to 4.607 Mbps. The raw 5.04 Mbps budget exceeds that cap. Balanced and High already reached the cap, so only Compact was rerun.

| Encoder | Budget (Mbps) | VMAF ↑ | CAMBI ↓ | MB |
| --- | ---: | ---: | ---: | ---: |
| libx264 | 4.200 | 68.283 | 0.309 | 28.273 |
| libx264 | 4.607 | 71.392 | 0.298 | 30.496 |
| h264_videotoolbox | 4.200 | 70.378 | 0.684 | 32.161 |
| h264_videotoolbox | 4.607 | 73.428 | 0.676 | 35.044 |

## Controls and scope

The 720p30 mixed grain controls kept the same 2 Mbps Compact budget and matched on all five quality scores to four decimal places for x264 and VideoToolbox H.264.

The [plan](config/high-fps.json) ran twice on Apple silicon with the bundled Shumai benchmark, Jellyfin FFmpeg and ffprobe 8.1.2-5 and VMAF 3.2.0. All 32 outputs used their requested encoders. Source hashes, output hashes, dimensions, frame timing, bit depth, model and grain windows were checked. This targeted MP4 rerun measures the frame rate change on those clips. Other hardware and HLS share the calculation but were not recalibrated here.
