import * as processRunner from '@shumai/ffmpeg/src/process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import {
  H264_ENCODER_CONFIGS,
  HEVC_ENCODER_CONFIGS,
  MediaProbe,
  VideoTranscoder,
  type MediaMetadata,
} from '@shumai/ffmpeg'
import { calculateEffectiveBitrateBps } from '@shumai/core/src/transcode/bitrate'
import { benchmark, BenchmarkEncoder, parseBenchmark, proxyOptions } from './benchmark'

const args = ['--input', 'input.mov', '--output', 'result.mp4']
const source: MediaMetadata = {
  originalWidth: 3840,
  originalHeight: 2160,
  bitRate: 80000000,
  frameRate: 60,
  totalFrames: 600,
  duration: 10,
  hasAudio: true,
  mimeType: 'video/quicktime',
  isHdr: true,
  hdrType: 'pq',
  videoBitDepth: 10,
  videoStreamIndex: 1,
  audioStreamIndex: 0,
}
class Recorder extends VideoTranscoder {
  args: string[] = []
  protected override async executeEncode(a: string[]) {
    this.args = a
  }
}
describe('local benchmark', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })
  it.each([
    ['--crf', '52'],
    ['--cq', '20'],
    ['--encoder', 'h264_nvenc'],
    ['--encoder', 'h264_amf'],
    ['--hardware-acceleration', 'auto', '--encoder', 'hevc_amf'],
    ['--hardware-acceleration', 'auto', '--encoder', 'h264_amf', '--cq', '20'],
    ['--encoder', 'h264_rkmpp'],
    ['--hardware-acceleration', 'auto', '--codec', 'hevc', '--encoder', 'hevc_rkmpp'],
    ['--hardware-acceleration', 'auto', '--codec', 'hevc', '--encoder', 'h264_rkmpp'],
    ['--hardware-acceleration', 'auto', '--encoder', 'h264_rkmpp', '--cq', '20'],
    ['--hardware-acceleration', 'auto', '--encoder', 'hevc_nvenc'],
    ['--hardware-acceleration', 'auto', '--encoder', 'h264_qsv', '--cq', '20'],
    ['--hardware-acceleration', 'auto', '--encoder', 'h264_nvenc', '--cq', '52'],
    [
      '--hardware-acceleration',
      'auto',
      '--encoder',
      'h264_nvenc',
      '--cq',
      '20',
      '--quality',
      'high',
    ],
    ['--speed', 'faster'],
    ['--quality', 'high', '--crf', '20'],
    ['--rate-scale', '0'],
    ['--rate-scale', '4.1'],
    ['--rate-scale', 'NaN'],
    ['--detail', 'unknown'],
    ['--detail', 'grain', '--quality', 'high'],
    ['--detail', 'dark', '--hardware-acceleration', 'auto'],
    ['--rate-scale', '0.5', '--maxrate', '5000k'],
    ['--encoder', 'libx265'],
    ['--encoder', 'h264_vaapi'],
    ['--encoder', 'h264_qsv'],
    ['--hardware-acceleration', 'auto', '--encoder', 'hevc_qsv'],
    ['--hardware-acceleration', 'auto', '--encoder', 'hevc_vaapi'],
    ['--hardware-acceleration', 'auto', '--codec', 'hevc', '--encoder', 'h264_vaapi'],
    ['--prio-speed', '1'],
    ['--hardware-acceleration', 'auto', '--encoder', 'h264_videotoolbox', '--realtime', '1'],
    ['--threads', '-1'],
    ['--preset', 'slow'],
    ['--resolution', '900p'],
    ['--maxrate', '0k'],
    ['--maxrate', '10k'],
    ['--codec', 'av1'],
    ['--hardware-acceleration', 'auto', '--crf', '20'],
    ['--bufsize', '2.3'],
  ])('rejects invalid %s', (...flags) => {
    expect(() => parseBenchmark([...args, ...flags])).toThrow()
  })
  it.each(['h264', 'hevc'])('uses production %s arguments without overrides', async (codec) => {
    const settings = parseBenchmark([...args, '--codec', codec])
    const opts = proxyOptions(source, settings)
    expect(opts).toMatchObject({
      width: 3840,
      height: 2160,
      frameRate: 60,
      hdr: codec === 'hevc',
      toneMapToSdr: codec === 'h264',
      streamIndex: 1,
      audioStreamIndex: 0,
    })
    const prod = new Recorder(console, calculateEffectiveBitrateBps)
    await prod.transcodeVideo(opts)
    const runner = new BenchmarkEncoder(settings)
    const execute = vi.spyOn(processRunner, 'runVideoEncode').mockResolvedValue(undefined)
    await runner.transcodeVideo(opts)
    expect(execute).toHaveBeenCalledOnce()
    expect(runner.args).toEqual(prod.args)
  })
  it('uses the production portrait ladder and rejects ineligible Main10', () => {
    const video = { ...source, originalWidth: 800, originalHeight: 1400, videoBitDepth: 8 }
    expect(proxyOptions(video, parseBenchmark(args))).toMatchObject({
      width: 732,
      height: 1280,
      codec: 'h264',
    })
    expect(() => proxyOptions(video, parseBenchmark([...args, '--codec', 'hevc']))).toThrow(
      'Main10',
    )
  })
  it('overrides software settings without duplicate flags', async () => {
    const flags = parseBenchmark([
      ...args,
      '--crf',
      '0',
      '--maxrate',
      '20000k',
      '--bufsize',
      '45000k',
      '--threads',
      '3',
    ])
    const runner = new BenchmarkEncoder(flags)
    vi.spyOn(processRunner, 'runVideoEncode').mockResolvedValue(undefined)
    await runner.transcodeVideo(proxyOptions(source, flags))
    for (const [key, value] of Object.entries({
      '-crf': '0',
      '-preset': 'fast',
      '-maxrate': '20000k',
      '-bufsize': '45000k',
      '-threads': '3',
    })) {
      expect(runner.args.filter((a) => a === key)).toHaveLength(1)
      expect(runner.args[runner.args.indexOf(key) + 1]).toBe(value)
    }
  })
  it.each([
    { codec: 'h264', detail: 'dark', expected: '-aq-mode 3' },
    { codec: 'hevc', detail: 'dark', expected: '-x265-params aq-mode=3:cll=0' },
    { codec: 'h264', detail: 'grain', expected: '-tune grain' },
    { codec: 'hevc', detail: 'grain', expected: '-tune grain' },
  ])(
    'tests $codec $detail above the original rate ceiling',
    async ({ codec, detail, expected }) => {
      const settings = parseBenchmark([
        ...args,
        '--codec',
        codec,
        '--rate-scale',
        '4',
        '--detail',
        detail,
      ])
      const runner = new BenchmarkEncoder(settings)
      vi.spyOn(processRunner, 'runVideoEncode').mockResolvedValue(undefined)
      await runner.transcodeVideo(proxyOptions(source, settings))
      expect(runner.args.join(' ')).toContain(expected)
      expect(runner.args.join(' ')).toContain('-maxrate 57600k -bufsize 115200k')
      if (codec === 'hevc')
        expect(runner.args.filter((arg) => arg === '-x265-params')).toHaveLength(1)
    },
  )
  it('replays a selected production profile', async () => {
    const settings = parseBenchmark([...args, '--quality', 'compact'])
    const runner = new BenchmarkEncoder(settings)
    vi.spyOn(processRunner, 'runVideoEncode').mockResolvedValue(undefined)
    await runner.transcodeVideo(proxyOptions(source, settings))
    expect(runner.args.join(' ')).toContain('-preset fast -crf 26 -bf 0 -maxrate 12000k')
  })
  it.each([
    { codec: 'h264', encoder: H264_ENCODER_CONFIGS.h264_vaapi },
    { codec: 'hevc', encoder: HEVC_ENCODER_CONFIGS.hevc_vaapi },
  ])('pins $codec VAAPI and rejects software fallback', async ({ codec, encoder }) => {
    const settings = parseBenchmark([
      ...args,
      '--hardware-acceleration',
      'auto',
      '--codec',
      codec,
      '--encoder',
      encoder.name,
      '--rate-scale',
      '1.15',
    ])
    const runner = new BenchmarkEncoder(settings)
    vi.spyOn(runner, 'getDriDevice').mockReturnValue('/dev/dri/renderD128')
    const select = vi
      .spyOn(runner, codec === 'h264' ? 'selectH264Encoder' : 'selectHevcEncoder')
      .mockResolvedValue(encoder)
    const execute = vi.spyOn(processRunner, 'runVideoEncode').mockResolvedValue(undefined)
    const options = proxyOptions({ ...source, isHdr: false, hdrType: undefined }, settings)
    await runner.transcodeVideo(options)
    expect(runner.args.join(' ')).toContain('-c:v ' + encoder.name)
    expect(runner.args.join(' ')).toContain('-rc_mode 3 -b:v 11421k -maxrate 16560k')
    const software = codec === 'h264' ? H264_ENCODER_CONFIGS.libx264 : HEVC_ENCODER_CONFIGS.libx265
    select.mockResolvedValue(software)
    await expect(runner.transcodeVideo(options)).rejects.toThrow(
      'Expected ' + encoder.name + ', got ' + software.name,
    )
    expect(execute).toHaveBeenCalledOnce()

    const dir = await mkdtemp(join(tmpdir(), 'bench-vaapi-'))
    try {
      select.mockResolvedValue(encoder)
      execute.mockClear().mockRejectedValue(new Error('VA-API encode failed'))
      await expect(
        runner.transcodeVideo({ ...options, sourceRotation: 90, outputFile: join(dir, 'out.mp4') }),
      ).rejects.toThrow('Expected ' + encoder.name + ', got ' + software.name)
      expect(execute).toHaveBeenCalledOnce()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
  it.each(['h264', 'hevc'] as const)(
    'pins %s QSV ahead of VA-API only for the benchmark',
    async (codec) => {
      const name = codec + '_qsv'
      const options = [...args, '--codec', codec, '--hardware-acceleration', 'auto']
      const pinned = [...options, '--encoder', name]
      const available = new Set([codec + '_vaapi', name])
      vi.spyOn(VideoTranscoder.prototype, 'getAvailableEncoders').mockResolvedValue(available)
      const runner = new BenchmarkEncoder(parseBenchmark(pinned))
      const probe = vi.spyOn(runner, 'isEncoderUsable').mockResolvedValue(true)
      expect((await runner.selectVideoEncoder(codec, 'auto', 'linux')).name).toBe(name)
      expect(probe).toHaveBeenCalledExactlyOnceWith(name)
      const auto = new BenchmarkEncoder(parseBenchmark(options))
      vi.spyOn(auto, 'isEncoderUsable').mockResolvedValue(true)
      expect((await auto.selectVideoEncoder(codec, 'auto', 'linux')).name).toBe(codec + '_vaapi')
      available.delete(name)
      expect(await runner.getAvailableEncoders()).toEqual(new Set())
      expect(parseBenchmark(pinned).tuning.rateScale).toBeUndefined()
      expect(parseBenchmark([...pinned, '--rate-scale', '1']).tuning.rateScale).toBe(1)
    },
  )
  it.each(['h264', 'hevc'] as const)(
    'pins %s NVENC and applies CQ during sweeps',
    async (codec) => {
      const name = codec + '_nvenc'
      const options = [
        ...args,
        '--codec',
        codec,
        '--hardware-acceleration',
        'auto',
        '--encoder',
        name,
      ]
      const settings = parseBenchmark([...options, '--cq', '18', '--rate-scale', '3'])
      const runner = new BenchmarkEncoder(settings)
      vi.spyOn(VideoTranscoder.prototype, 'getAvailableEncoders').mockResolvedValue(
        new Set([name, codec + '_vaapi']),
      )
      vi.spyOn(runner, 'isEncoderUsable').mockResolvedValue(true)
      const pinned = await runner.selectVideoEncoder(codec, 'auto', 'linux')
      expect(pinned.name).toBe(name)
      const select = vi
        .spyOn(runner, codec === 'h264' ? 'selectH264Encoder' : 'selectHevcEncoder')
        .mockResolvedValue(pinned)
      const execute = vi.spyOn(processRunner, 'runVideoEncode').mockResolvedValue(undefined)
      const opts = proxyOptions(source, settings)
      await runner.transcodeVideo(opts)
      expect(runner.args.join(' ')).toContain('-cq:v 18 -b:v 0 -maxrate 43200k')
      select.mockResolvedValue(
        codec === 'h264' ? H264_ENCODER_CONFIGS.libx264 : HEVC_ENCODER_CONFIGS.libx265,
      )
      await expect(runner.transcodeVideo(opts)).rejects.toThrow('Expected ' + name)
      expect(execute).toHaveBeenCalledOnce()
    },
  )
  it.each(['h264', 'hevc'] as const)(
    'pins %s AMF ahead of VA-API only in a benchmark',
    async (codec) => {
      const name = codec + '_amf'
      const options = [
        ...args,
        '--codec',
        codec,
        '--hardware-acceleration',
        'auto',
        '--encoder',
        name,
      ]
      const settings = parseBenchmark([...options, '--rate-scale', '1'])
      const runner = new BenchmarkEncoder(settings)
      vi.spyOn(VideoTranscoder.prototype, 'getAvailableEncoders').mockResolvedValue(
        new Set([name, codec + '_vaapi']),
      )
      vi.spyOn(runner, 'isEncoderUsable').mockResolvedValue(true)
      const pinned = await runner.selectVideoEncoder(codec, 'auto', 'linux')
      expect(pinned.name).toBe(name)
      const select = vi
        .spyOn(runner, codec === 'h264' ? 'selectH264Encoder' : 'selectHevcEncoder')
        .mockResolvedValue(pinned)
      const execute = vi.spyOn(processRunner, 'runVideoEncode').mockResolvedValue(undefined)
      const opts = proxyOptions(source, settings)
      await runner.transcodeVideo(opts)
      expect(runner.args.join(' ')).toContain('-rc vbr_peak')
      expect(runner.args.join(' ')).toContain('-maxrate 14400k -bufsize 28800k')
      select.mockResolvedValue(
        codec === 'h264' ? H264_ENCODER_CONFIGS.libx264 : HEVC_ENCODER_CONFIGS.libx265,
      )
      await expect(runner.transcodeVideo(opts)).rejects.toThrow('Expected ' + name)
      expect(execute).toHaveBeenCalledOnce()
    },
  )
  it.each([H264_ENCODER_CONFIGS.h264_videotoolbox, H264_ENCODER_CONFIGS.h264_rkmpp])(
    'pins $name and rejects silent software fallback',
    async (encoder) => {
      const settings = parseBenchmark([
        ...args,
        '--hardware-acceleration',
        'auto',
        '--encoder',
        encoder.name,
        '--rate-scale',
        '0.5',
      ])
      const runner = new BenchmarkEncoder(settings)
      const select = vi.spyOn(runner, 'selectH264Encoder').mockResolvedValue(encoder)
      const execute = vi.spyOn(processRunner, 'runVideoEncode').mockResolvedValue(undefined)
      const options = proxyOptions(source, settings)
      await runner.transcodeVideo(options)
      expect(runner.args.join(' ')).toContain('-b:v 7200k')
      expect(runner.args).not.toContain('-prio_speed')
      expect(runner.args).not.toContain('-realtime')
      expect(runner.attempts).toBe(1)
      select.mockResolvedValue(H264_ENCODER_CONFIGS.libx264)
      await expect(runner.transcodeVideo(options)).rejects.toThrow(
        'Expected ' + encoder.name + ', got libx264',
      )
      expect(execute).toHaveBeenCalledOnce()
    },
  )
  it('removes partial files on encoder failure', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bench-fail-'))
    vi.spyOn(MediaProbe.prototype, 'getVideoInfo').mockResolvedValue(source)
    vi.spyOn(BenchmarkEncoder.prototype, 'transcodeVideo').mockImplementation(async (p) => {
      await writeFile(p.outputFile, 'partial')
      throw new Error('encode failed')
    })
    try {
      await expect(
        benchmark(['--input', 'input.mov', '--output', join(dir, 'target.mp4')]),
      ).rejects.toThrow('encode failed')
      expect(await readdir(dir)).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
  it('reports the actual budget for an absolute override', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bench-rate-'))
    vi.spyOn(MediaProbe.prototype, 'getVideoInfo').mockResolvedValue(source)
    vi.spyOn(processRunner, 'runVideoEncode').mockImplementation(async (args) => {
      await writeFile(args[args.length - 1], 'encoded')
    })
    const print = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await benchmark([
        '--input',
        'input.mov',
        '--output',
        join(dir, 'target.mp4'),
        '--json',
        '--maxrate',
        '5000k',
      ])
      expect(JSON.parse(print.mock.calls[0][0])).toMatchObject({
        budgetBps: 5000000,
        preset: 'fast',
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
  it('publishes the finished file once and refuses existing destinations', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'benchmark-'))
    const file = join(dir, 'target.mp4')
    const argv = ['--input', 'source', '--output', file, '--json']
    const print = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(BenchmarkEncoder.prototype, 'transcodeVideo').mockImplementation(async (p) => {
      await writeFile(p.outputFile, 'proxy')
    })
    const probe = vi.spyOn(MediaProbe.prototype, 'getVideoInfo')
    probe.mockResolvedValue(source)
    try {
      await benchmark(argv)
      expect(JSON.parse(print.mock.calls[0][0])).toMatchObject({ outputBytes: 5 })
      await writeFile(file, 'keep')
      await expect(benchmark(argv)).rejects.toThrow()
      expect(await readFile(file, 'utf8')).toBe('keep')
      expect(await readdir(dir)).toEqual(['target.mp4'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
