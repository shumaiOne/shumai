# Transcode calibration

Run this suite manually on the machine that will encode the video. It operates on local files. It uses Shumai's production MP4 encoder, probing, best-match ladder and bitrate policy. It skips the queue, database, object storage, playlists and team settings. Docker and a running server are unnecessary.

## First run

Install the repository's Bun dependencies at the root. Install uv, FFmpeg and ffprobe with software x264, x265, FFV1, zscale and tonemap support, plus the standalone [Netflix vmaf CLI](https://github.com/Netflix/vmaf) with full-reference CAMBI. The FFmpeg filter alone is insufficient. Tested with FFmpeg 8.1 and vmaf 3.2.0. Use Python 3.12 or 3.13.

```sh
cd transcode-calibration
uv sync --locked
uv run benchmark setup
uv run benchmark run --group quick
```

Open the printed report.html locally. Each new run has its own directory in results/. All runtime paths except explicit CLI paths are relative to this project. The tool records software versions and commit, configuration snapshots, hashes, FFmpeg arguments, output files, per-frame data and summary CSV/JSON. Reports embed previews and data. Review footage permissions before sharing them.

| Group | Included cases | Resources |
| --- | --- | --- |
| quick | Four synthetic gradient and grain encodes | Local generation, roughly 1 GB of working space |
| standard (default) | 28 encodes across seven synthetic sources, two Nocturne masters, five AOM clips and two local web clips | Allow 100 GiB free including decoded references |
| full or --all | 32 encodes including a higher quality setting, two more Nocturne excerpts and another AOM clip | Allow at least 135 GiB free and substantial CPU time |

### Web fixtures

Place both H.264 MP4s under `videos/web/` for the full standard comparison. The suite uses a 60-second excerpt of `test1.mp4` (1080p60, 4.85 Mbps video) and all of `test2.mp4` (10 seconds, 720p24, 5.16 Mbps video). The first starts at 00:21:29.255 of the original. Copy the prepared clips when moving to another machine. The media stays outside Git. The hashes in `config/videos.csv` identify the exact inputs.

Run `uv run benchmark run --tag web --quality high` to check the four cases. Each clip runs once in software and once with automatic hardware selection. VMAF and full-reference CAMBI use all frames. These clips have no annotated grain regions. Group runs warn and skip absent local web clips, leaving 24 standard cases if both are missing. Explicit selections and saved runs require their selected inputs. A checksum mismatch always fails the case.

### Selecting cases

Each level includes the previous level. Filters select matching enabled cases across all groups. Use --video nocturne_dark_wall_sdr for the four-way comparison. The same 10-bit SDR input goes to software H.264 and HEVC plus both codecs with hardware detection. Check the actual encoder on each row. Auto can fall back to software. Use --case wall for HDR HEVC alone. The former --video wall is now --video nocturne_dark_wall_hdr and includes the experimental high bitrate profile.

```sh
uv run benchmark run --video nocturne_dark_wall_sdr
uv run benchmark prepare --all
uv run benchmark inspect --reference videos/netflix/wall.mov --output contact.png
uv run benchmark reference --case wall
uv run benchmark run --tag banding
uv run benchmark run --profile main10
uv run benchmark run --case wall --run-dir results/trial
uv run benchmark run --resume --run-dir results/trial
uv run benchmark compare --baseline results/previous --current results/trial
```

For separate stages, use a new directory for transcode. Reuse it for analyze and report. Both use the saved CSV snapshots. Without --run-dir, later stages use the most recently created compatible run under results/. Resume checks source, configuration and proxy hashes before skipping completed work. Analysis can be rerun independently after changing a metric. Start a new run to test changed profiles or another encoder build. Failures are recorded in failures.json and make the command exit nonzero. Comparison matches case IDs and requires matching source hashes, models, dimensions, transfer functions and matching grain windows when comparing grain. Deltas are current minus baseline.

```sh
uv run benchmark transcode --group quick --run-dir results/example
uv run benchmark analyze --run-dir results/example
uv run benchmark report --run-dir results/example
uv run benchmark analyze --reference master.mov --output encoded.mp4
```

