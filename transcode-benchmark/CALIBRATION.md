# Browser proxy calibration

The profiles target browser review and streaming. Each rendition uses the existing resolution ladder as its maximum video budget. On 1080p, the High budget of 4.5 Mbps corresponds to about 34 MB per minute of video. On 4K, 12 Mbps corresponds to about 90 MB per minute. Allow for audio, muxing and rate-control variation. These are per-rendition estimates. Generating both codecs, MP4 and HLS, or multiple resolutions adds storage.

## Selection

Use Balanced quality and Balanced speed by default. The profile tables live in [profiles.ts](../packages/ffmpeg/src/encoders/profiles.ts). Software and VideoToolbox use different rate control. Software constrains CRF with a maximum rate and a two-second buffer. VideoToolbox takes a bitrate target. Source bitrate and low frame rate can lower both. Avoid unconstrained quality modes for browser proxies.

| Encoder | Compact / Balanced / High share of the ladder | Faster / Balanced / Slower |
| --- | --- | --- |
| x264 | 60% / 80% / 100% | faster / fast / medium |
| x265 | 60% / 80% / 100% | veryfast / medium / slow |
| H.264 VideoToolbox | 65% / 85% / 100% | automatic |
| HEVC VideoToolbox | 60% / 80% / 100% | automatic |

The worker resolves the profile for each encoder attempt. Hardware without calibration keeps its existing settings. A software retry uses the selected quality and speed. The small 180p preview keeps its existing behavior. HLS uses the same profile policy with separate segment and keyframe settings. Its playlist reports actual muxed segment bandwidth.

## Evidence

Local Apple silicon, macOS 26.7.3, FFmpeg 8.1, VMAF 3.2.0. Use the JSON plans in config/ with the [sweep runner](README.md#calibrate-browser-proxies). The starting point was dd778cf2. Screening and validation use short clips, so compare settings within each title. These measurements do not establish an optimum for every machine or video.

- **screen.json** evaluates 62 combinations on Driving POV and synthetic mixed grain. At the full 720p budget, x264 CRF 23 scored 87.7 VMAF on motion. Dropping to 17 scored 87.0 and used nearly the same 3.4 Mbps. Lower CRF alone did little when the rate limit was active. On grain, x265 CRF 22 retained 39% of source texture amplitude versus 18% at CRF 25. This motivated a separate High tier.
- **validate.json** repeats 20 trials in reverse order on Life and coarse grain. On Life at 1080p, x264 faster achieved 214 FPS versus 134 FPS for fast, losing 0.45 mean VMAF at nearly identical size. Medium gained 0.46 at 114 FPS. Slow gained only another 0.17 at 58 FPS. H.264 VideoToolbox produced the same quality and size with its speed hint enabled. HEVC speed gains on motion did not repeat on coarse grain. Neither hardware encoder gets a forced speed hint.
- **uhd.json** checks the 80% budget on the 10-second 4K Nocturne SDR clip. MP4 sizes ranged from 12.1 to 12.9 MB across all four encoders. HEVC VideoToolbox on the PQ master produced 12.4 MB at 80% and 15.5 MB at 100%. Added banding fell from 0.24 to 0.19 mean full-reference CAMBI. No HDR VMAF model was used. The SDR measurement uses the native SDR master, avoiding a mismatched reference.
- **grain.json** tests x265 speed interactions. Compact with slow at CRF 27 used 466 KB versus 316 KB with medium. Moving slow to CRF 29 reduced that to 293 KB while retaining a 2.7-point VMAF advantage. This is why the slower preset has its own CRF mapping.
- **refine.json** checks the slower x265 adjustment on motion. CRF 29, 26 and 24 at 60%, 80% and 100% respectively scored 88.4, 91.2 and 93.1 mean VMAF. On coarse grain the latter two sizes were within 6% and 1% of their medium equivalents. Software H.264 uses CRF 26, 23 and 21. Software HEVC uses 27, 25 and 22 outside the slower setting.
- **replay.json** exercises all 24 distinct production choices on Driving POV. Review the motion and grain results together. A faster choice is a deliberate trade-off. In screening, x264 faster added about 1.4 CAMBI points at Balanced compared with fast. x265 veryfast lost 4.6 P5 VMAF points at Compact compared with medium. Both exceed the screening heuristics. The next x265 preset (faster) showed the same low-tail loss. Keep these options for users who prioritize throughput, with Balanced as the default. Do not interpret a speed tier as a guarantee of matching fidelity.

The JSON plans reproduce the comparisons. Absolute timing depends on thermal state, load, the input decoder and clip duration. The small test set and hardware-specific results support starting profiles, not universal performance guarantees. Raw clips, logs and HTML reports stay in the local results directory.
