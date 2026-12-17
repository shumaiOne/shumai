# Browser proxy calibration

The default is Balanced quality at Balanced speed. Compare its total MP4 bytes against the original encoder settings on the same inputs. A roughly 20% increase is acceptable if quality improves. Individual clips can vary more. Compact prioritizes storage. High prioritizes overall visual quality while keeping a finite video budget for browser playback.

## Production profiles

The [encoder resolver](../packages/ffmpeg/src/encoders/profiles.ts) multiplies the resolution reference by the selected quality factor. The references are 2.5 Mbps at 720p, 4.5 at 1080p, 8 at 1440p and 12 at 2160p. Source bitrate and low frame rates can reduce the result. Software uses capped CRF with a two-second buffer. VideoToolbox uses a bitrate target.

| Encoder | Compact / Balanced / High | Faster / Balanced / Slower | CRF by quality |
| --- | --- | --- | --- |
| x264 | 60% / 115% / 300% | faster / fast / medium | 26 / 22 / 20 |
| x265 | 60% / 110% / 300% | veryfast / medium / slow | 27 / 24 / 16, or 29 / 25 / 18 on slow |
| H.264 VideoToolbox | 65% / 115% / 300% | automatic | — |
| HEVC VideoToolbox | 60% / 115% / 200% | automatic | — |

At High, the 1080p and 4K rates are 13.5 and 36 Mbps respectively, or 9 and 24 Mbps for HEVC VideoToolbox. Sustaining 36 Mbps costs about 270 decimal MB per minute for one video stream. Short files can exceed this average. Allow for audio, muxing and additional renditions, formats or codecs. HLS reports bandwidth measured from the actual segments.

The worker resolves settings per encoder attempt, including fallback to software. Other hardware retains its existing settings. The 180p preview is unchanged. Speed can affect fidelity and storage as well as throughput.

## Selection

Compare VMAF, full-reference CAMBI and texture measurements together. Prefer consistent improvement over a large gain on a single metric. Inspect actual crops and file sizes. The scales measure different properties, so adding raw points would give an arbitrary weighting.

- The original rate limits saturated on difficult footage. In screen.json, x264 CRF 23 and 17 scored 87.7 and 87.0 VMAF on Driving POV at roughly the same bitrate. The detail sweeps tested up to four times the reference and kept the smaller rates where further gains were modest.
- On the HD wall crop, x265 grain tuning raised texture amplitude but introduced visible repeating patterns in the diagnostic crops. The production profiles omit that tune. On the light synthetic clip, x265 High at CRF 20 scored 77.58 VMAF and 1.03 CAMBI. CRF 16 with adaptive quantization mode 3 scored 83.65 and under 0.01. The slow preset uses CRF 18 to reduce storage while maintaining detail on mixed and coarse texture.
- For x264, CRF 14 reduced banding on simple gradients but dropped mixed-texture VMAF from 79.0 to 68.5 at the same rate limit. CRF 20 kept the stronger result on complex footage.
- On the full 4K SDR clip, HEVC VideoToolbox at 24 Mbps delivered 83.59 VMAF and 0.145 CAMBI in the rate sweep. At 36 Mbps it reached 85.15 and 0.278 with approximately 50% more storage. The lower target gave a better balance across measures.
- In validate.json, x264 faster reached 214 FPS versus 134 FPS for fast on Life, losing 0.45 VMAF. Medium gained 0.46 at 114 FPS. Slow gained only another 0.17 at 58 FPS. VideoToolbox speed hints did not consistently improve throughput. These timing samples depend on machine load and decoder cost.

## Reproduction

See the [standard suite results](STANDARD.md) and [sweep instructions](README.md#calibrate-browser-proxies). The baseline uses the encoder defaults from dd778cf2, with no production profile or raw overrides. For each new setting run the following from the benchmark directory.

```sh
for quality in compact balanced high; do
  for speed in faster balanced slower; do
    uv run benchmark run --group standard --quality "$quality" --speed "$speed" \
      --run-dir "results/$quality-$speed" || exit 1
  done
done
```

The detail plans reproduce the exploratory comparisons. Use detail.json, detail-uhd.json and detail-hardware.json to screen rates, detail-cost.json and detail-default.json for byte counts, detail-hevc.json and detail-slow.json for grain tuning, and detail-banding.json, detail-high.json, detail-hevc-speed.json and detail-vt.json for the final trade-offs. Use detail-production.json and detail-speed.json to replay named profiles. Raw footage, logs and HTML reports stay local.

Measurements used Apple silicon, macOS 26.7.3, FFmpeg 8.1 and VMAF 3.2.0. The suite includes short synthetic clips and two masters of one 4K scene. It does not establish an optimum for every title or hardware implementation.
