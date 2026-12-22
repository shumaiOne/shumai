# Browser proxy calibration

The default is Balanced quality. Compare its total MP4 bytes against the original encoder settings on the same inputs. A roughly 20% increase is acceptable if quality improves. Individual clips can vary more. Compact prioritizes storage. High prioritizes overall visual quality while keeping a finite video budget for browser playback.

## Production profiles

The [encoder resolver](../packages/ffmpeg/src/encoders/profiles.ts) uses the Compact budgets below where listed. For other resolutions and quality levels it multiplies the resolution reference by the selected quality factor. The references are 2.5 Mbps at 720p, 4.5 at 1080p, 8 at 1440p and 12 at 2160p. At 50 fps and above, multiply the selected budget by 1.2 before applying the source limit. Below 24 fps the budget scales down. Software uses capped CRF with a two-second buffer. VideoToolbox uses a bitrate target. [NVIDIA NVENC](NVENC.md) uses variable bitrate with a target quality (CQ) and maximum bitrate. VA-API and Intel Quick Sync use variable bitrate with the scaled value as its maximum. The target is the maximum divided by 1.45 and rounded up to whole kbps. [AMD AMF](AMF.md) targets 95% of the adjusted maximum, rounded to the nearest kbps.

| Encoder | Compact fallback / Balanced / High | Encoder preset | CRF or CQ by quality |
| --- | --- | --- | --- |
| x264 | 60% / 115% / 300% | fast | 26 / 22 / 20 |
| x265 | 60% / 110% / 300% | medium | 25 / 24 / 16 |
| H.264 AMF | 80% / 150% / 300% | balanced | Peak VBR |
| HEVC AMF | 60% / 115% / 300% | balanced | Peak VBR |
| H.264 NVENC | 80% / 115% / 300% | p4 | CQ 26 / 25 / 20 |
| HEVC NVENC | 80% / 115% / 300% | p4 | CQ 26 / 25 / 19 |
| H.264 QSV | 60% / 125% / 300% | fast | — |
| HEVC QSV | 80% / 150% / 400% | fast | — |
| H.264 VA-API | 60% / 115% / 300% | compression level 4 | — |
| HEVC VA-API | 60% / 110% / 300% | compression level 4 | — |
| [H.264 RKMPP](RKMPP.md) (provisional) | 65% / 115% / 300% | AVBR | — |
| H.264 VideoToolbox | 65% / 115% / 300% | automatic | — |
| HEVC VideoToolbox | 60% / 115% / 200% | automatic | — |

### Compact video budgets in Mbps

These columns assume 16:9 or 9:16 output. Shumai uses the existing dimension thresholds for other shapes. For example, 1280 × 1280 has a short side above 1080 pixels and receives the 1080p budget even if the rendition label is 720p.

| Encoder | 720p | 1080p | 1440p | 2160p |
| --- | ---: | ---: | ---: | ---: |
| x264, H.264 VideoToolbox, H.264 NVENC, H.264 AMF and H.264 RKMPP | 2 | 4.2 | 6.5 | 10 |
| x265, HEVC VideoToolbox and HEVC AMF | 1.5 | 3.2 | 5 | 8 |
| H.264 VA-API and QSV | 2 | 4.2 | 4.8 | 7.2 |
| HEVC VA-API | 1.5 | 3.2 | 4.8 | 7.2 |
| HEVC QSV and HEVC NVENC | 2 | 3.6 | 6.4 | 9.6 |

The table shows base budgets for 24 ≤ fps < 50. For example, 1080p H.264 Compact increases from 4.2 to 5.04 Mbps at 50 fps. See the [high frame rate rerun](HIGH-FPS.md). Earlier hardware reports used the original budgets at 50 fps and above. The [Compact comparison](COMPACT.md) covers local measurements and provisional Intel changes. Intel 1440p and 2160p rates and all HEVC QSV rates are unchanged.

All quality levels share a limit of 95% of the source video bitrate when known. Shumai uses the lower of this limit and the adjusted resolution budget, subject to the existing minimum bitrate. Compact, Balanced and High can converge on compressed material. Audio, container overhead and rate control can still make a proxy larger than the original. See the [source bitrate comparisons](SOURCE-BUDGETS.md).

At High and 30 fps, the 1080p and 4K rates are 13.5 and 36 Mbps respectively, with two exceptions. HEVC VideoToolbox targets 9 and 24 Mbps. HEVC Quick Sync uses maxima of 18 and 48 Mbps with targets of 12.41 and 33.10 Mbps. Sustaining 36 Mbps costs about 270 decimal MB per minute for one video stream. Short files can exceed this average. Allow for audio, muxing and additional renditions, formats or codecs. HLS reports bandwidth measured from the actual segments.

The worker resolves settings per encoder attempt, including fallback to software. Other hardware retains its existing settings. The 180p preview keeps its own ladder and uses the same source limit.

## Selection

Compare VMAF, full-reference CAMBI and texture measurements together. Prefer consistent improvement over a large gain on a single metric. Inspect actual crops and file sizes. The scales measure different properties, so adding raw points would give an arbitrary weighting.

- The original rate limits saturated on difficult footage. In screen.json, x264 CRF 23 and 17 scored 87.7 and 87.0 VMAF on Driving POV at roughly the same bitrate. The detail sweeps tested up to four times the reference and kept the smaller rates where further gains were modest.
- On the HD wall crop, x265 grain tuning raised texture amplitude but introduced visible repeating patterns in the diagnostic crops. The production profiles omit that tune. On the light synthetic clip, x265 High at CRF 20 scored 77.58 VMAF and 1.03 CAMBI. CRF 16 with adaptive quantization mode 3 scored 83.65 and under 0.01.
- For x264, CRF 14 reduced banding on simple gradients but dropped mixed-texture VMAF from 79.0 to 68.5 at the same rate limit. CRF 20 kept the stronger result on complex footage.
- On the full 4K SDR clip, HEVC VideoToolbox at 24 Mbps delivered 83.59 VMAF and 0.145 CAMBI in the rate sweep. At 36 Mbps it reached 85.15 and 0.278 with approximately 50% more storage. The lower target gave a better balance across measures.
- On the 10-second 4K SDR Nocturne clip, x264 fast and medium both took about 15 seconds. The faster preset saved about three seconds but added banding. The x265 medium preset took 95 seconds and scored 85.16 VMAF. The slow trial took 266 seconds and scored 86.86 with slightly more banding and less texture. That trial also used CRF 25 instead of 24. Timings average two runs in reverse order. These comparisons informed the fixed settings above.

## Reproduction

See the [standard suite results](STANDARD.md) and [sweep instructions](README.md#calibrate-browser-proxies). The baseline uses the encoder defaults from dd778cf2, with no production profile or raw overrides. For each new setting run the following from the benchmark directory.

```sh
for quality in compact balanced high; do
  uv run benchmark run --group standard --quality "$quality" --run-dir "results/$quality" || exit 1
done
```

Use detail.json, detail-uhd.json and detail-hardware.json to screen rates, detail-cost.json and detail-default.json for byte counts, detail-hevc.json for grain tuning, and detail-banding.json, detail-high.json and detail-vt.json for the final trade-offs. Use detail-production.json and replay.json to replay named profiles. Raw footage, logs and HTML reports stay local.

See the [Intel VA-API results](VAAPI.md) and [Quick Sync results](QSV.md) for the separate Linux measurements.

The original measurements used Apple silicon, macOS 26.7.3, FFmpeg 8.1 and VMAF 3.2.0. The suite includes short synthetic clips and two masters of one 4K scene. It does not establish an optimum for every title or hardware implementation.