Analysis requires exactly one non-cover video stream in each file. Use short clips with matching content and frame timing. Remux the desired stream first for multivideo inputs. The cache stores decoded, resolution-matched references keyed by source hash, dimensions and normalization version, checking the FFmpeg version before reuse. A 600-frame UHD reference takes about 14 GiB and the temporary proxy another 14 GiB. You can remove cache/ between runs. Keep videos/ for repeatability and results/ for comparisons. All three are Git ignored.

## Try production profiles

Both `run` and `transcode` accept `--quality compact|balanced|high` and default to `balanced`. This selects the worker’s encoder settings without changing the selected cases. Software uses x264 fast or x265 medium. VideoToolbox handles speed automatically. NVIDIA NVENC uses preset p4. AMD AMF uses balanced peak VBR. VA-API uses compression level 4 and Intel Quick Sync uses fast for both codecs. Rockchip RKMPP uses provisional H.264 bitrate settings. Other hardware keeps its encoder defaults.

```sh
uv run benchmark run --group quick --run-dir results/balanced
uv run benchmark run --group quick --quality high --run-dir results/high
uv run benchmark compare --baseline results/balanced --current results/high
uv run benchmark transcode --video nocturne_dark_wall_sdr --quality compact --run-dir results/compact
uv run benchmark run --resume --run-dir results/compact
```

The runner saves the quality in `config/production.json` inside the run directory. Resume and analysis reuse the saved choice. Start a new run to change quality. HTML, CSV and JSON show the requested quality alongside the actual encoder.

`--profile` filters by a CSV profile ID. Rows with explicit CRF, maxrate or buffer settings use those raw parameters when `--quality` is omitted. Passing `--quality` rejects the entire selection if it contains a raw profile, including `wall_quality` in the full group. Use `--case wall` for the production HDR case.

## Local encoder

From the repository root, run the Bun entry point or use the corresponding installed shumai-transcode binary. Diagnostics go to stderr. The machine-readable result goes to stdout. Choose a new MP4 path with an existing parent directory.

```sh
bun apps/transcode/src/index.ts benchmark --input source.mov --output default.mp4 --json
bun apps/transcode/src/index.ts benchmark --input source.mov --output trial.mp4 \
  --codec hevc --resolution 2160p --crf 18 --maxrate 60000k --json
```

The default is one H.264 best-match rendition with hardware off and automatic threads. Use --codec hevc on eligible 10-bit or higher sources. As in the worker, PQ/HLG sources are tone-mapped for H.264 and preserved for HEVC. An explicit incompatible HEVC request fails. Use --hardware-acceleration auto to probe production hardware support. Check the reported encoder and fallback before comparing. The rate budget (--maxrate, minimum 50k) uses positive integer kilobits with a k suffix and is mapped by each encoder. Some hardware uses it as target bitrate. Software defaults to twice that budget for the buffer. CRF (0–51) and --bufsize require software mode. Run benchmark --help for the complete syntax.

## Extend the CSV manifests

Use unique IDs composed of letters, numbers, underscores or hyphens. Preserve the header and empty columns. The three files are in config/.

- **videos.csv** maps an ID to a unique relative video path, source URL, start and duration in seconds, optional SHA-256 of the prepared file, pipe-separated tags and optional grain annotations. The optional label is searchable in reports. Leave source_url empty for a local file already in videos/. The initial unpinned file gets a local SHA-256 sidecar. Pin that value in the manifest to require identical bytes on another host. Changing a recipe needs a fresh path. Container metadata can differ across FFmpeg builds.
- **profiles.csv** maps an ID to encoder flags. Empty optional values preserve defaults. Specify off or auto for hardware_acceleration and h264 or hevc for codec.
- **cases.csv** joins video and profile IDs with true/false metric switches, enabled and group. Start with one short case before expanding the matrix.

