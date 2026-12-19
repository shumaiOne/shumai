# AMD AMF proxy calibration

The [replay](config/amf.json) pins AMD AMF for both codecs. Automatic selection is unchanged. On Linux, VA-API can take priority and uses its own settings.

Shumai uses the balanced AMF preset with peak-constrained variable bitrate for MP4 and HLS. The worker first limits each video budget to 95% of known source video bitrate, subject to safety floors. AMF then targets 95% of that adjusted maximum with a two-second buffer. For a 5 Mbps source at 1080p, H.264 High gets a 4.75 Mbps maximum and a 4.513 Mbps target. Short encodes can overshoot, and audio and container overhead add bytes.

| Codec | Compact maximum at 1080p | Balanced maximum | High maximum |
| --- | ---: | ---: | ---: |
| H.264 | 4.2 Mbps | 6.75 Mbps | 13.5 Mbps |
| HEVC Main10 | 3.2 Mbps | 5.175 Mbps | 13.5 Mbps |

These values precede frame rate and source limits. See [production profiles](CALIBRATION.md) for all resolutions.

## MP4 results

The H.264 baseline uses the original QVBR level 26 with the current source limit. On the coarse grain fixture, 2, 2.875 and 7.5 Mbps maxima all produced about 8.53 Mbps. On the SDR Nocturne crop, QVBR produced 86 Mbps. Retaining that much texture would cost substantially more browser bandwidth.

The V710 rejected QVBR with 10-bit HEVC input. Its reference uses the unscaled ladder with the working peak VBR mode. There is no successful pre-change HEVC encode to compare against.

| Codec | Quality | VMAF ↑ | CAMBI ↓ | Strength | Fine | Gain | MB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| H.264 | Baseline | 86.477 | 5.592 | 0.518 | 0.570 | 0.329 | 123.447 |
| H.264 | Compact | 78.754 | 9.229 | 0.175 | 0.213 | 0.029 | 37.799 |
| H.264 | Balanced | 83.032 | 8.682 | 0.307 | 0.342 | 0.085 | 47.107 |
| H.264 | High | 86.407 | 7.024 | 0.432 | 0.467 | 0.186 | 58.604 |
| HEVC | Reference | 76.437 | 1.064 | 0.245 | 0.197 | 0.064 | 4.703 |
| HEVC | Compact | 73.866 | 1.553 | 0.157 | 0.125 | 0.031 | 2.846 |
| HEVC | Balanced | 77.209 | 1.035 | 0.269 | 0.210 | 0.082 | 5.478 |
| HEVC | High | 81.632 | 0.406 | 0.439 | 0.310 | 0.214 | 12.623 |

Each setting covers 15 H.264 and nine HEVC cases. MB sums the MP4 files, including audio where present. VMAF averages 23 SDR cases. Full-reference CAMBI covers all 24 cases. Grain metrics average the 11 annotated cases, with 1 representing the source. These are unweighted case means. All 96 replay and 64 screening outputs passed encoder, source and output hash checks without software encoding fallback.

High improved all five averages over Balanced for each codec. Some synthetic gradients lost up to 0.44 VMAF. On the light grain clip, H.264 Balanced retained more texture than Compact (strength 0.422 versus 0.003), but CAMBI rose from 0.021 to 10.196. H.264 High still lost texture compared with the much larger QVBR baseline on Nocturne.

### Web clips

| Clip | Quality | VMAF ↑ | CAMBI ↓ | MB |
| --- | --- | ---: | ---: | ---: |
| test1 | Baseline | 88.512 | 0.425 | 83.455 |
| test1 | Compact | 67.656 | 0.778 | 29.349 |
| test1 | Balanced | 70.813 | 0.772 | 32.048 |
| test1 | High | 70.813 | 0.772 | 32.048 |
| test2 | Baseline | 90.782 | 1.679 | 3.744 |
| test2 | Compact | 90.025 | 1.648 | 2.464 |
| test2 | Balanced | 98.255 | 1.704 | 4.448 |
| test2 | High | 99.296 | 1.689 | 5.761 |

On the 60-second 1080p60 test1 clip, the 4.607 Mbps source limit made Balanced and High byte-identical. Both stayed below the 37.44 MB source size. The QVBR baseline retained more quality at more than twice the source size. The 720p test2 clip had more room for High.

## Selection

The [screen](config/amf-screen.json) compares six bitrate scales on coarse grain, mixed grain, light grain, a moving gradient and DrivingPOV for each codec, plus four H.264 settings on web test2. On those five shared fixtures, raising the maximum from 300% to 400% improved H.264 VMAF from 83.89 to 86.06 and HEVC from 86.37 to 87.98. It cost about one third more bytes for both codecs. High keeps 300% for browser delivery.

A separate target comparison held the maximum fixed and tried approximately 69%, 85% and 95%. On an eight-second web test1 sample at a 4.2 Mbps maximum, H.264 VMAF rose from 43.81 to 55.75 to 61.67 while CAMBI increased from 0.806 to 0.862. The 95% target also improved both VMAF and CAMBI on H.264 coarse grain and HEVC mixed grain.

## Reproduction and limits

Measurements used Ubuntu 24.04 on an Azure Standard_NV4ads_V710_v5 with a one-sixth Radeon Pro V710 partition, AMD AMF 25.20, Mesa RADV, Bun 1.4.4 and VMAF 3.2.0. Both FFmpeg and ffprobe used the worker's Jellyfin release 8.1.2-5. The Linux portable build used the matching Jellyfin libva libraries. The longest web clip was scored locally with the same Jellyfin release.

Both encoders accepted 1080p and 1440p probes. This partition rejected 3840×2160 with `AMF_OUT_OF_RANGE`. The two Nocturne fixtures use native 1080p crops of frames 255–374 at 60 fps, retaining the upper grain region. Compare scores within this run. The UHD runs on other hardware cover a different area. Windows and 4K AMF remain unverified.

From `transcode-calibration`, prepare the standard inputs including the two web clips, then generate the crops before running the [pinned sweeps](README.md#calibrate-browser-proxies).

```bash
for range in sdr hdr; do
  input=nocturne_dark_wall_sdr.mov
  color="-color_trc bt709 -color_primaries bt709 -colorspace bt709"
  if [ "$range" = hdr ]; then
    input=wall.mov
    color="-color_trc smpte2084 -color_primaries bt2020 -colorspace bt2020nc"
  fi
  ffmpeg -v error -i "videos/netflix/$input" \
    -vf 'trim=start_frame=255:end_frame=375,setpts=PTS-STARTPTS,crop=1920:1080:1920:0,format=yuv420p10le' \
    -an -c:v ffv1 -level 3 $color "videos/netflix/amf-wall-$range.mkv"
done
```

All six HLS combinations separately decoded all 60 frames of the coarse grain fixture in 8-bit H.264 or 10-bit HEVC.
