import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { getPlatformEncoderCandidates, HEVC_ENCODER_CONFIGS, VideoTranscoder } from './index'
import * as path from 'path'
import * as child_process from 'child_process'
import { execFile } from 'child_process'
import * as fs from 'fs'
import { tmpdir } from 'node:os'

vi.mock('child_process', () => ({ execFile: vi.fn() }))
const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() }
const transcodeService = new VideoTranscoder(logger, () => 2_500_000)
let tempDir: string
beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(tmpdir(), 'ffmpeg-test-'))
  vi.clearAllMocks()
})
afterEach(() => {
  vi.unstubAllGlobals()
  fs.rmSync(tempDir, { recursive: true, force: true })
})
describe('HEVC Main10 Hardware Acceleration', () => {
  let origHwDecode: string | undefined

  type FfmpegCallback = (err: Error | null, result: { stdout: string; stderr: string }) => void
  const calls = () => vi.mocked(child_process.execFile).mock.calls.map((c) => c[1] as string[])
  const filterOf = (args: string[]) => args[args.indexOf('-filter_complex') + 1]

  const mockExec = (handler: (args: string[], callIndex: number, cb: FfmpegCallback) => void) => {
    let callCount = 0
    vi.mocked(execFile).mockImplementation(
      (
        _cmd: unknown,
        args: unknown,
        optionsOrCallback: unknown,
        maybeCallback?: unknown,
      ): ReturnType<typeof child_process.execFile> => {
        callCount++
        const cb = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback) as
          FfmpegCallback | undefined
        if (cb) {
          handler(args as string[], callCount, cb)
        }
        return {} as ReturnType<typeof child_process.execFile>
      },
    )
  }

  beforeEach(() => {
    transcodeService.clearEncodersCache()
    origHwDecode = process.env.SHUMAI_HW_DECODE
    delete process.env.SHUMAI_HW_DECODE
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (origHwDecode === undefined) delete process.env.SHUMAI_HW_DECODE
    else process.env.SHUMAI_HW_DECODE = origHwDecode
  })

  it.each([
    {
      platform: 'darwin' as const,
      expected: ['hevc_videotoolbox', 'hevc_nvenc', 'hevc_qsv', 'hevc_amf'],
    },
    {
      platform: 'win32' as const,
      expected: ['hevc_nvenc', 'hevc_qsv', 'hevc_amf'],
    },
    {
      platform: 'linux' as const,
      expected: ['hevc_nvenc', 'hevc_vaapi', 'hevc_qsv', 'hevc_amf'],
    },
  ])('returns HEVC Main10 candidates for $platform', ({ platform, expected }) => {
    expect(getPlatformEncoderCandidates(platform, 'hevc')).toEqual(expected)
  })

  it('selectHevcEncoder returns libx265 without probing when hardwareAcceleration is off', async () => {
    const encoder = await transcodeService.selectHevcEncoder('off')
    expect(encoder).toEqual(HEVC_ENCODER_CONFIGS.libx265)
    expect(child_process.execFile).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'darwin picks hevc_videotoolbox',
      platform: 'darwin' as const,
      encodersOutput: ' V....D libx265\n V....D hevc_videotoolbox\n',
      expected: 'hevc_videotoolbox',
    },
    {
      name: 'linux picks hevc_nvenc first',
      platform: 'linux' as const,
      encodersOutput: ' V....D libx265\n V....D hevc_nvenc\n V....D hevc_vaapi\n',
      expected: 'hevc_nvenc',
    },
    {
      name: 'linux picks hevc_vaapi before hevc_qsv',
      platform: 'linux' as const,
      encodersOutput: ' V....D libx265\n V....D hevc_qsv\n V....D hevc_vaapi\n',
      expected: 'hevc_vaapi',
    },
    {
      name: 'win32 picks hevc_amf when only amf is present',
      platform: 'win32' as const,
      encodersOutput: ' V....D libx265\n V....D hevc_amf\n',
      expected: 'hevc_amf',
    },
    {
      name: 'falls back to libx265 when no hardware HEVC encoder is listed',
      platform: 'linux' as const,
      encodersOutput: ' V....D libx265\n V....D h264_nvenc\n',
      expected: 'libx265',
    },
  ])('selectHevcEncoder: $name', async ({ platform, encodersOutput, expected }) => {
    vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')
    mockExec((args, _n, cb) => {
      if (args[0] === '-encoders') {
        cb(null, { stdout: encodersOutput, stderr: '' })
      } else {
        cb(null, { stdout: '', stderr: '' })
      }
    })

    const encoder = await transcodeService.selectHevcEncoder('auto', platform)
    expect(encoder.name).toBe(expected)
  })

  it('selectHevcEncoder skips 8-bit-only hardware HEVC encoders that fail the 10-bit probe', async () => {
    vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')
    mockExec((args, _n, cb) => {
      if (args[0] === '-encoders') {
        cb(null, {
          stdout: ' V....D libx265\n V....D hevc_nvenc\n V....D hevc_vaapi\n',
          stderr: '',
        })
      } else if (args.includes('hevc_nvenc')) {
        cb(new Error('10 bit encode not supported'), { stdout: '', stderr: '' })
      } else {
        cb(null, { stdout: '', stderr: '' })
      }
    })

    const encoder = await transcodeService.selectHevcEncoder('auto', 'linux')
    expect(encoder.name).toBe('hevc_vaapi')
  })

  it('isEncoderUsable probes hevc_vaapi with 10-bit p010 upload and main10 profile', async () => {
    vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')
    mockExec((_args, _n, cb) => cb(null, { stdout: '', stderr: '' }))

    expect(await transcodeService.isEncoderUsable('hevc_vaapi')).toBe(true)
    expect(calls()[0]).toEqual(
      expect.arrayContaining([
        '-init_hw_device',
        'vaapi=accel:/dev/dri/renderD128',
        '-vf',
        'format=p010,hwupload',
        '-c:v',
        'hevc_vaapi',
        '-profile:v',
        'main10',
      ]),
    )
  })

  it('isEncoderUsable returns false for hevc_vaapi when no DRI device exists', async () => {
    vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue(null)
    expect(await transcodeService.isEncoderUsable('hevc_vaapi')).toBe(false)
    expect(child_process.execFile).not.toHaveBeenCalled()
  })

  it.each(['hevc_nvenc', 'hevc_videotoolbox', 'hevc_amf'])(
    'isEncoderUsable probes %s with p010le and main10 profile',
    async (encoder) => {
      mockExec((_args, _n, cb) => cb(null, { stdout: '', stderr: '' }))

      expect(await transcodeService.isEncoderUsable(encoder)).toBe(true)
      expect(calls()[0]).toEqual(
        expect.arrayContaining(['-pix_fmt', 'p010le', '-c:v', encoder, '-profile:v', 'main10']),
      )
    },
  )

  it('isEncoderUsable probes hevc_qsv on Linux with child_device, p010le, and main10 profile', async () => {
    const origPlatform = process.platform
    try {
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
      vi.spyOn(transcodeService, 'getDriDevice').mockReturnValue('/dev/dri/renderD128')
      mockExec((_args, _n, cb) => cb(null, { stdout: '', stderr: '' }))

      expect(await transcodeService.isEncoderUsable('hevc_qsv')).toBe(true)
      expect(calls()[0]).toEqual(
        expect.arrayContaining([
          '-init_hw_device',
          'qsv=hw,child_device=/dev/dri/renderD128',
          '-pix_fmt',
          'p010le',
          '-c:v',
          'hevc_qsv',
          '-profile:v',
          'main10',
        ]),
      )
    } finally {
      Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true })
    }
  })

  it.each([
    {
      encoderKey: 'hevc_nvenc',
      expectedArgs: [
        '-c:v',
        'hevc_nvenc',
        '-preset',
        'p4',
        '-profile:v',
        'main10',
        '-rc:v',
        'vbr',
        '-cq:v',
        '26',
        '-b:v',
        '0',
        '-pix_fmt',
        'p010le',
        '-tag:v',
        'hvc1',
      ],
    },
    {
      encoderKey: 'hevc_videotoolbox',
      expectedArgs: [
        '-c:v',
        'hevc_videotoolbox',
        '-profile:v',
        'main10',
        '-b:v',
        '2500k',
        '-pix_fmt',
        'p010le',
        '-tag:v',
        'hvc1',
      ],
    },
    {
      encoderKey: 'hevc_qsv',
      expectedArgs: [
        '-c:v',
        'hevc_qsv',
        '-preset',
        'fast',
        '-profile:v',
        'main10',
        '-global_quality',
        '26',
        '-pix_fmt',
        'p010le',
        '-tag:v',
        'hvc1',
      ],
    },
    {
      encoderKey: 'hevc_amf',
      expectedArgs: [
        '-c:v',
        'hevc_amf',
        '-quality',
        'balanced',
        '-profile:v',
        'main10',
        '-rc',
        'qvbr',
        '-qvbr_quality_level',
        '26',
        '-pix_fmt',
        'p010le',
        '-tag:v',
        'hvc1',
      ],
    },
    {
      encoderKey: 'hevc_vaapi',
      expectedArgs: [
        '-init_hw_device',
        'vaapi=accel:/dev/dri/renderD128',
        '-c:v',
        'hevc_vaapi',
        '-compression_level',
        '4',
        '-profile:v',
        'main10',
        '-rc_mode',
        '3',
        '-tag:v',
        'hvc1',
      ],
    },
  ])(
    'transcodeVideo encodes HDR10 PQ HEVC Main10 with $encoderKey using CPU decode + GPU encode',
    async ({ encoderKey, expectedArgs }) => {
      vi.spyOn(transcodeService, 'selectHevcEncoder').mockResolvedValue(
        HEVC_ENCODER_CONFIGS[encoderKey],
      )
      vi.spyOn(transcodeService, 'getDriDevice').mockReturnValue('/dev/dri/renderD128')
      mockExec((_args, _n, cb) => cb(null, { stdout: '', stderr: '' }))

      await transcodeService.transcodeVideo({
        inputFile: 'hdr10.mov',
        outputFile: path.join(tempDir, `${encoderKey}-pq.mp4`),
        width: 1280,
        height: 720,
        codec: 'hevc',
        hardwareAcceleration: 'auto',
        hdr: true,
        sourceIsHdr: true,
        sourceHdrType: 'pq',
        hdr10Metadata: {
          masterDisplay: 'G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,50)',
          maxCll: '1000,400',
        },
      })

      expect(calls()).toHaveLength(1)
      const args = calls()[0]
      expect(args).toEqual(expect.arrayContaining(expectedArgs))
      expect(args).toEqual(
        expect.arrayContaining([
          '-color_primaries',
          'bt2020',
          '-color_trc',
          'smpte2084',
          '-colorspace',
          'bt2020nc',
        ]),
      )
      expect(args).not.toContain('-hwaccel')
      expect(args).not.toContain('-x265-params')
      if (encoderKey === 'hevc_vaapi') {
        expect(filterOf(args)).toContain('format=p010,hwupload=extra_hw_frames=64')
        expect(args).not.toContain('-pix_fmt')
      }
    },
  )

  it('transcodeVideo uses 10-bit overlay and p010 hwupload with hevc_vaapi', async () => {
    vi.spyOn(transcodeService, 'selectHevcEncoder').mockResolvedValue(
      HEVC_ENCODER_CONFIGS.hevc_vaapi,
    )
    vi.spyOn(transcodeService, 'getDriDevice').mockReturnValue('/dev/dri/renderD128')
    mockExec((_args, _n, cb) => cb(null, { stdout: '', stderr: '' }))

    await transcodeService.transcodeVideo({
      inputFile: 'sdr10.mov',
      outputFile: path.join(tempDir, 'wm-vaapi-hevc.mp4'),
      width: 1280,
      height: 720,
      codec: 'hevc',
      overlayFile: 'watermark.png',
      hardwareAcceleration: 'auto',
    })

    const args = calls()[0]
    expect(args).not.toContain('-hwaccel')
    expect(filterOf(args)).toContain('overlay=0:0:format=yuv420p10')
    expect(filterOf(args)).toContain('format=p010,hwupload=extra_hw_frames=64')
    expect(args).toEqual(expect.arrayContaining(['-c:v', 'hevc_vaapi', '-tag:v', 'hvc1']))
  })

  it.each([
    {
      encoderKey: 'hevc_nvenc',
      expectedArgs: [
        '-c:v',
        'hevc_nvenc',
        '-profile:v',
        'main10',
        '-forced-idr',
        '1',
        '-tag:v',
        'hvc1',
      ],
      forbiddenArgs: ['-x265-params', '-crf'],
    },
    {
      encoderKey: 'hevc_vaapi',
      expectedArgs: [
        '-c:v',
        'hevc_vaapi',
        '-profile:v',
        'main10',
        '-rc_mode',
        '3',
        '-idr_interval',
        '0',
        '-tag:v',
        'hvc1',
      ],
      forbiddenArgs: ['-x265-params', '-pix_fmt'],
    },
    {
      encoderKey: 'hevc_qsv',
      expectedArgs: [
        '-c:v',
        'hevc_qsv',
        '-profile:v',
        'main10',
        '-idr_interval',
        '0',
        '-pix_fmt',
        'p010le',
        '-tag:v',
        'hvc1',
      ],
      forbiddenArgs: ['-x265-params'],
    },
    {
      encoderKey: 'hevc_amf',
      expectedArgs: [
        '-c:v',
        'hevc_amf',
        '-profile:v',
        'main10',
        '-pix_fmt',
        'p010le',
        '-tag:v',
        'hvc1',
      ],
      forbiddenArgs: ['-x265-params', '-crf'],
    },
    {
      encoderKey: 'hevc_videotoolbox',
      expectedArgs: [
        '-c:v',
        'hevc_videotoolbox',
        '-profile:v',
        'main10',
        '-pix_fmt',
        'p010le',
        '-tag:v',
        'hvc1',
      ],
      forbiddenArgs: ['-x265-params'],
    },
  ])(
    'transcodeHlsRendition encodes HLG HEVC Main10 with $encoderKey',
    async ({ encoderKey, expectedArgs, forbiddenArgs }) => {
      vi.spyOn(transcodeService, 'selectHevcEncoder').mockResolvedValue(
        HEVC_ENCODER_CONFIGS[encoderKey],
      )
      vi.spyOn(transcodeService, 'getDriDevice').mockReturnValue('/dev/dri/renderD128')
      mockExec((_args, _n, cb) => cb(null, { stdout: '', stderr: '' }))

      await transcodeService.transcodeHlsRendition({
        inputFile: 'hlg.mov',
        outputDir: path.join(tempDir, `hls-${encoderKey}`),
        width: 1280,
        height: 720,
        codec: 'hevc',
        hardwareAcceleration: 'auto',
        hdr: true,
        sourceIsHdr: true,
        sourceHdrType: 'hlg',
      })

      const args = calls()[0]
      expect(args).toEqual(expect.arrayContaining(expectedArgs))
      expect(args).toEqual(
        expect.arrayContaining([
          '-color_primaries',
          'bt2020',
          '-color_trc',
          'arib-std-b67',
          '-colorspace',
          'bt2020nc',
        ]),
      )
      for (const forbidden of forbiddenArgs) {
        expect(args).not.toContain(forbidden)
      }
    },
  )

  it('transcodeVideo uses 10-bit GPU decode for 10-bit SDR HEVC and falls back through SW decode to libx265', async () => {
    vi.spyOn(transcodeService, 'selectHevcEncoder').mockResolvedValue(
      HEVC_ENCODER_CONFIGS.hevc_vaapi,
    )
    vi.spyOn(transcodeService, 'getDriDevice').mockReturnValue('/dev/dri/renderD128')
    vi.spyOn(transcodeService, 'getVideoRotation').mockResolvedValue(0)

    const outputFile = path.join(tempDir, 'hevc-3tier-fallback.mp4')
    let existedBeforeRetry = true
    let existedBeforeSwFallback = true
    mockExec((_args, callIndex, cb) => {
      if (callIndex === 1) {
        fs.writeFileSync(outputFile, 'partial-hwdec')
        cb(new Error('hw decode failed'), { stdout: '', stderr: '' })
      } else if (callIndex === 2) {
        existedBeforeRetry = fs.existsSync(outputFile)
        fs.writeFileSync(outputFile, 'partial-vaapi')
        cb(new Error('vaapi encode failed'), { stdout: '', stderr: '' })
      } else {
        existedBeforeSwFallback = fs.existsSync(outputFile)
        cb(null, { stdout: '', stderr: '' })
      }
    })

    await transcodeService.transcodeVideo({
      inputFile: 'sdr10.mov',
      outputFile,
      width: 1920,
      height: 1080,
      codec: 'hevc',
      hardwareAcceleration: 'auto',
    })

    expect(calls()).toHaveLength(3)
    expect(existedBeforeRetry).toBe(false)
    expect(existedBeforeSwFallback).toBe(false)

    // 1st attempt: GPU decode + GPU scale (p010) + hevc_vaapi
    expect(calls()[0]).toEqual(
      expect.arrayContaining(['-hwaccel', 'vaapi', '-noautoscale', '-c:v', 'hevc_vaapi']),
    )
    expect(filterOf(calls()[0])).toContain('scale_vaapi=')
    expect(filterOf(calls()[0])).toContain('format=p010')

    // 2nd attempt: CPU decode + p010 hwupload + hevc_vaapi
    expect(calls()[1]).not.toContain('-hwaccel')
    expect(filterOf(calls()[1])).toContain('format=p010,hwupload=extra_hw_frames=64')
    expect(calls()[1]).toEqual(expect.arrayContaining(['-c:v', 'hevc_vaapi', '-tag:v', 'hvc1']))

    // 3rd attempt: software fallback to libx265 Main10
    expect(calls()[2]).toEqual(
      expect.arrayContaining([
        '-c:v',
        'libx265',
        '-profile:v',
        'main10',
        '-pix_fmt',
        'yuv420p10le',
        '-tag:v',
        'hvc1',
      ]),
    )
  })

  it('transcodeHlsRendition uses 10-bit GPU decode for 10-bit SDR HEVC and falls back to libx265', async () => {
    vi.spyOn(transcodeService, 'selectHevcEncoder').mockResolvedValue(
      HEVC_ENCODER_CONFIGS.hevc_nvenc,
    )
    vi.spyOn(transcodeService, 'getVideoRotation').mockResolvedValue(0)

    const outputDir = path.join(tempDir, 'hls-hevc-3tier-fallback')
    let segmentExistedBeforeRetry = true
    mockExec((_args, callIndex, cb) => {
      if (callIndex === 1) {
        fs.writeFileSync(path.join(outputDir, 'segment_000.m4s'), 'partial')
        cb(new Error('cuda decode failed'), { stdout: '', stderr: '' })
      } else if (callIndex === 2) {
        segmentExistedBeforeRetry = fs.existsSync(path.join(outputDir, 'segment_000.m4s'))
        cb(new Error('nvenc encode failed'), { stdout: '', stderr: '' })
      } else {
        cb(null, { stdout: '', stderr: '' })
      }
    })

    await transcodeService.transcodeHlsRendition({
      inputFile: 'sdr10.mov',
      outputDir,
      width: 1280,
      height: 720,
      codec: 'hevc',
      hardwareAcceleration: 'auto',
    })

    expect(calls()).toHaveLength(3)
    expect(segmentExistedBeforeRetry).toBe(false)
    expect(calls()[0]).toEqual(
      expect.arrayContaining(['-hwaccel', 'cuda', '-c:v', 'hevc_nvenc', '-tag:v', 'hvc1']),
    )
    expect(filterOf(calls()[0])).toContain('scale_cuda=')
    expect(filterOf(calls()[0])).toContain('format=p010le')
    expect(calls()[1]).not.toContain('-hwaccel')
    expect(calls()[1]).toEqual(
      expect.arrayContaining(['-c:v', 'hevc_nvenc', '-pix_fmt', 'p010le', '-tag:v', 'hvc1']),
    )
    expect(calls()[2]).toEqual(
      expect.arrayContaining([
        '-c:v',
        'libx265',
        '-profile:v',
        'main10',
        '-pix_fmt',
        'yuv420p10le',
        '-tag:v',
        'hvc1',
      ]),
    )
  })

  it('transcodeVideo does not fall back to libx265 when aborted', async () => {
    vi.spyOn(transcodeService, 'selectHevcEncoder').mockResolvedValue(
      HEVC_ENCODER_CONFIGS.hevc_nvenc,
    )
    vi.spyOn(transcodeService, 'getVideoRotation').mockResolvedValue(0)
    const controller = new AbortController()
    mockExec((_args, _n, cb) => {
      controller.abort()
      const err = new Error('The operation was aborted')
      err.name = 'AbortError'
      cb(err, { stdout: '', stderr: '' })
    })

    await expect(
      transcodeService.transcodeVideo({
        inputFile: 'sdr10.mov',
        outputFile: path.join(tempDir, 'hevc-abort.mp4'),
        width: 1280,
        height: 720,
        codec: 'hevc',
        hardwareAcceleration: 'auto',
        signal: controller.signal,
      }),
    ).rejects.toThrow('The operation was aborted')
    expect(calls()).toHaveLength(1)
  })

  it.each([{ mode: 'mp4' as const }, { mode: 'hls' as const }])(
    'keeps the probed non-default Linux render node for $mode CPU decode and GPU-decode retry with hevc_qsv',
    async ({ mode }) => {
      const origPlatform = process.platform
      try {
        Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
        vi.spyOn(transcodeService, 'selectHevcEncoder').mockResolvedValue(
          HEVC_ENCODER_CONFIGS.hevc_qsv,
        )
        vi.spyOn(transcodeService, 'getDriDevice').mockReturnValue('/dev/dri/renderD129')
        vi.spyOn(transcodeService, 'getVideoRotation').mockResolvedValue(0)

        // 1) HDR source uses CPU decode + QSV encode directly with the probed render node.
        mockExec((_args, _n, cb) => cb(null, { stdout: '', stderr: '' }))
        if (mode === 'mp4') {
          await transcodeService.transcodeVideo({
            inputFile: 'hdr10.mov',
            outputFile: path.join(tempDir, 'qsv-renderd129-hdr.mp4'),
            width: 1280,
            height: 720,
            codec: 'hevc',
            hardwareAcceleration: 'auto',
            hdr: true,
            sourceIsHdr: true,
            sourceHdrType: 'pq',
          })
        } else {
          await transcodeService.transcodeHlsRendition({
            inputFile: 'hdr10.mov',
            outputDir: path.join(tempDir, 'qsv-renderd129-hdr-hls'),
            width: 1280,
            height: 720,
            codec: 'hevc',
            hardwareAcceleration: 'auto',
            hdr: true,
            sourceIsHdr: true,
            sourceHdrType: 'pq',
          })
        }

        expect(calls()).toHaveLength(1)
        const hdrArgs = calls()[0]
        expect(hdrArgs).not.toContain('-hwaccel')
        expect(hdrArgs).toEqual(
          expect.arrayContaining([
            '-init_hw_device',
            'qsv=hw,child_device=/dev/dri/renderD129',
            '-c:v',
            'hevc_qsv',
          ]),
        )
        expect(hdrArgs.indexOf('-init_hw_device')).toBeLessThan(hdrArgs.indexOf('-i'))

        // 2) 10-bit SDR tries GPU decode first, then retries CPU decode on the same render node.
        vi.mocked(child_process.execFile).mockClear()
        mockExec((_args, callIndex, cb) => {
          if (callIndex === 1) {
            cb(new Error('qsv hw decode failed'), { stdout: '', stderr: '' })
          } else {
            cb(null, { stdout: '', stderr: '' })
          }
        })

        if (mode === 'mp4') {
          await transcodeService.transcodeVideo({
            inputFile: 'sdr10.mov',
            outputFile: path.join(tempDir, 'qsv-renderd129-retry.mp4'),
            width: 1280,
            height: 720,
            codec: 'hevc',
            hardwareAcceleration: 'auto',
          })
        } else {
          await transcodeService.transcodeHlsRendition({
            inputFile: 'sdr10.mov',
            outputDir: path.join(tempDir, 'qsv-renderd129-retry-hls'),
            width: 1280,
            height: 720,
            codec: 'hevc',
            hardwareAcceleration: 'auto',
          })
        }

        expect(calls()).toHaveLength(2)
        const hwArgs = calls()[0]
        expect(hwArgs).toEqual(
          expect.arrayContaining(['-hwaccel', 'qsv', '-qsv_device', '/dev/dri/renderD129']),
        )
        expect(filterOf(hwArgs)).toContain('scale_qsv=w=1280:h=720:mode=hq:format=p010le')
        expect(filterOf(hwArgs)).not.toContain('async_depth')

        const retryArgs = calls()[1]
        expect(retryArgs).not.toContain('-hwaccel')
        expect(retryArgs).toEqual(
          expect.arrayContaining([
            '-init_hw_device',
            'qsv=hw,child_device=/dev/dri/renderD129',
            '-c:v',
            'hevc_qsv',
          ]),
        )
        expect(retryArgs.indexOf('-init_hw_device')).toBeLessThan(retryArgs.indexOf('-i'))
      } finally {
        Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true })
      }
    },
  )
})
