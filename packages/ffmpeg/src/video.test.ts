import { describe, it, expect, vi, beforeEach } from 'vitest'
import { execFile, logger, mockExec, temporaryDirectory } from './test-utils'
import { VideoTranscoder } from './video'
import { H264_ENCODER_CONFIGS } from './encoders'
import * as fs from 'fs'
import * as path from 'path'

describe('VideoTranscoder', () => {
  let tempDir: string
  const budget = vi.fn(() => 720_000)
  const transcoder = new VideoTranscoder(logger, budget)
  beforeEach(() => {
    tempDir = temporaryDirectory()
    budget.mockReturnValue(720_000)
    vi.stubEnv('SHUMAI_HW_DECODE', 'false')
  })

  it('transcodeVideo with hardwareAcceleration off should use libx264, preset fast, crf 23, -bf 0, maxrate, and yuv420p', async () => {
    const outputFile = path.join(tempDir, 'out_off.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      hardwareAcceleration: 'off',
      sourceVideoBitrate: 600_000,
    })

    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining([
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '23',
        '-bf',
        '0',
        '-maxrate',
        '720k',
        '-bufsize',
        '1440k',
        '-pix_fmt',
        'yuv420p',
      ]),
      expect.any(Function),
    )
  })

  it('transcodeVideo with hardwareAcceleration auto and videotoolbox should use -b:v and no maxrate', async () => {
    vi.spyOn(transcoder, 'selectH264Encoder').mockResolvedValue(
      H264_ENCODER_CONFIGS.h264_videotoolbox,
    )

    const outputFile = path.join(tempDir, 'out_vt.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      hardwareAcceleration: 'auto',
      sourceVideoBitrate: 600_000,
    })

    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-c:v', 'h264_videotoolbox', '-b:v', '720k', '-pix_fmt', 'yuv420p']),
      expect.any(Function),
    )
    const callArgs = execFile.mock.calls[0][1]
    expect(callArgs).not.toContain('-maxrate')
    expect(callArgs).not.toContain('-bufsize')
  })

  it('transcodeVideo with hardwareAcceleration auto and nvenc should use -preset p4, -rc:v vbr, -cq:v 26, -b:v 0, and -maxrate', async () => {
    vi.spyOn(transcoder, 'selectH264Encoder').mockResolvedValue(H264_ENCODER_CONFIGS.h264_nvenc)

    budget.mockReturnValue(1_200_000)
    const outputFile = path.join(tempDir, 'out_nvenc.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1920,
      height: 1080,
      hardwareAcceleration: 'auto',
      sourceVideoBitrate: 1_000_000,
    })

    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining([
        '-c:v',
        'h264_nvenc',
        '-preset',
        'p4',
        '-rc:v',
        'vbr',
        '-cq:v',
        '26',
        '-b:v',
        '0',
        '-maxrate',
        '1200k',
        '-bufsize',
        '2400k',
        '-pix_fmt',
        'yuv420p',
      ]),
      expect.any(Function),
    )
  })

  it('transcodeVideo with hardwareAcceleration auto and amf should use -quality balanced, -rc qvbr, -qvbr_quality_level 26, and -maxrate', async () => {
    vi.spyOn(transcoder, 'selectH264Encoder').mockResolvedValue(H264_ENCODER_CONFIGS.h264_amf)

    const outputFile = path.join(tempDir, 'out_amf.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      hardwareAcceleration: 'auto',
      sourceVideoBitrate: 600_000,
    })

    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining([
        '-c:v',
        'h264_amf',
        '-quality',
        'balanced',
        '-rc',
        'qvbr',
        '-qvbr_quality_level',
        '26',
        '-maxrate',
        '720k',
        '-bufsize',
        '1440k',
        '-pix_fmt',
        'yuv420p',
      ]),
      expect.any(Function),
    )
  })

  it('transcodeVideo with explicit videoBitrate should use -b:v directly', async () => {
    const outputFile = path.join(tempDir, 'out_explicit.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      hardwareAcceleration: 'off',
      videoBitrate: '1500k',
    })

    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining([
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '23',
        '-bf',
        '0',
        '-b:v',
        '1500k',
        '-pix_fmt',
        'yuv420p',
      ]),
      expect.any(Function),
    )
    expect(execFile).not.toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-maxrate']),
      expect.any(Function),
    )
  })

  it('transcodeVideo with hardwareAcceleration auto and vaapi should use init_hw_device, hwupload, rc_mode 3, and omit pix_fmt yuv420p', async () => {
    vi.spyOn(transcoder, 'selectH264Encoder').mockResolvedValue(H264_ENCODER_CONFIGS.h264_vaapi)
    vi.spyOn(transcoder, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')
    const loggerSpy = vi.spyOn(logger, 'info')

    const outputFile = path.join(tempDir, 'out_vaapi.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      hardwareAcceleration: 'auto',
      sourceVideoBitrate: 600_000,
    })

    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining([
        '-init_hw_device',
        'vaapi=accel:/dev/dri/renderD128',
        '-filter_hw_device',
        'accel',
        '-c:v',
        'h264_vaapi',
        '-compression_level',
        '4',
        '-rc_mode',
        '3',
        '-b:v',
        '497k',
        '-maxrate',
        '720k',
        '-minrate',
        '249k',
      ]),
      expect.any(Function),
    )

    const callArgs = execFile.mock.calls[0][1]
    expect(callArgs).not.toContain('-pix_fmt')
    expect(callArgs).not.toContain('yuv420p')

    const filterComplexIdx = callArgs.indexOf('-filter_complex')
    expect(filterComplexIdx).toBeGreaterThan(-1)
    expect(callArgs[filterComplexIdx + 1]).toContain('format=nv12,hwupload=extra_hw_frames=64')

    expect(loggerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        encoder: 'h264_vaapi',
        hardwareAcceleration: 'auto',
        vaapiDevice: '/dev/dri/renderD128',
      }),
      'Starting video transcoding',
    )
  })

  it('transcodeVideo with explicit videoBitrate and vaapi calculates VBR distribution correctly', async () => {
    vi.spyOn(transcoder, 'selectH264Encoder').mockResolvedValue(H264_ENCODER_CONFIGS.h264_vaapi)
    vi.spyOn(transcoder, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')

    const outputFile = path.join(tempDir, 'out_vaapi_custom.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1920,
      height: 1080,
      hardwareAcceleration: 'auto',
      videoBitrate: '4500k',
    })

    const callArgs = execFile.mock.calls[0][1]
    expect(callArgs).toContain('-rc_mode')
    expect(callArgs).toContain('3')
    expect(callArgs).toContain('-b:v')
    expect(callArgs).toContain('3104k')
    expect(callArgs).toContain('-maxrate')
    expect(callArgs).toContain('4500k')
    expect(callArgs).toContain('-minrate')
    expect(callArgs).toContain('1552k')
  })

  it('transcodeVideo should fall back to libx264 software encoding when hardware transcoding fails', async () => {
    vi.spyOn(transcoder, 'selectH264Encoder').mockResolvedValue(H264_ENCODER_CONFIGS.h264_vaapi)
    vi.spyOn(transcoder, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')
    const warnSpy = vi.spyOn(logger, 'warn')

    let callCount = 0
    mockExec((_cmd, _args, cb) => {
      callCount++

      if (callCount === 1) {
        cb(
          new Error(
            'Hardware does not support encoding at size 1088x1920 (constraints: width 128-2560 height 128-1440)',
          ),
          {
            stdout: '',
            stderr: 'VAAPI error',
          },
        )
      } else {
        cb(null, { stdout: '', stderr: '' })
      }
    })

    const outputFile = path.join(tempDir, 'out_vaapi_fallback.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1088,
      height: 1920,
      profile: { quality: 'compact', speed: 'faster' },
      hardwareAcceleration: 'auto',
    })

    expect(callCount).toBe(2)
    const firstCallArgs = execFile.mock.calls[0][1]
    const secondCallArgs = execFile.mock.calls[1][1]

    expect(firstCallArgs).toContain('h264_vaapi')
    expect(secondCallArgs).toContain('libx264')
    expect(secondCallArgs.join(' ')).toContain('-preset faster -crf 26')
    expect(secondCallArgs).toContain('-pix_fmt')
    expect(secondCallArgs).toContain('yuv420p')

    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        encoder: 'h264_vaapi',
        inputFile: 'input.mp4',
        outputFile,
      }),
      'Hardware video transcoding failed; falling back to software transcode (libx264)',
    )
  })

  it('transcodeVideo should clean up partial output file before falling back to software transcode', async () => {
    vi.spyOn(transcoder, 'selectH264Encoder').mockResolvedValue(H264_ENCODER_CONFIGS.h264_vaapi)
    vi.spyOn(transcoder, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')

    const outputFile = path.join(tempDir, 'out_vaapi_partial.mp4')
    let callCount = 0
    let existedBeforeFallback = false

    mockExec((_cmd, _args, cb) => {
      callCount++

      if (callCount === 1) {
        // Simulate ffmpeg creating a partial output file before failing
        fs.writeFileSync(outputFile, 'partial video data')
        cb(new Error('VAAPI encode failed'), { stdout: '', stderr: 'encode failed' })
      } else {
        existedBeforeFallback = fs.existsSync(outputFile)
        cb(null, { stdout: '', stderr: '' })
      }
    })

    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1088,
      height: 1920,
      profile: { quality: 'compact', speed: 'faster' },
      hardwareAcceleration: 'auto',
    })

    expect(callCount).toBe(2)
    expect(existedBeforeFallback).toBe(false)
  })

  it('transcodeVideo should rethrow software transcode error if fallback also fails', async () => {
    vi.spyOn(transcoder, 'selectH264Encoder').mockResolvedValue(H264_ENCODER_CONFIGS.h264_vaapi)
    vi.spyOn(transcoder, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')

    let callCount = 0
    mockExec((_cmd, _args, cb) => {
      callCount++

      if (callCount === 1) {
        cb(new Error('VAAPI driver error'), { stdout: '', stderr: 'driver error' })
      } else {
        cb(new Error('x264 failed: corrupted frame'), {
          stdout: '',
          stderr: 'x264 error',
        })
      }
    })

    const outputFile = path.join(tempDir, 'out_vaapi_both_fail.mp4')
    await expect(
      transcoder.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1280,
        height: 720,
        hardwareAcceleration: 'auto',
      }),
    ).rejects.toThrow('x264 failed: corrupted frame')
    expect(callCount).toBe(2)
  })

  it('transcodeVideo should not fall back to software encoding when transcode was aborted', async () => {
    vi.spyOn(transcoder, 'selectH264Encoder').mockResolvedValue(H264_ENCODER_CONFIGS.h264_vaapi)
    vi.spyOn(transcoder, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')

    const abortController = new AbortController()
    let callCount = 0

    mockExec((_cmd, _args, cb) => {
      callCount++

      abortController.abort()
      const abortErr = new Error('The operation was aborted')
      abortErr.name = 'AbortError'
      cb(abortErr, { stdout: '', stderr: '' })
    })

    const outputFile = path.join(tempDir, 'out_vaapi_abort.mp4')
    await expect(
      transcoder.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1280,
        height: 720,
        hardwareAcceleration: 'auto',
        signal: abortController.signal,
      }),
    ).rejects.toThrow('The operation was aborted')

    expect(callCount).toBe(1)
  })

  it('transcodeVideo with threads > 0 should pass -threads to ffmpeg', async () => {
    const outputFile = path.join(tempDir, 'out_threads.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      threads: 6,
    })

    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-threads', '6']),
      expect.any(Function),
    )
  })

  it.each([0, undefined])('omits -threads for %s threads', async (threads) => {
    const outputFile = path.join(tempDir, 'out_threads_0.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      threads,
    })

    expect(execFile).not.toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-threads']),
      expect.any(Function),
    )
  })

  it('transcodeVideo with signal should pass signal to execFile', async () => {
    const controller = new AbortController()
    const outputFile = path.join(tempDir, 'out_signal.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      signal: controller.signal,
    })

    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.any(Array),
      { signal: controller.signal, killSignal: 'SIGKILL' },
      expect.any(Function),
    )
  })

  it('should construct correct ffmpeg arguments for video transcoding', async () => {
    const outputFile = path.join(tempDir, 'output.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      frameRate: 24,
      disableAudio: true,
    })

    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-filter_complex', expect.stringContaining('scale=w=1280:h=720')]),
      expect.any(Function),
    )
    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-filter_complex', expect.stringContaining('fps=24')]),
      expect.any(Function),
    )
    const args = execFile.mock.calls[0][1]
    expect(args.filter((_, index) => args[index - 1] === '-map')).toEqual(['[vout]'])
    expect(args).not.toContain('-c:a')
  })

  it('should handle rational fraction frame rate for video transcoding', async () => {
    const outputFile = path.join(tempDir, 'output_rational.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      frameRate: '160000/142512',
      disableAudio: true,
    })

    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-filter_complex', expect.stringContaining('fps=160000/142512')]),
      expect.any(Function),
    )
  })

  it('executes transcodeHlsRendition with correct fMP4 CMAF parameters', async () => {
    const outputDir = path.join(tempDir, 'hls_output')
    fs.mkdirSync(outputDir, { recursive: true })

    await transcoder.transcodeHlsRendition({
      inputFile: 'input.mp4',
      outputDir,
      width: 1920,
      height: 1080,
      frameRate: 30,
      hardwareAcceleration: 'off',
      threads: 4,
    })

    const executedArgs = execFile.mock.calls[0][1]
    expect(executedArgs).toContain('-f')
    expect(executedArgs).toContain('hls')
    expect(executedArgs).toContain('-hls_segment_type')
    expect(executedArgs).toContain('fmp4')
    expect(executedArgs).toContain('-hls_fmp4_init_filename')
    expect(executedArgs).toContain('init.mp4')
    expect(executedArgs).toContain('-flags')
    expect(executedArgs).toContain('+cgop')
    expect(executedArgs).toContain('-threads')
    expect(executedArgs).toContain('4')
  })

  it('transcodeVideo uses explicit streamIndex and audioStreamIndex in mapping', async () => {
    let executedArgs: string[] = []
    mockExec((_file, args, callback) => {
      executedArgs = args
      callback(null, { stdout: '', stderr: '' })
    })

    await transcoder.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile: 'output.mp4',
      width: 1280,
      height: 720,
      hardwareAcceleration: 'off',
      streamIndex: 2,
      audioStreamIndex: 1,
    })

    const filterIdx = executedArgs.indexOf('-filter_complex')
    expect(filterIdx).toBeGreaterThan(-1)
    expect(executedArgs[filterIdx + 1]).toContain('[0:2]scale=')

    const mapIndices = executedArgs
      .map((arg, idx) => (arg === '-map' ? executedArgs[idx + 1] : null))
      .filter(Boolean)
    expect(mapIndices).toContain('0:1')
  })

  it('transcodeVideo preserves HDR parameters and tags when hdr is true', async () => {
    let executedArgs: string[] = []
    mockExec((_file, args, cb) => {
      if (args.includes('-filters')) {
        cb(null, { stdout: ' ... zscale ... \n ... tonemap ... ', stderr: '' })
        return {}
      }
      if (args.includes('-encoders')) {
        cb(null, { stdout: ' V..... libx264 ', stderr: '' })
        return {}
      }
      executedArgs = args
      cb(null, { stdout: '', stderr: '' })
      return {}
    })

    const outputFile = path.join(tempDir, 'hdr_output.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'hdr_input.mp4',
      outputFile,
      width: 1920,
      height: 1080,
      hdr: true,
      sourceIsHdr: true,
      sourceHdrType: 'pq',
      sourceColorTransfer: 'smpte2084',
    })

    expect(executedArgs).toContain('-color_primaries')
    expect(executedArgs).toContain('bt2020')
    expect(executedArgs).toContain('-color_trc')
    expect(executedArgs).toContain('smpte2084')
    expect(executedArgs).toContain('-colorspace')
    expect(executedArgs).toContain('bt2020nc')
    expect(executedArgs).toContain('-x264-params')
    expect(executedArgs).toContain('colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc')
  })

  it('tone maps HDR video to limited-range Rec.709 in both proxy formats', async () => {
    const commands: string[][] = []
    mockExec((_file, args, callback) => {
      commands.push(args)
      callback(null, { stdout: '', stderr: '' })
    })

    const params = {
      inputFile: 'hdr.mp4',
      width: 1280,
      height: 720,
      sourceIsHdr: true,
      sourceHdrType: 'pq' as const,
      toneMapToSdr: true,
    }
    await transcoder.transcodeVideo({
      ...params,
      outputFile: path.join(tempDir, 'sdr.mp4'),
    })
    await transcoder.transcodeHlsRendition({ ...params, outputDir: tempDir })

    expect(commands).toHaveLength(2)
    for (const args of commands) {
      const filter = args[args.indexOf('-filter_complex') + 1]
      expect(filter).toContain('tonemap=')
      expect(filter).toContain('out_range=limited')
      expect(args[args.indexOf('-pix_fmt') + 1]).toBe('yuv420p')
      expect(args[args.indexOf('-color_primaries') + 1]).toBe('bt709')
      expect(args[args.indexOf('-color_trc') + 1]).toBe('bt709')
      expect(args[args.indexOf('-colorspace') + 1]).toBe('bt709')
      expect(args).not.toContain('smpte2084')
    }
  })

  it('transcodeVideo transcodes Dolby Vision Profile 5 to HDR proxy without libplacebo', async () => {
    let executedArgs: string[] = []
    mockExec((_file, args, cb) => {
      if (args.includes('-filters')) {
        cb(null, { stdout: ' ... zscale ... \n ... tonemap ... ', stderr: '' })
        return {}
      }
      if (args.includes('-encoders')) {
        cb(null, { stdout: ' V..... libx264 ', stderr: '' })
        return {}
      }
      executedArgs = args
      cb(null, { stdout: '', stderr: '' })
      return {}
    })

    const outputFile = path.join(tempDir, 'dovi_p5_hdr.mp4')
    await transcoder.transcodeVideo({
      inputFile: 'dovi_p5_input.mp4',
      outputFile,
      width: 1920,
      height: 1080,
      hdr: true,
      sourceIsHdr: true,
      sourceHdrType: 'dovi_p5',
    })

    const filterIdx = executedArgs.indexOf('-filter_complex')
    expect(filterIdx).toBeGreaterThan(-1)
    const filterComplex = executedArgs[filterIdx + 1]
    expect(filterComplex).not.toContain('libplacebo')
    expect(executedArgs).toContain('-color_primaries')
    expect(executedArgs).toContain('bt2020')
    expect(executedArgs).toContain('-color_trc')
    expect(executedArgs).toContain('smpte2084')
  })
})
