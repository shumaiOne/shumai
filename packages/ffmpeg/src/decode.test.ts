import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  H264_ENCODER_CONFIGS,
  isHwDecodeEnabled,
  getHwDecodeStallTimeoutMs,
  HW_DECODE_CONFIGS,
  VideoTranscoder,
} from './index'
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
describe('Hardware decode', () => {
  let origHwDecode: string | undefined
  let origStall: string | undefined

  type FfmpegCallback = (err: Error | null, result: { stdout: string; stderr: string }) => void

  // execFile is called as (cmd, args, cb) or (cmd, args, options, cb); the
  // GPU-decode attempt always passes options (signal + SIGKILL watchdog).
  const callbackOf = (optionsOrCallback: unknown, maybeCallback?: unknown) =>
    (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback) as FfmpegCallback

  const mockFfmpeg = (onCall: (n: number, cb: FfmpegCallback, options: unknown) => void) =>
    vi
      .mocked(execFile)
      .mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          optionsOrCallback: unknown,
          maybeCallback?: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const n = vi.mocked(execFile).mock.calls.length
          onCall(n, callbackOf(optionsOrCallback, maybeCallback), optionsOrCallback)
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

  const failOn =
    (...failing: number[]) =>
    (n: number, cb: FfmpegCallback) =>
      failing.includes(n)
        ? cb(new Error(`ffmpeg failed on call ${n}`), { stdout: '', stderr: '' })
        : cb(null, { stdout: '', stderr: '' })

  const calls = () => vi.mocked(child_process.execFile).mock.calls.map((c) => c[1] as string[])
  const filterOf = (args: string[]) => args[args.indexOf('-filter_complex') + 1]
  const vaapiScale = (w: number, h: number) => HW_DECODE_CONFIGS.h264_vaapi!.scaleFilter(w, h)
  const nvencScale = (w: number, h: number) => HW_DECODE_CONFIGS.h264_nvenc!.scaleFilter(w, h)
  const qsvScale = (w: number, h: number) => HW_DECODE_CONFIGS.h264_qsv!.scaleFilter(w, h)
  const rkmppScale = (w: number, h: number) => HW_DECODE_CONFIGS.h264_rkmpp!.scaleFilter(w, h)

  beforeEach(() => {
    transcodeService.clearEncodersCache()
    origHwDecode = process.env.SHUMAI_HW_DECODE
    origStall = process.env.SHUMAI_HW_DECODE_STALL_TIMEOUT
    delete process.env.SHUMAI_HW_DECODE
    delete process.env.SHUMAI_HW_DECODE_STALL_TIMEOUT
    vi.spyOn(transcodeService, 'selectH264Encoder').mockResolvedValue(
      H264_ENCODER_CONFIGS.h264_vaapi,
    )
    vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')
    vi.spyOn(transcodeService, 'getDriDevice').mockReturnValue('/dev/dri/renderD128')
    vi.spyOn(transcodeService, 'getVideoRotation').mockResolvedValue(0)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (origHwDecode === undefined) delete process.env.SHUMAI_HW_DECODE
    else process.env.SHUMAI_HW_DECODE = origHwDecode
    if (origStall === undefined) delete process.env.SHUMAI_HW_DECODE_STALL_TIMEOUT
    else process.env.SHUMAI_HW_DECODE_STALL_TIMEOUT = origStall
  })

  it('isHwDecodeEnabled should default to true and honor false/0/off', () => {
    expect(isHwDecodeEnabled()).toBe(true)
    for (const value of ['false', '0', 'off', ' FALSE ']) {
      process.env.SHUMAI_HW_DECODE = value
      expect(isHwDecodeEnabled()).toBe(false)
    }
    process.env.SHUMAI_HW_DECODE = 'true'
    expect(isHwDecodeEnabled()).toBe(true)
  })

  it('getHwDecodeStallTimeoutMs should default to 120s and honor SHUMAI_HW_DECODE_STALL_TIMEOUT', () => {
    expect(getHwDecodeStallTimeoutMs()).toBe(120_000)
    process.env.SHUMAI_HW_DECODE_STALL_TIMEOUT = '30'
    expect(getHwDecodeStallTimeoutMs()).toBe(30_000)
    process.env.SHUMAI_HW_DECODE_STALL_TIMEOUT = 'nope'
    expect(getHwDecodeStallTimeoutMs()).toBe(120_000)
  })

  it('should have hardware decode configs for h264 and hevc backends', () => {
    expect(Object.keys(HW_DECODE_CONFIGS)).toEqual([
      'h264_nvenc',
      'h264_qsv',
      'h264_vaapi',
      'h264_rkmpp',
      'hevc_nvenc',
      'hevc_qsv',
      'hevc_vaapi',
    ])
    expect(nvencScale(1920, 1080)).toBe(
      'scale_cuda=w=1920:h=1080:force_original_aspect_ratio=decrease:force_divisible_by=2:format=nv12',
    )
    expect(qsvScale(1920, 1080)).toBe('scale_qsv=w=1920:h=1080:mode=hq:format=nv12')
    expect(vaapiScale(1920, 1080)).toBe(
      'scale_vaapi=w=1920:h=1080:force_original_aspect_ratio=decrease:force_divisible_by=2:format=nv12:mode=hq',
    )
    expect(rkmppScale(1920, 1080)).toBe(
      'scale_rkrga=w=1920:h=1080:format=nv12:afbc=1:async_depth=4',
    )
    expect(HW_DECODE_CONFIGS.hevc_nvenc!.scaleFilter(1920, 1080)).toBe(
      'scale_cuda=w=1920:h=1080:force_original_aspect_ratio=decrease:force_divisible_by=2:format=p010le',
    )
    expect(HW_DECODE_CONFIGS.hevc_qsv!.scaleFilter(1920, 1080)).toBe(
      'scale_qsv=w=1920:h=1080:mode=hq:format=p010le',
    )
    expect(HW_DECODE_CONFIGS.hevc_vaapi!.scaleFilter(1920, 1080)).toBe(
      'scale_vaapi=w=1920:h=1080:force_original_aspect_ratio=decrease:force_divisible_by=2:format=p010:mode=hq',
    )
    expect(HW_DECODE_CONFIGS.h264_qsv!.getInputArgs!('/dev/dri/renderD128')).toEqual([
      '-hwaccel',
      'qsv',
      '-hwaccel_output_format',
      'qsv',
      '-async_depth',
      '4',
      '-threads',
      '1',
      '-qsv_device',
      '/dev/dri/renderD128',
    ])
    expect(HW_DECODE_CONFIGS.hevc_qsv!.getInputArgs!('/dev/dri/renderD128')).toEqual([
      '-hwaccel',
      'qsv',
      '-hwaccel_output_format',
      'qsv',
      '-async_depth',
      '4',
      '-threads',
      '1',
      '-qsv_device',
      '/dev/dri/renderD128',
    ])
    expect(HW_DECODE_CONFIGS.h264_qsv!.getInputArgs!()).toEqual([
      '-hwaccel',
      'qsv',
      '-hwaccel_output_format',
      'qsv',
      '-async_depth',
      '4',
      '-threads',
      '1',
    ])
  })

  it('transcodeVideo should decode and scale on the GPU by default with vaapi', async () => {
    mockFfmpeg(failOn())
    const loggerSpy = vi.spyOn(logger, 'info')

    await transcodeService.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile: path.join(tempDir, 'out_hwdec.mp4'),
      width: 1280,
      height: 720,
      frameRate: 24,
      hardwareAcceleration: 'auto',
      sourceVideoBitrate: 600_000,
      sourceRotation: 0,
    })

    expect(calls()).toHaveLength(1)
    const args = calls()[0]
    expect(args).toEqual(
      expect.arrayContaining([
        '-init_hw_device',
        'vaapi=accel:/dev/dri/renderD128',
        '-hwaccel',
        'vaapi',
        '-hwaccel_device',
        'accel',
        '-hwaccel_output_format',
        'vaapi',
        '-noautoscale',
        '-c:v',
        'h264_vaapi',
        '-rc_mode',
        '3',
      ]),
    )
    // hwaccel options must precede the input; -noautoscale is an output option
    expect(args.indexOf('-hwaccel')).toBeLessThan(args.indexOf('-i'))
    expect(args.indexOf('-noautoscale')).toBeGreaterThan(args.indexOf('-filter_complex'))
    expect(filterOf(args)).toBe(`[0:V]${vaapiScale(1280, 720)},fps=24[vout]`)
    expect(filterOf(args)).not.toContain('hwupload')
    expect(args).not.toContain('-pix_fmt')
    // the GPU attempt runs under the stall watchdog
    expect(vi.mocked(child_process.execFile).mock.calls[0][2]).toEqual(
      expect.objectContaining({ killSignal: 'SIGKILL', signal: expect.any(AbortSignal) }),
    )
    expect(loggerSpy).toHaveBeenCalledWith(
      expect.objectContaining({ encoder: 'h264_vaapi', hwDecode: true }),
      'Starting video transcoding',
    )
  })

  it('transcodeVideo should decode and scale on the GPU by default with nvenc', async () => {
    vi.mocked(transcodeService.selectH264Encoder).mockResolvedValue(H264_ENCODER_CONFIGS.h264_nvenc)
    mockFfmpeg(failOn())
    const loggerSpy = vi.spyOn(logger, 'info')

    await transcodeService.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile: path.join(tempDir, 'out_hwdec_nvenc.mp4'),
      width: 1280,
      height: 720,
      frameRate: 24,
      hardwareAcceleration: 'auto',
      sourceVideoBitrate: 600_000,
      sourceRotation: 0,
    })

    expect(calls()).toHaveLength(1)
    const args = calls()[0]
    expect(args).toEqual(
      expect.arrayContaining([
        '-hwaccel',
        'cuda',
        '-hwaccel_output_format',
        'cuda',
        '-threads',
        '1',
        '-noautoscale',
        '-c:v',
        'h264_nvenc',
      ]),
    )
    expect(args.indexOf('-hwaccel')).toBeLessThan(args.indexOf('-i'))
    expect(args.indexOf('-noautoscale')).toBeGreaterThan(args.indexOf('-filter_complex'))
    expect(filterOf(args)).toBe(`[0:V]${nvencScale(1280, 720)},fps=24[vout]`)
    expect(filterOf(args)).not.toContain('hwupload')
    expect(args).not.toContain('-pix_fmt')
    expect(loggerSpy).toHaveBeenCalledWith(
      expect.objectContaining({ encoder: 'h264_nvenc', hwDecode: true }),
      'Starting video transcoding',
    )
  })

  it('transcodeVideo should decode and scale on the GPU by default with qsv', async () => {
    vi.mocked(transcodeService.selectH264Encoder).mockResolvedValue(H264_ENCODER_CONFIGS.h264_qsv)
    mockFfmpeg(failOn())
    const loggerSpy = vi.spyOn(logger, 'info')

    await transcodeService.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile: path.join(tempDir, 'out_hwdec_qsv.mp4'),
      width: 1280,
      height: 720,
      frameRate: 24,
      hardwareAcceleration: 'auto',
      sourceVideoBitrate: 600_000,
      sourceRotation: 0,
    })

    expect(calls()).toHaveLength(1)
    const args = calls()[0]
    expect(args).toEqual(
      expect.arrayContaining([
        '-hwaccel',
        'qsv',
        '-hwaccel_output_format',
        'qsv',
        '-async_depth',
        '4',
        '-threads',
        '1',
        '-noautoscale',
        '-c:v',
        'h264_qsv',
      ]),
    )
    expect(args).toContain('-qsv_device')
    expect(args).toContain('/dev/dri/renderD128')
    expect(args.indexOf('-hwaccel')).toBeLessThan(args.indexOf('-i'))
    expect(args.indexOf('-noautoscale')).toBeGreaterThan(args.indexOf('-filter_complex'))
    expect(filterOf(args)).toBe(`[0:V]${qsvScale(1280, 720)},fps=24[vout]`)
    expect(filterOf(args)).not.toContain('hwupload')
    expect(args).not.toContain('-pix_fmt')
    expect(loggerSpy).toHaveBeenCalledWith(
      expect.objectContaining({ encoder: 'h264_qsv', hwDecode: true }),
      'Starting video transcoding',
    )
  })

  it('transcodeVideo should decode and scale on the GPU by default with rkmpp', async () => {
    vi.mocked(transcodeService.selectH264Encoder).mockResolvedValue(H264_ENCODER_CONFIGS.h264_rkmpp)
    mockFfmpeg(failOn())
    const loggerSpy = vi.spyOn(logger, 'info')

    await transcodeService.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile: path.join(tempDir, 'out_hwdec_rkmpp.mp4'),
      width: 1280,
      height: 720,
      frameRate: 24,
      hardwareAcceleration: 'auto',
      sourceVideoBitrate: 600_000,
      sourceRotation: 0,
    })

    expect(calls()).toHaveLength(1)
    const args = calls()[0]
    expect(args).toEqual(
      expect.arrayContaining([
        '-hwaccel',
        'rkmpp',
        '-hwaccel_output_format',
        'drm_prime',
        '-afbc',
        'rga',
        '-noautoscale',
        '-c:v',
        'h264_rkmpp',
      ]),
    )
    expect(args.indexOf('-hwaccel')).toBeLessThan(args.indexOf('-i'))
    expect(args.indexOf('-noautoscale')).toBeGreaterThan(args.indexOf('-filter_complex'))
    expect(filterOf(args)).toBe(`[0:V]${rkmppScale(1280, 720)},fps=24[vout]`)
    expect(filterOf(args)).not.toContain('hwupload')
    expect(args).not.toContain('-pix_fmt')
    expect(loggerSpy).toHaveBeenCalledWith(
      expect.objectContaining({ encoder: 'h264_rkmpp', hwDecode: true }),
      'Starting video transcoding',
    )
  })

  it('transcodeVideo should fall back to software decode when qsv has no DRI device on Linux', async () => {
    const origPlatform = process.platform
    try {
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
      vi.mocked(transcodeService.selectH264Encoder).mockResolvedValue(H264_ENCODER_CONFIGS.h264_qsv)
      vi.spyOn(transcodeService, 'getDriDevice').mockReturnValue(null)
      vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue(null)
      mockFfmpeg(failOn())

      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile: path.join(tempDir, 'out_hwdec_qsv_no_dri.mp4'),
        width: 1280,
        height: 720,
        hardwareAcceleration: 'auto',
      })

      expect(calls()).toHaveLength(1)
      expect(calls()[0]).not.toContain('-hwaccel')
      expect(calls()[0]).toContain('h264_qsv')
    } finally {
      Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true })
    }
  })

  it('transcodeVideo should use the provided sourceRotation instead of probing', async () => {
    mockFfmpeg(failOn())

    await transcodeService.transcodeVideo({
      inputFile: 'portrait.mov',
      outputFile: path.join(tempDir, 'out_hwdec_rotation_param.mp4'),
      width: 1080,
      height: 1920,
      hardwareAcceleration: 'auto',
      sourceRotation: -90,
    })

    expect(transcodeService.getVideoRotation).not.toHaveBeenCalled()
    expect(calls()[0]).not.toContain('-hwaccel')
    expect(filterOf(calls()[0])).toContain('hwupload')
  })

  it('transcodeVideo should probe rotation when sourceRotation is not provided', async () => {
    vi.mocked(transcodeService.getVideoRotation).mockResolvedValue(90)
    mockFfmpeg(failOn())

    await transcodeService.transcodeVideo({
      inputFile: 'portrait.mov',
      outputFile: path.join(tempDir, 'out_hwdec_rotated.mp4'),
      width: 1080,
      height: 1920,
      hardwareAcceleration: 'auto',
    })

    expect(transcodeService.getVideoRotation).toHaveBeenCalledWith('portrait.mov', undefined)
    expect(calls()).toHaveLength(1)
    expect(calls()[0]).not.toContain('-hwaccel')
    expect(filterOf(calls()[0])).toContain('hwupload')
  })

  it('transcodeVideo should retry with software decode + hardware encode when GPU decode fails', async () => {
    const outputFile = path.join(tempDir, 'out_hwdec_retry.mp4')
    mockFfmpeg(failOn(1))
    const warnSpy = vi.spyOn(logger, 'warn')

    await transcodeService.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      hardwareAcceleration: 'auto',
    })

    expect(calls()).toHaveLength(2)
    expect(calls()[0]).toContain('-hwaccel')
    expect(calls()[1]).not.toContain('-hwaccel')
    expect(calls()[1]).not.toContain('-noautoscale')
    expect(calls()[1]).toContain('h264_vaapi')
    expect(filterOf(calls()[1])).toContain('format=nv12,hwupload=extra_hw_frames=64')
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({ encoder: 'h264_vaapi', outputFile }),
      'Hardware decode failed; retrying with software decode and hardware encode',
    )
  })

  it('transcodeVideo should kill a stalled GPU decode attempt and fall back', async () => {
    process.env.SHUMAI_HW_DECODE_STALL_TIMEOUT = '0.05'
    const outputFile = path.join(tempDir, 'out_hwdec_stall.mp4')
    const warnSpy = vi.spyOn(logger, 'warn')
    let killSignal: unknown
    mockFfmpeg((n, cb, options) => {
      if (n === 1) {
        // simulate a hung ffmpeg: never exits on its own, only when killed
        const opts = options as { signal: AbortSignal; killSignal: string }
        killSignal = opts.killSignal
        opts.signal.addEventListener('abort', () => {
          const err = new Error('The operation was aborted')
          err.name = 'AbortError'
          cb(err, { stdout: '', stderr: '' })
        })
      } else {
        cb(null, { stdout: '', stderr: '' })
      }
    })

    await transcodeService.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      hardwareAcceleration: 'auto',
    })

    expect(killSignal).toBe('SIGKILL')
    expect(calls()).toHaveLength(2)
    expect(calls()[1]).not.toContain('-hwaccel')
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        err: expect.objectContaining({ message: expect.stringContaining('made no progress') }),
      }),
      'Hardware decode failed; retrying with software decode and hardware encode',
    )
  })

  it('transcodeVideo should fall back to libx264 when GPU decode and vaapi encode both fail', async () => {
    const outputFile = path.join(tempDir, 'out_hwdec_x264.mp4')
    let existedBeforeRetry = true
    mockFfmpeg((n, cb) => {
      if (n === 1) {
        fs.writeFileSync(outputFile, 'partial video data')
        cb(new Error('hw decode failed'), { stdout: '', stderr: '' })
      } else if (n === 2) {
        existedBeforeRetry = fs.existsSync(outputFile)
        cb(new Error('vaapi encode failed'), { stdout: '', stderr: '' })
      } else {
        cb(null, { stdout: '', stderr: '' })
      }
    })

    await transcodeService.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      hardwareAcceleration: 'auto',
    })

    expect(calls()).toHaveLength(3)
    expect(existedBeforeRetry).toBe(false)
    expect(calls()[0]).toContain('-hwaccel')
    expect(calls()[1]).toContain('h264_vaapi')
    expect(calls()[1]).not.toContain('-hwaccel')
    expect(calls()[2]).toContain('libx264')
  })

  it('transcodeVideo should not retry when the GPU decode attempt was aborted by the caller', async () => {
    const abortController = new AbortController()
    mockFfmpeg((_n, cb) => {
      abortController.abort()
      const abortErr = new Error('The operation was aborted')
      abortErr.name = 'AbortError'
      cb(abortErr, { stdout: '', stderr: '' })
    })

    await expect(
      transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile: path.join(tempDir, 'out_hwdec_abort.mp4'),
        width: 1280,
        height: 720,
        hardwareAcceleration: 'auto',
        signal: abortController.signal,
      }),
    ).rejects.toThrow('aborted')
    expect(vi.mocked(child_process.execFile)).toHaveBeenCalledTimes(1)
  })

  it('transcodeVideo should keep software decode for watermark overlays', async () => {
    mockFfmpeg(failOn())

    await transcodeService.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile: path.join(tempDir, 'out_hwdec_overlay.mp4'),
      width: 1280,
      height: 720,
      overlayFile: 'overlay.png',
      hardwareAcceleration: 'auto',
    })

    expect(calls()).toHaveLength(1)
    expect(calls()[0]).not.toContain('-hwaccel')
    expect(filterOf(calls()[0])).toContain('overlay=0:0')
    expect(filterOf(calls()[0])).toContain('hwupload')
  })

  it('transcodeVideo should keep software decode for HDR sources', async () => {
    mockFfmpeg(failOn())

    await transcodeService.transcodeVideo({
      inputFile: 'input.mov',
      outputFile: path.join(tempDir, 'out_hwdec_hdr.mp4'),
      width: 1920,
      height: 1080,
      sourceHdrType: 'pq',
      hardwareAcceleration: 'auto',
    })

    expect(calls()[0]).not.toContain('-hwaccel')
    expect(filterOf(calls()[0])).toContain('hwupload')
  })

  it('transcodeVideo should keep software decode when SHUMAI_HW_DECODE=false', async () => {
    process.env.SHUMAI_HW_DECODE = 'false'
    mockFfmpeg(failOn())

    await transcodeService.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile: path.join(tempDir, 'out_hwdec_disabled.mp4'),
      width: 1280,
      height: 720,
      hardwareAcceleration: 'auto',
    })

    expect(calls()[0]).not.toContain('-hwaccel')
    expect(filterOf(calls()[0])).toContain('hwupload')
  })

  it('transcodeVideo should not use GPU decode for encoders without a hardware decode config', async () => {
    for (const encoder of ['libx264', 'h264_amf', 'h264_videotoolbox'] as const) {
      vi.mocked(child_process.execFile).mockClear()
      vi.mocked(transcodeService.selectH264Encoder).mockResolvedValue(H264_ENCODER_CONFIGS[encoder])
      mockFfmpeg(failOn())

      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile: path.join(tempDir, `out_hwdec_${encoder}.mp4`),
        width: 1280,
        height: 720,
        hardwareAcceleration: 'auto',
      })

      expect(calls()).toHaveLength(1)
      expect(calls()[0]).not.toContain('-hwaccel')
      expect(calls()[0]).toContain(encoder)
    }
  })

  it('transcodeHlsRendition should decode and scale on the GPU by default with vaapi', async () => {
    mockFfmpeg(failOn())
    const loggerSpy = vi.spyOn(logger, 'info')

    await transcodeService.transcodeHlsRendition({
      inputFile: 'input.mp4',
      outputDir: path.join(tempDir, 'hls_hwdec'),
      width: 1920,
      height: 1080,
      frameRate: 24,
      hardwareAcceleration: 'auto',
      sourceRotation: 0,
    })

    expect(calls()).toHaveLength(1)
    const args = calls()[0]
    expect(args).toEqual(
      expect.arrayContaining([
        '-hwaccel',
        'vaapi',
        '-hwaccel_output_format',
        'vaapi',
        '-noautoscale',
        '-f',
        'hls',
      ]),
    )
    expect(args.indexOf('-hwaccel')).toBeLessThan(args.indexOf('-i'))
    expect(filterOf(args)).toBe(`[0:V]${vaapiScale(1920, 1080)},fps=24[vout]`)
    expect(transcodeService.getVideoRotation).not.toHaveBeenCalled()
    expect(loggerSpy).toHaveBeenCalledWith(
      expect.objectContaining({ encoder: 'h264_vaapi', hwDecode: true }),
      'Starting HLS rendition transcoding',
    )
  })

  it('transcodeHlsRendition should decode and scale on the GPU by default with nvenc and qsv', async () => {
    // NVENC
    vi.mocked(transcodeService.selectH264Encoder).mockResolvedValue(H264_ENCODER_CONFIGS.h264_nvenc)
    mockFfmpeg(failOn())

    await transcodeService.transcodeHlsRendition({
      inputFile: 'input.mp4',
      outputDir: path.join(tempDir, 'hls_hwdec_nvenc'),
      width: 1920,
      height: 1080,
      frameRate: 24,
      hardwareAcceleration: 'auto',
      sourceRotation: 0,
    })

    expect(calls()).toHaveLength(1)
    expect(calls()[0]).toContain('-hwaccel')
    expect(calls()[0]).toContain('cuda')
    expect(calls()[0]).toContain('-forced-idr')
    expect(calls()[0]).toContain('1')
    expect(filterOf(calls()[0])).toBe(`[0:V]${nvencScale(1920, 1080)},fps=24[vout]`)

    // QSV
    vi.mocked(child_process.execFile).mockClear()
    vi.mocked(transcodeService.selectH264Encoder).mockResolvedValue(H264_ENCODER_CONFIGS.h264_qsv)
    mockFfmpeg(failOn())

    await transcodeService.transcodeHlsRendition({
      inputFile: 'input.mp4',
      outputDir: path.join(tempDir, 'hls_hwdec_qsv'),
      width: 1920,
      height: 1080,
      frameRate: 24,
      hardwareAcceleration: 'auto',
      sourceRotation: 0,
    })

    expect(calls()).toHaveLength(1)
    expect(calls()[0]).toContain('-hwaccel')
    expect(calls()[0]).toContain('qsv')
    expect(calls()[0]).toContain('-idr_interval')
    expect(calls()[0]).toContain('0')
    expect(filterOf(calls()[0])).toBe(`[0:V]${qsvScale(1920, 1080)},fps=24[vout]`)
  })

  it('transcodeHlsRendition should keep software decode when rotation cannot be determined', async () => {
    vi.mocked(transcodeService.getVideoRotation).mockResolvedValue(null)
    mockFfmpeg(failOn())

    await transcodeService.transcodeHlsRendition({
      inputFile: 'input.mp4',
      outputDir: path.join(tempDir, 'hls_hwdec_unknown_rotation'),
      width: 1280,
      height: 720,
      hardwareAcceleration: 'auto',
    })

    expect(calls()[0]).not.toContain('-hwaccel')
  })

  it('transcodeHlsRendition should retry with software decode, then libx264, cleaning the output dir', async () => {
    const outputDir = path.join(tempDir, 'hls_hwdec_fallback')
    let dirExistedBeforeRetry = true
    mockFfmpeg((n, cb) => {
      if (n === 1) {
        fs.writeFileSync(path.join(outputDir, 'segment_000.m4s'), 'partial')
        cb(new Error('hw decode failed'), { stdout: '', stderr: '' })
      } else if (n === 2) {
        dirExistedBeforeRetry = fs.existsSync(path.join(outputDir, 'segment_000.m4s'))
        cb(new Error('vaapi encode failed'), { stdout: '', stderr: '' })
      } else {
        cb(null, { stdout: '', stderr: '' })
      }
    })

    await transcodeService.transcodeHlsRendition({
      inputFile: 'input.mp4',
      outputDir,
      width: 1280,
      height: 720,
      hardwareAcceleration: 'auto',
    })

    expect(calls()).toHaveLength(3)
    expect(dirExistedBeforeRetry).toBe(false)
    expect(calls()[0]).toContain('-hwaccel')
    expect(calls()[1]).not.toContain('-hwaccel')
    expect(filterOf(calls()[1])).toContain('hwupload')
    expect(calls()[2]).toContain('libx264')
  })

  it('getVideoRotation should read the display matrix, the rotate tag, and normalize', async () => {
    vi.mocked(transcodeService.getVideoRotation).mockRestore()
    const probe = (json: unknown) =>
      vi
        .mocked(execFile)
        .mockImplementationOnce(
          (
            _cmd: unknown,
            _args: unknown,
            callback: unknown,
          ): ReturnType<typeof child_process.execFile> => {
            ;(callback as FfmpegCallback)(null, { stdout: JSON.stringify(json), stderr: '' })
            return {} as ReturnType<typeof child_process.execFile>
          },
        )

    /* eslint-disable @typescript-eslint/naming-convention */
    probe({
      streams: [{ side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }] }],
    })
    /* eslint-enable @typescript-eslint/naming-convention */
    expect(await transcodeService.getVideoRotation('a.mov')).toBe(270)

    probe({ streams: [{ tags: { rotate: '180' } }] })
    expect(await transcodeService.getVideoRotation('b.mp4')).toBe(180)

    probe({ streams: [{}] })
    expect(await transcodeService.getVideoRotation('c.mp4', 2)).toBe(0)
    expect(vi.mocked(child_process.execFile).mock.calls.at(-1)?.[1]).toEqual(
      expect.arrayContaining(['-select_streams', '2']),
    )

    probe({ streams: [] })
    expect(await transcodeService.getVideoRotation('d.mp4')).toBeNull()
  })
})
