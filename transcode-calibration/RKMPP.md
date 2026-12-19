# Rockchip RKMPP verification

**Provisional.** These H.264 profiles have been checked through FFmpeg argument tests. We have no measurements from Rockchip hardware yet. Shumai uses the same budgets as H.264 VideoToolbox until we have device results. The HEVC Main10 encoder selection is unchanged.

Shumai keeps `-level 51 -rc_mode AVBR` and passes the adjusted budget as `-b:v` for MP4 and HLS. [Immich uses the same RKMPP rate-control approach when a bitrate is specified](https://github.com/immich-app/immich/blob/a6492334246c1b8fead110061d4bceb0ca3ad494/server/src/utils/media.ts#L1082-L1118). The budgets below come from Shumai.

| Output | Compact | Balanced | High |
| --- | ---: | ---: | ---: |
| 720p | 2 Mbps | 2.875 Mbps | 7.5 Mbps |
| 1080p | 4.2 Mbps | 5.175 Mbps | 13.5 Mbps |
| 1440p | 6.5 Mbps | 9.2 Mbps | 24 Mbps |
| 2160p | 10 Mbps | 13.8 Mbps | 36 Mbps |

The [usual frame-rate and source limits](CALIBRATION.md) still apply. For example, a 5 Mbps source at 1080p30 requests 4.2 Mbps for Compact and 4.75 Mbps for both Balanced and High. Actual video bitrate and file size can vary.

## Run on a Rockchip device

Follow the [first-run prerequisites](README.md#first-run) and use an FFmpeg build with access to the Rockchip device. Check that the encoder can produce a short video before starting the full sweep.

```sh
cd transcode-calibration
uv sync --locked
uv run benchmark setup
ffmpeg -v error -f lavfi -i testsrc2=size=1280x720:rate=30 -frames:v 30 -pix_fmt nv12 -c:v h264_rkmpp -level 51 -rc_mode AVBR -b:v 2000k -f null -
uv run python -m benchmark.sweep config/rkmpp.json results/rkmpp
```

The [public plan](config/rkmpp.json) runs 48 MP4 encodes. It compares the original unscaled budget and the three named settings on seven synthetic clips and five AOM clips. The sweep prepares missing sources and pins the encoder so software encoding fallback fails the trial. A software decode followed by RKMPP encoding is valid. For an interrupted run, repeat the sweep command with `--resume`.

For eight more encodes, prepare the [1080p and 4K Nocturne clips](README.md#compare-storage-and-grain) using the prepare and FFmpeg commands there. Both use 24 fps and keep the annotated grain regions at native resolution. Full-resolution 4K60 exceeds the [H.264 level 5.1 processing limit](https://ffmpeg.org/doxygen/trunk/h264__levels_8c_source.html#l00044).

```sh
uv run python -m benchmark.sweep config/rkmpp-nocturne.json results/rkmpp-nocturne
```

If both [local web clips](README.md#web-fixtures) are available, run eight additional encodes separately.

```sh
uv run python -m benchmark.sweep config/rkmpp-web.json results/rkmpp-web
```

## Report results

Include the board and SoC, OS, Rockchip driver and FFmpeg build, plus each run's `environment.json`, `summary.csv`, `storage.csv` and `failures.json`. Check for local paths before sharing. Note playback issues, visible banding, texture loss or large bitrate overshoots. For failures, include the relevant FFmpeg error. Report HLS playback separately because the sweep measures MP4.