The synthetic clips use seeded 10-bit luma and lossless FFV1. The two 10-bit masters of [Nocturne with added grain](https://opencontent.netflix.com/) are supplied by Netflix under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The suite seeks over HTTPS, copies video excerpts and produces modified previews and proxies. Both excerpts start at 350 seconds and last ten seconds. The wall is the sampled background in the shot. SDR comes directly from [Netflix’s Rec.709 master](https://s3.amazonaws.com/download.opencontent.netflix.com/Nocturne/nocturne_filmgrain/readme.txt). The separate PQ master tests HDR preservation. Each original is tens of gigabytes, so use a range-capable connection. AOM material comes from the [CTC test set](https://media.xiph.org/video/aomctc/test_set/). Consult each file's adjacent copyright notice. These short excerpts are for local testing and do not constitute an official CTC evaluation.

## Navigate the report

Start with the three observations at the top. They cover the entire run, even when the table is filtered. Expand **How to read these measurements** for a guide or focus a column heading for its definition. Select a heading to sort within each source. Search by source name, ID, case or encoder. Expand **Matched grain crops** below the table for the midpoint of the annotated window at identical contrast across encoders. Open a case to inspect its worst frame, compare texture bands and see raw measurements.

In a comparison, each baseline appears directly above its matching current case. The speed and bitrate summaries use the median of individual current-to-baseline ratios. The grain summary counts cases whose amplitude moved closer to the source. Only pairs with both measurements contribute. Changes to file size, bitrate and coverage are shown neutrally because their interpretation depends on quality and context.

HTML shows grain, fine texture and coverage as percentages. A move from 20% to 30% is +10 percentage points (pp). CSV and JSON retain ratios and raw differences. Markers describe the direction of change without a significance threshold. Use the same hardware and comparable system load for speed tests.

## Read the measurements

- **VMAF** reports mean, P5, minimum and worst frame. SDR uses the built-in 4K model at a short side of 2160 or above and the standard model otherwise. For HDR, set VMAF_HDR_MODEL to an appropriate [HDR conversion model](https://github.com/Netflix/vmaf/blob/master/resource/doc/models_v1.md) and use a vmaf binary supporting the HDR color flags. Without these, the default reports HDR VMAF unavailable and still measures CAMBI and grain. Never interpret an SDR model score as HDR quality.
- **CAMBI** reports standalone source and proxy values plus full-reference added banding, with means, P95 and maxima. Lower is better. Source means are measured after matching the proxy resolution. The worst CAMBI frame supplies the comparison crop when available.
- **Alignment** checks sorted relative timestamps, frame count, aspect ratio and transfer compatibility. Both inputs are normalized to 10-bit limited-range 4:2:0 with Lanczos scaling. For tone-mapped output supply a separately tone-mapped reference. Matching timestamps do not prove content alignment.
- **Grain** measures changing luma texture. It cannot isolate film grain from sensor noise, source compression or motion. For Nocturne wall, frames 255–374 of the excerpt contain one shot. Rectangles use x:y:width:height separated by pipes at native resolution. Leave regions blank for automatic sampling. first_frame is zero-based and frames counts the analysis interval.
- **Sampling** uses up to 56 checkerboard tiles of 64×64 pixels per region in 30-frame windows, ignoring tails shorter than ten frames. Only source tiles determine the mask. Spatial standard deviation of 8×8 block means must stay below seven code values and temporal standard deviation of tile means below four. These exploratory limits favor static backgrounds. Check coverage, registration and grain.csv before interpreting the aggregate.
- **Strength** compares RMS amplitude after plane detrending, Hann windowing and subtracting the temporal mean of each Fourier coefficient. It covers 0.125–0.5 cycles/pixel. Coarse, mid and fine bands correspond to 8–16, 4–8 and 2–4 pixel wavelengths. A ratio of one indicates equal amplitude. An encoder can replace grain with artifacts of similar strength.
- **Shape and time** include total variation distance between normalized radial power spectra (zero for a match), axial energy share and raw lags 1, 2, 4 and 8. Signed gain projects the output onto the source. Independent replacement grain can have gain near zero with similar appearance. Residual power is squared strength minus squared gain. Static error tracks the difference between temporal means. Possible shifts and low coverage weaken these diagnostics. Window means are descriptive, without a universal pass threshold.
- **Performance** includes encode time, FPS, video bitrate, bytes, original-to-output file size ratio and media seconds per elapsed encoding second. Timing covers the full transcode call including encoder probes and retries. The listed encoder is the one that succeeded. Repeat on idle hardware for speed comparisons.

## Local tests

```sh
uv run --locked python -m unittest discover -s tests
uv run ruff check benchmark tests
uv run ruff format --check benchmark tests
```

These tests and benchmark runs are manual. The repository's existing Vitest suite also covers the Bun command's argument parsing and encoder behavior with a mocked FFmpeg process.

## Calibrate browser proxies

Use the local MP4 runner to compare encoders independently. The following plans use the prepared standard fixtures. Run them sequentially on an idle machine with Apple VideoToolbox access, or edit the encoder lists for software-only testing.

```sh
uv run python -m benchmark.sweep config/screen.json results/screen
uv run python -m benchmark.sweep config/validate.json results/validate
uv run python -m benchmark.sweep config/uhd.json results/uhd
uv run python -m benchmark.frontier results/screen
```

For [VA-API calibration](VAAPI.md), use a Linux host with VA-API support. Prepare the standard fixtures and the HD Nocturne crop described below. Only the screening plan needs the crop.

```sh
uv run python -m benchmark.sweep config/vaapi-screen.json results/va-screen
uv run python -m benchmark.sweep config/vaapi.json results/va-final
```

For [Intel Quick Sync calibration](QSV.md), use a host with a working QSV runtime. The screening plan uses the same HD crop. The replay compares the original `-global_quality 26` settings with three variable bitrate profiles. For QSV, an explicit `rate_scale` selects variable bitrate even at 1. Omit the scale and quality to measure the original settings.

```sh
uv run python -m benchmark.sweep config/qsv-screen.json results/q-screen
uv run python -m benchmark.sweep config/qsv.json results/q-final
```

For [NVENC calibration](NVENC.md), use a machine with H.264 and HEVC Main10 NVENC support and prepare all standard fixtures including both web clips. The first four plans screen settings. The last compares the original MP4 defaults with the three named profiles. Use a `cq` axis (0–51) only with a pinned NVENC encoder. Zero selects automatic quality. The worker accepts the equivalent `--cq` option. Named profiles cannot be combined with raw overrides.

```sh
uv run python -m benchmark.sweep config/nvenc-screen.json results/nvenc-screen
uv run python -m benchmark.sweep config/nvenc-natural.json results/nvenc-natural
uv run python -m benchmark.sweep config/nvenc-refine.json results/nvenc-refine
uv run python -m benchmark.sweep config/nvenc-hevc.json results/nvenc-hevc
uv run python -m benchmark.sweep config/nvenc.json results/nvenc
```

For [AMD AMF calibration](AMF.md), prepare the two native HD crops described there alongside the standard fixtures and web clips. An explicit `rate_scale` of 1 enables peak VBR for H.264 AMF. Omit the axis for the original H.264 QVBR comparison. HEVC always uses peak VBR.

```bash
uv run python -m benchmark.sweep config/amf-screen.json results/amf-screen
uv run python -m benchmark.sweep config/amf.json results/amf
```

For [Rockchip RKMPP verification](RKMPP.md), run the H.264 plan on a device with a working `h264_rkmpp` encoder. The public plan works without the local web clips.

```sh
uv run python -m benchmark.sweep config/rkmpp.json results/rkmpp
```

A plan contains a list of grids. Every field is an array. Each grid expands to the Cartesian product of its fields. Supply video IDs from videos.csv and encoder names from libx264, libx265, h264_videotoolbox, hevc_videotoolbox, h264_vaapi, hevc_vaapi, h264_qsv, hevc_qsv, h264_nvenc, hevc_nvenc, h264_amf, hevc_amf and h264_rkmpp. The encoder determines codec and acceleration. The benchmark restricts hardware detection to the requested encoder and fails the trial on software fallback. Normal worker detection order is unchanged. Exact duplicate input combinations are skipped. The optional top-level repeat count alternates forward and reverse order. Add --resume to the original sweep command after interruption. Keep the plan and code unchanged when resuming.

For the [high frame rate comparison](HIGH-FPS.md), prepare the [1080p Nocturne SDR crop](AMF.md#reproduction-and-limits), mixed grain fixture and web test1. Run `uv run python -m benchmark.sweep config/high-fps.json results/high-fps` on Apple silicon. The worker applies 1.2× at 50 fps and above before the source limit.

Use `rate_scale` in (0, 4] to multiply the reference bitrate before source and frame-rate constraints. The untuned 1.0 reference uses 2.5 Mbps at 720p, 4.5 Mbps at 1080p and 12 Mbps at 2160p for video. This is a rate-control input. A short file can exceed that average due to buffering and hardware behavior. Inspect actual bytes, including audio and container overhead. Unconstrained constant quality and the standalone absolute --maxrate override are excluded from sweeps. Software supports crf, bufsize and detail. Use `detail: ["grain"]` for grain tuning or `detail: ["dark"]` for adaptive quantization mode 3.

Open frontier.html for trade-offs and report.html for individual frames. The frontier compares matched sources, encoder, dimensions, transfer, frame timing, model and grain window within the sweep. It uses median bytes, successful-attempt FPS, mean and P5 VMAF, mean and P95 full-reference CAMBI, and distance from unit strength, fine strength and signed gain when all candidates have at least 10% grain coverage. This coverage cutoff is exploratory. Signed gain measures projection onto the source. It can penalize perceptually similar replacement grain. Inspect crops before deciding. Missing VMAF or CAMBI leaves a trial unscored. Use an HDR model for HDR VMAF and a separate matched reference for tone-mapped SDR. End-to-end FPS includes hardware probes and retries. Timing ranges on short clips are sensitive to startup cost and system load.

Use the frontier to shortlist candidates. Check held-out clips and repeats before adopting a profile. Treat changes below 10% throughput or inside overlapping timing ranges as inconclusive. Check grain and outliers separately. Check the playback bandwidth of High independently.

Use the quality axis to replay the production resolver. For example, run `uv run python -m benchmark.sweep config/replay.json results/replay`. Named profiles cannot be mixed with tuning overrides. See [calibration results](CALIBRATION.md) for the selection rationale.

### Compare storage and grain

Prepare two seconds from the same Nocturne shot at 24 fps. The HD version crops the right half at native resolution. The UHD version keeps the entire frame. Both use 10-bit 4:2:0 and sample the same wall. Allow about 1.5 GB for these inputs.

```sh
uv run benchmark prepare --video nocturne_dark_wall_sdr
for res in hd uhd; do
  filter="trim=start_frame=255:end_frame=375,setpts=PTS-STARTPTS,fps=24"
  if [ "$res" = hd ]; then filter="$filter,crop=1920:1080:1920:0"; fi
  ffmpeg -nostdin -v error -n -i videos/netflix/nocturne_dark_wall_sdr.mov \
    -vf "$filter,format=yuv420p10le" -strict -1 videos/netflix/wall-$res.y4m || exit 1
done
uv run python -m benchmark.sweep config/detail-production.json results/storage --encode-only
uv run python -m benchmark.sweep config/replay.json results/replay
```

Sweeps write `storage.csv` when comparing tuned profiles against an untuned grid in the same plan. Leave quality off the reference grid and omit all tuning overrides. The runner matches source ID and hash, encoder, output dimensions, frame count, frame rate and threads. It takes median MP4 bytes for repeats, divides the sum of tuned bytes by the matching reference total and reports the largest individual ratio. Check pair counts and failures.json for missing comparisons. Use `--encode-only` to skip quality analysis, then rerun the same command with `--resume` in place of `--encode-only` for full metrics.
