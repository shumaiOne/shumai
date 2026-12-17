import { existsSync } from 'node:fs'
import { link, mkdtemp, rm, stat } from 'node:fs/promises'
import { resolve, dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { VideoTranscoder, type MediaMetadata } from '@shumai/ffmpeg'
import { calculateEffectiveBitrateBps } from '@shumai/core/src/transcode/bitrate'
import { getHdrProxyRange, getVideoProxyCodecs } from '@shumai/core/src/transcode/video-proxy'
import {
  getTargetVideoResolutions,
  resolutionToDimensions,
  VIDEO_LADDER_ORDER,
} from './workflows/transcode-utils'

const string = { type: 'string' } as const
const presets = [
  'ultrafast',
  'superfast',
  'veryfast',
  'faster',
  'fast',
  'medium',
  'slow',
  'slower',
  'veryslow',
  'placebo',
]
function integer(value: string | undefined, name: string, max: number) {
  if (value === undefined) return
  if (!/^\d+$/.test(value) || Number(value) > max) throw new Error(`Invalid ${name} (0–${max})`)
  return Number(value)
}
function rate(value: string | undefined) {
  if (value === undefined) return
  if (!/^[1-9]\d{0,6}k$/.test(value))
    throw new Error('Bitrates must be positive kilobit rates, e.g. 12000k')
  return value
}
export function parseBenchmark(args: string[]) {
  const { values: v } = parseArgs({
    args,
    options: {
      input: string,
      output: string,
      codec: string,
      resolution: string,
      'hardware-acceleration': string,
      threads: string,
      crf: string,
      preset: string,
      maxrate: string,
      bufsize: string,
      json: { type: 'boolean' },
    },
  })
  if (!v.input || !v.output?.endsWith('.mp4'))
    throw new Error('Expected --input source.mov --output new.mp4')
  const codec = v.codec ?? 'h264'
  if (codec !== 'h264' && codec !== 'hevc') throw new Error('Expected h264 or hevc')
  const hardwareAcceleration = v['hardware-acceleration'] ?? 'off'
  if (hardwareAcceleration !== 'off' && hardwareAcceleration !== 'auto')
    throw new Error('Expected off or auto')
  if (v.resolution !== undefined && !VIDEO_LADDER_ORDER.some((r) => r === v.resolution))
    throw new Error('Unsupported resolution')
  if (v.preset !== undefined && !presets.includes(v.preset)) throw new Error('Unsupported preset')
  if (hardwareAcceleration === 'auto' && [v.preset, v.crf, v.bufsize].some((x) => x !== undefined))
    throw new Error('Preset, CRF and buffer overrides require software encoding')
  const maxrate = rate(v.maxrate)
  if (maxrate && Number.parseInt(maxrate, 10) < 50) throw new Error('Minimum maxrate is 50k')
  return {
    inputFile: resolve(v.input),
    outputFile: resolve(v.output),
    codec,
    hardwareAcceleration,
    resolution: v.resolution,
    threads: integer(v.threads, 'threads', 1024) ?? 0,
    crf: integer(v.crf, 'CRF', 51),
    preset: v.preset,
    maxrate,
    bufsize: rate(v.bufsize),
    json: v.json,
  } as const
}
type Settings = ReturnType<typeof parseBenchmark>

export function proxyOptions(source: MediaMetadata, settings: Settings) {
  const { inputFile, outputFile, codec, hardwareAcceleration, threads } = settings
  if (!getVideoProxyCodecs(codec, source).includes(codec))
    throw new Error('Main10 requires a compatible 10-bit or higher source')
  const { originalWidth: w, originalHeight: h } = source
  const resolution = settings.resolution ?? getTargetVideoResolutions('best_match', w, h)[1]
  const [width, height] = resolutionToDimensions(resolution, w, h)
  const toneMapToSdr = codec === 'h264' && Boolean(getHdrProxyRange(source.hdrType))
  return {
    inputFile,
    outputFile,
    codec,
    hardwareAcceleration,
    threads,
    width,
    height,
    toneMapToSdr,
    hdr: Boolean(source.isHdr && !toneMapToSdr),
    frameRate: source.frameRate || 30,
    sourceVideoBitrate: source.videoBitRate || source.bitRate,
    sourceIsHdr: source.isHdr,
    sourceHdrType: source.hdrType,
    sourceColorTransfer: source.colorTransfer,
    sourceColorPrimaries: source.colorPrimaries,
    sourceColorSpace: source.colorSpace,
    sourceRotation: source.rotation ?? 0,
    hdr10Metadata: source.hdr10Metadata,
    streamIndex: source.videoStreamIndex,
    audioStreamIndex: source.audioStreamIndex,
  }
}

// Only the local command may alter the final software encoder options.
export class BenchmarkEncoder extends VideoTranscoder {
  args: string[] = []
  constructor(private readonly settings: Settings) {
    super(
      { info: console.error, warn: console.error, debug: () => {} },
      settings.maxrate
        ? () => Number(settings.maxrate?.slice(0, -1)) * 1000
        : calculateEffectiveBitrateBps,
    )
  }
  protected override executeEncode(
    args: string[],
    options: Parameters<VideoTranscoder['executeEncode']>[1],
  ) {
    const { preset, crf, bufsize } = this.settings
    for (const [flag, value] of [
      ['-preset', preset],
      ['-crf', crf],
      ['-bufsize', bufsize],
    ] as const) {
      if (value === undefined) continue
      const i = args.indexOf(flag)
      if (i < 0) throw new Error('Unsupported override ' + flag)
      args[i + 1] = String(value)
    }
    this.args = args
    return super.executeEncode(args, options)
  }
}

export async function benchmark(args: string[]) {
  if (args.includes('--help')) {
    console.log(
      'benchmark --input FILE --output NEW.mp4 [--codec h264|hevc] [--resolution 480p|720p|1080p|1440p|2160p] [--hardware-acceleration off|auto] [--threads N] [--crf 0..51] [--preset NAME] [--maxrate 12000k] [--bufsize 24000k] [--json]',
    )
    return
  }
  const settings = parseBenchmark(args)
  if (existsSync(settings.outputFile))
    throw new Error('Output already exists: ' + settings.outputFile)
  const worker = new BenchmarkEncoder(settings)
  const source = await worker.getVideoInfo(settings.inputFile)
  const options = proxyOptions(source, settings)
  const tmp = await mkdtemp(join(dirname(settings.outputFile), '.benchmark-'))
  try {
    const outputFile = join(tmp, 'proxy.mp4')
    const start = performance.now()
    await worker.transcodeVideo({ ...options, outputFile })
    const encodingSeconds = (performance.now() - start) / 1000
    const media = await worker.getVideoInfo(outputFile)
    const value = (flag: string) => {
      const i = worker.args.indexOf(flag)
      return i < 0 ? undefined : worker.args[i + 1]
    }
    const encoder = value('-c:v')
    const result = {
      encoder,
      codec: settings.codec,
      videoCodec: media.videoCodec,
      width: media.originalWidth,
      height: media.originalHeight,
      bitDepth: media.videoBitDepth,
      frameRate: media.frameRate,
      frames: media.totalFrames,
      durationSeconds: media.duration,
      encodingSeconds,
      encodingFps: media.totalFrames / encodingSeconds,
      outputBytes: (await stat(outputFile)).size,
      actualBitrate: media.videoBitRate ?? media.bitRate,
      hardwareAcceleration: settings.hardwareAcceleration,
      threads: settings.threads,
      hardwareFallback: settings.hardwareAcceleration === 'auto' && encoder?.startsWith('libx'),
      preset: value('-preset'),
      crf: value('-crf') === undefined ? undefined : Number(value('-crf')),
      maxrate: value('-maxrate'),
      bufsize: value('-bufsize'),
      ffmpegArgs: ['-y', '-loglevel', 'warning', ...worker.args],
    }
    // Atomic no-clobber publication, even if the destination aliases the input.
    await link(outputFile, settings.outputFile)
    console.log(JSON.stringify(result, null, settings.json ? undefined : 2))
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}
