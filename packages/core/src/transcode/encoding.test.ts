import { mockExec } from './transcode-test-mocks'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  transcodeService,
  getPlatformEncoderCandidates,
  getDefaultBitrate,
  getDefaultBitrateBps,
  calculateMaxBitrate,
  H264_ENCODER_CONFIGS,
  getDriDevice,
  getVaapiDevice,
  parseBitrateKbps,
} from './transcode'
import { logger } from '@shumai/core/src/logger'
import * as path from 'path'
import * as child_process from 'child_process'
import { execFile } from 'child_process'
import * as fs from 'fs'
describe('TranscodeService', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = transcodeService.createTempDir('transcode-test-')
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    transcodeService.removeDir(tempDir)
  })

  it('should parse video info correctly from ffprobe output', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '10.5', bit_rate: '128000' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 1920,
          height: 1080,
          r_frame_rate: '30/1',
          tags: {
            mime_codec_string: 'avc1.4d401e',
          },
        },
        {
          codec_type: 'audio',
          codec_name: 'aac',
          channels: 2,
          sample_rate: '48000',
          bits_per_raw_sample: '16',
          tags: {
            mime_codec_string: 'mp4a.40.2',
          },
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    mockExec((file, args, cb) => {
      cb(null, { stdout: mockOutput, stderr: '' })
    })

    const info = await transcodeService.getVideoInfo('test.mp4')

    expect(info.originalWidth).toBe(1920)
    expect(info.originalHeight).toBe(1080)
    expect(info.duration).toBe(10.5)
    expect(info.frameRate).toBe(30)
    expect(info.hasAudio).toBe(true)
    expect(info.videoCodec).toBe('Advanced Video Coding')
    expect(info.audioCodec).toBe('MPEG-4 Audio')
    expect(info.audioChannels).toBe(2)
    expect(info.audioSampleRate).toBe(48000)
    expect(info.audioBitDepth).toBe(16)

    expect(child_process.execFile).toHaveBeenCalledWith(
      'ffprobe',
      expect.any(Array),
      expect.any(Function),
    )
  })

  it('should extract videoBitRate from stream bit_rate or tags or fallback correctly', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    // 1. Direct video stream bit_rate
    const output1 = JSON.stringify({
      format: { duration: '10', bit_rate: '2000000' },
      streams: [
        { codec_type: 'video', width: 1920, height: 1080, bit_rate: '1800000' },
        { codec_type: 'audio', bit_rate: '128000' },
      ],
    })
    vi.mocked(execFile).mockImplementation(
      (
        _cmd: unknown,
        _args: unknown,
        callback: unknown,
      ): ReturnType<typeof child_process.execFile> => {
        const cb = callback as (
          err: Error | null,
          result: { stdout: string; stderr: string },
        ) => void
        if (typeof cb === 'function') {
          cb(null, { stdout: output1, stderr: '' })
        }
        return {} as ReturnType<typeof child_process.execFile>
      },
    )
    const info1 = await transcodeService.getVideoInfo('test1.mp4')
    expect(info1.videoBitRate).toBe(1800000)

    // 2. Stream BPS tag
    const output2 = JSON.stringify({
      format: { duration: '10', bit_rate: '2000000' },
      streams: [
        { codec_type: 'video', width: 1920, height: 1080, tags: { BPS: '1500000' } },
        { codec_type: 'audio', bit_rate: '128000' },
      ],
    })
    vi.mocked(execFile).mockImplementation(
      (
        _cmd: unknown,
        _args: unknown,
        callback: unknown,
      ): ReturnType<typeof child_process.execFile> => {
        const cb = callback as (
          err: Error | null,
          result: { stdout: string; stderr: string },
        ) => void
        if (typeof cb === 'function') {
          cb(null, { stdout: output2, stderr: '' })
        }
        return {} as ReturnType<typeof child_process.execFile>
      },
    )
    const info2 = await transcodeService.getVideoInfo('test2.mp4')
    expect(info2.videoBitRate).toBe(1500000)

    // 3. Stream NUMBER_OF_BYTES tag
    const output3 = JSON.stringify({
      format: { duration: '10', bit_rate: '2000000' },
      streams: [
        { codec_type: 'video', width: 1920, height: 1080, tags: { NUMBER_OF_BYTES: '1000000' } },
        { codec_type: 'audio', bit_rate: '128000' },
      ],
    })
    vi.mocked(execFile).mockImplementation(
      (
        _cmd: unknown,
        _args: unknown,
        callback: unknown,
      ): ReturnType<typeof child_process.execFile> => {
        const cb = callback as (
          err: Error | null,
          result: { stdout: string; stderr: string },
        ) => void
        if (typeof cb === 'function') {
          cb(null, { stdout: output3, stderr: '' })
        }
        return {} as ReturnType<typeof child_process.execFile>
      },
    )
    const info3 = await transcodeService.getVideoInfo('test3.mp4')
    expect(info3.videoBitRate).toBe(800000) // (1,000,000 * 8) / 10 = 800,000

    // 4. Fallback totalBitrate - audioBitrate
    const output4 = JSON.stringify({
      format: { duration: '10', bit_rate: '1000000' },
      streams: [
        { codec_type: 'video', width: 1920, height: 1080 },
        { codec_type: 'audio', bit_rate: '128000' },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */
    vi.mocked(execFile).mockImplementation(
      (
        _cmd: unknown,
        _args: unknown,
        callback: unknown,
      ): ReturnType<typeof child_process.execFile> => {
        const cb = callback as (
          err: Error | null,
          result: { stdout: string; stderr: string },
        ) => void
        if (typeof cb === 'function') {
          cb(null, { stdout: output4, stderr: '' })
        }
        return {} as ReturnType<typeof child_process.execFile>
      },
    )
    const info4 = await transcodeService.getVideoInfo('test4.mp4')
    expect(info4.videoBitRate).toBe(872000) // 1,000,000 - 128,000 = 872,000
  })

  it('should parse audio info correctly from ffprobe output', async () => {
    /* eslint-disable @typescript-eslint/naming-convention */
    const mockOutput = JSON.stringify({
      format: { duration: '120.4', bit_rate: '256000' },
      streams: [
        {
          codec_type: 'audio',
          codec_name: 'flac',
          channels: 6,
          sample_rate: '44100',
          bits_per_sample: '24',
          tags: {
            mime_codec_string: 'fLaC',
          },
        },
      ],
    })
    /* eslint-enable @typescript-eslint/naming-convention */

    mockExec((file, args, cb) => {
      cb(null, { stdout: mockOutput, stderr: '' })
    })

    const info = await transcodeService.getAudioInfo('test.flac')

    expect(info.originalWidth).toBe(0)
    expect(info.originalHeight).toBe(0)
    expect(info.duration).toBe(120.4)
    expect(info.frameRate).toBe(0)
    expect(info.hasAudio).toBe(true)
    expect(info.videoCodec).toBeUndefined()
    expect(info.audioCodec).toBe('Fres Lossless Audio Codec')
    expect(info.audioChannels).toBe(6)
    expect(info.audioSampleRate).toBe(44100)
    expect(info.audioBitDepth).toBe(24)

    expect(child_process.execFile).toHaveBeenCalledWith(
      'ffprobe',
      expect.any(Array),
      expect.any(Function),
    )
  })

  it('should construct correct ffmpeg arguments for audio transcoding', async () => {
    mockExec((file, args, cb) => {
      cb(null, { stdout: '', stderr: '' })
    })

    await transcodeService.transcodeAudio({
      inputFile: 'input.wav',
      outputFile: 'output.mp4',
      bitrate: '128k',
    })

    expect(child_process.execFile).toHaveBeenCalledWith(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'warning',
        '-i',
        'input.wav',
        '-vn',
        '-map',
        '0:a:0?',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ac',
        '2',
        'output.mp4',
      ],
      expect.any(Function),
    )
  })

  it('transcodeAudio should pass -threads when threads > 0', async () => {
    mockExec((file, args, cb) => {
      cb(null, { stdout: '', stderr: '' })
    })

    await transcodeService.transcodeAudio({
      inputFile: 'input.wav',
      outputFile: 'output.mp4',
      bitrate: '128k',
      threads: 4,
    })

    expect(child_process.execFile).toHaveBeenCalledWith(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'warning',
        '-i',
        'input.wav',
        '-vn',
        '-map',
        '0:a:0?',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ac',
        '2',
        '-threads',
        '4',
        'output.mp4',
      ],
      expect.any(Function),
    )
  })

  it('transcodeAudio should omit -threads when threads is 0', async () => {
    mockExec((file, args, cb) => {
      cb(null, { stdout: '', stderr: '' })
    })

    await transcodeService.transcodeAudio({
      inputFile: 'input.wav',
      outputFile: 'output.mp4',
      bitrate: '128k',
      threads: 0,
    })

    expect(child_process.execFile).toHaveBeenCalledWith(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'warning',
        '-i',
        'input.wav',
        '-vn',
        '-map',
        '0:a:0?',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ac',
        '2',
        'output.mp4',
      ],
      expect.any(Function),
    )
  })

  describe('Hardware Acceleration & Encoder Resolution', () => {
    let origHwDecode: string | undefined

    beforeEach(() => {
      transcodeService.clearEncodersCache()
      // These tests cover the software-decode VAAPI path; the GPU decode path
      // (on by default) is covered in 'Hardware decode' below.
      origHwDecode = process.env.SHUMAI_HW_DECODE
      process.env.SHUMAI_HW_DECODE = 'false'
    })

    afterEach(() => {
      vi.restoreAllMocks()
      if (origHwDecode === undefined) delete process.env.SHUMAI_HW_DECODE
      else process.env.SHUMAI_HW_DECODE = origHwDecode
    })

    it('should return platform candidates correctly', () => {
      expect(getPlatformEncoderCandidates('darwin')).toEqual([
        'h264_videotoolbox',
        'h264_nvenc',
        'h264_qsv',
        'h264_amf',
      ])
      expect(getPlatformEncoderCandidates('win32')).toEqual(['h264_nvenc', 'h264_qsv', 'h264_amf'])
      expect(getPlatformEncoderCandidates('linux')).toEqual([
        'h264_nvenc',
        'h264_vaapi',
        'h264_qsv',
        'h264_rkmpp',
        'h264_amf',
      ])
    })

    it('getDriDevice should return device from SHUMAI_HW_DEVICE, SHUMAI_VAAPI_DEVICE, or VAAPI_DEVICE env var', () => {
      const origHw = process.env.SHUMAI_HW_DEVICE
      const origShumai = process.env.SHUMAI_VAAPI_DEVICE
      const origVaapi = process.env.VAAPI_DEVICE
      try {
        process.env.SHUMAI_HW_DEVICE = '/dev/dri/custom0'
        expect(getDriDevice()).toBe('/dev/dri/custom0')
        delete process.env.SHUMAI_HW_DEVICE

        process.env.SHUMAI_VAAPI_DEVICE = '/dev/dri/custom1'
        expect(getDriDevice()).toBe('/dev/dri/custom1')
        expect(getVaapiDevice()).toBe('/dev/dri/custom1')
        delete process.env.SHUMAI_VAAPI_DEVICE

        process.env.VAAPI_DEVICE = '/dev/dri/custom2'
        expect(getDriDevice()).toBe('/dev/dri/custom2')
        expect(getVaapiDevice()).toBe('/dev/dri/custom2')
      } finally {
        if (origHw) process.env.SHUMAI_HW_DEVICE = origHw
        else delete process.env.SHUMAI_HW_DEVICE
        if (origShumai) process.env.SHUMAI_VAAPI_DEVICE = origShumai
        else delete process.env.SHUMAI_VAAPI_DEVICE
        if (origVaapi) process.env.VAAPI_DEVICE = origVaapi
        else delete process.env.VAAPI_DEVICE
      }
    })

    it('getVaapiDevice should pick highest index render node from driDir', () => {
      const fakeDriDir = path.join(tempDir, 'fake-dri')
      fs.mkdirSync(fakeDriDir, { recursive: true })
      fs.writeFileSync(path.join(fakeDriDir, 'card0'), '')
      fs.writeFileSync(path.join(fakeDriDir, 'renderD128'), '')
      fs.writeFileSync(path.join(fakeDriDir, 'renderD129'), '')

      expect(getVaapiDevice(fakeDriDir)).toBe(path.join(fakeDriDir, 'renderD129'))
    })

    it('getVaapiDevice should return null if driDir does not exist or has no render/card devices', () => {
      expect(getVaapiDevice(path.join(tempDir, 'non-existent'))).toBeNull()

      const emptyDir = path.join(tempDir, 'empty-dri')
      fs.mkdirSync(emptyDir, { recursive: true })
      expect(getVaapiDevice(emptyDir)).toBeNull()
    })

    it('parseBitrateKbps should parse number and various string bitrate units', () => {
      expect(parseBitrateKbps(2_500_000)).toBe(2500)
      expect(parseBitrateKbps('4500k')).toBe(4500)
      expect(parseBitrateKbps('4500kbps')).toBe(4500)
      expect(parseBitrateKbps('12M')).toBe(12000)
      expect(parseBitrateKbps('1.5Mbps')).toBe(1500)
      expect(parseBitrateKbps('invalid')).toBe(2500)
    })

    it('should calculate default bitrates by resolution height and width correctly', () => {
      expect(getDefaultBitrateBps(2160, 3840)).toBe(12_000_000)
      expect(getDefaultBitrate(2160, 3840)).toBe('12000k')
      expect(getDefaultBitrate(1080, 1920)).toBe('4500k')
      expect(getDefaultBitrate(720, 1280)).toBe('2500k')
      expect(getDefaultBitrate(540, 960)).toBe('1200k')
      expect(getDefaultBitrate(360, 640)).toBe('800k')
      expect(getDefaultBitrate(180, 320)).toBe('100k')
      expect(getDefaultBitrate(100, 100)).toBe('100k')
    })

    it('calculateMaxBitrate should cap bitrate based on sourceVideoBitrate, ceiling, and targetFps', () => {
      // Default without source bitrate
      expect(calculateMaxBitrate(720, 1280)).toEqual({
        maxrate: '2500k',
        bufsize: '5000k',
      })

      // With low source bitrate (600k * 1.2 = 720k)
      expect(calculateMaxBitrate(720, 1280, 600_000)).toEqual({
        maxrate: '720k',
        bufsize: '1440k',
      })

      // With high source bitrate (3000k * 1.2 = 3600k, capped at 2500k)
      expect(calculateMaxBitrate(720, 1280, 3_000_000)).toEqual({
        maxrate: '2500k',
        bufsize: '5000k',
      })

      // With downsampled targetFps (180p preview @ 0.78 fps: 100k * (0.78/24) = 3.25k -> capped at min 50k)
      expect(calculateMaxBitrate(180, 320, 600_000, 0.78)).toEqual({
        maxrate: '50k',
        bufsize: '100k',
      })

      // With downsampled targetFps string (180p preview @ 24 fps)
      expect(calculateMaxBitrate(180, 320, 600_000, 24)).toEqual({
        maxrate: '100k',
        bufsize: '200k',
      })

      // With extremely low source bitrate without targetFps (50k * 1.2 = 60k, minimum floor 100k)
      expect(calculateMaxBitrate(720, 1280, 50_000)).toEqual({
        maxrate: '100k',
        bufsize: '200k',
      })
    })

    it('selectH264Encoder should return libx264 when hardwareAcceleration is off', async () => {
      const encoder = await transcodeService.selectH264Encoder('off')
      expect(encoder).toEqual(H264_ENCODER_CONFIGS.libx264)
      expect(child_process.execFile).not.toHaveBeenCalledWith(
        'ffmpeg',
        ['-encoders'],
        expect.any(Function),
      )
    })

    it('selectH264Encoder should select h264_videotoolbox on darwin when available', async () => {
      const mockEncodersOutput = `
 V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 V....D h264_videotoolbox    VideoToolbox H.264 Encoder
      `
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          const argsArr = args as string[] | undefined
          if (argsArr && argsArr[0] === '-encoders') {
            cb(null, { stdout: mockEncodersOutput, stderr: '' })
          } else if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const encoder = await transcodeService.selectH264Encoder('auto', 'darwin')
      expect(encoder.name).toBe('h264_videotoolbox')
      expect(encoder.presetArgs).toEqual([])
    })

    it('selectH264Encoder should select h264_nvenc on linux when available', async () => {
      const mockEncodersOutput = `
 V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 V....D h264_nvenc           NVIDIA NVENC H.264 encoder
 V....D h264_qsv             Intel Quick Sync Video H.264
      `
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          const argsArr = args as string[] | undefined
          if (argsArr && argsArr[0] === '-encoders') {
            cb(null, { stdout: mockEncodersOutput, stderr: '' })
          } else if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const encoder = await transcodeService.selectH264Encoder('auto', 'linux')
      expect(encoder.name).toBe('h264_nvenc')
      expect(encoder.presetArgs).toEqual([
        '-preset',
        'p4',
        '-rc:v',
        'vbr',
        '-cq:v',
        '26',
        '-b:v',
        '0',
      ])
    })

    it('selectH264Encoder should select h264_qsv on linux when nvenc is not available', async () => {
      const mockEncodersOutput = `
 V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 V....D h264_qsv             Intel Quick Sync Video H.264
      `
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          const argsArr = args as string[] | undefined
          if (argsArr && argsArr[0] === '-encoders') {
            cb(null, { stdout: mockEncodersOutput, stderr: '' })
          } else if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const encoder = await transcodeService.selectH264Encoder('auto', 'linux')
      expect(encoder.name).toBe('h264_qsv')
      expect(encoder.presetArgs).toEqual(['-preset', 'fast', '-global_quality', '26'])
    })

    it('selectH264Encoder should select h264_vaapi before h264_qsv on linux when both are available', async () => {
      const mockEncodersOutput = `
 V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 V....D h264_qsv             Intel Quick Sync Video H.264
 V....D h264_vaapi           H.264/AVC (VAAPI)
      `
      vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          const argsArr = args as string[] | undefined
          if (argsArr && argsArr[0] === '-encoders') {
            cb(null, { stdout: mockEncodersOutput, stderr: '' })
          } else if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const encoder = await transcodeService.selectH264Encoder('auto', 'linux')
      expect(encoder.name).toBe('h264_vaapi')
      expect(encoder.presetArgs).toEqual(['-compression_level', '4'])
    })

    it('selectH264Encoder should select h264_amf on win32 when available', async () => {
      const mockEncodersOutput = `
 V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 V....D h264_amf             AMD AMF H.264 Encoder
      `
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          const argsArr = args as string[] | undefined
          if (argsArr && argsArr[0] === '-encoders') {
            cb(null, { stdout: mockEncodersOutput, stderr: '' })
          } else if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const encoder = await transcodeService.selectH264Encoder('auto', 'win32')
      expect(encoder.name).toBe('h264_amf')
      expect(encoder.presetArgs).toEqual([
        '-quality',
        'balanced',
        '-rc',
        'qvbr',
        '-qvbr_quality_level',
        '26',
      ])
    })

    it('selectH264Encoder should fallback to libx264 when no hw encoder is in ffmpeg build', async () => {
      const mockEncodersOutput = `
 V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
      `
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          const argsArr = args as string[] | undefined
          if (argsArr && argsArr[0] === '-encoders') {
            cb(null, { stdout: mockEncodersOutput, stderr: '' })
          } else if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const encoder = await transcodeService.selectH264Encoder('auto', 'linux')
      expect(encoder.name).toBe('libx264')
      expect(encoder.presetArgs).toEqual(['-preset', 'fast', '-crf', '23', '-bf', '0'])
    })

    it('selectH264Encoder should select h264_vaapi on linux when available and dri device exists', async () => {
      const mockEncodersOutput = `
 V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 V....D h264_vaapi           H.264/AVC (VAAPI)
 V....D h264_amf             AMD AMF H.264 Encoder
      `
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          const argsArr = args as string[] | undefined
          if (argsArr && argsArr[0] === '-encoders') {
            cb(null, { stdout: mockEncodersOutput, stderr: '' })
          } else if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )
      vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')

      const encoder = await transcodeService.selectH264Encoder('auto', 'linux')
      expect(encoder.name).toBe('h264_vaapi')
      expect(encoder.presetArgs).toEqual(['-compression_level', '4'])
    })

    it('selectH264Encoder should skip h264_vaapi on linux when vaapi device is not found', async () => {
      const mockEncodersOutput = `
 V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 V....D h264_vaapi           H.264/AVC (VAAPI)
 V....D h264_amf             AMD AMF H.264 Encoder
      `
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          const argsArr = args as string[] | undefined
          if (argsArr && argsArr[0] === '-encoders') {
            cb(null, { stdout: mockEncodersOutput, stderr: '' })
          } else if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )
      vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue(null)

      const encoder = await transcodeService.selectH264Encoder('auto', 'linux')
      expect(encoder.name).toBe('h264_amf')
    })

    it('selectH264Encoder should skip h264_nvenc and fallback to libx264 when nvenc fails usability probe', async () => {
      const mockEncodersOutput = `
 V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 V....D h264_nvenc           NVIDIA NVENC H.264 encoder
      `
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result?: { stdout: string; stderr: string },
          ) => void
          const argsArr = args as string[] | undefined
          if (argsArr && argsArr[0] === '-encoders') {
            cb(null, { stdout: mockEncodersOutput, stderr: '' })
          } else if (argsArr && argsArr.includes('h264_nvenc')) {
            cb(new Error('Cannot load libcuda.so.1'))
          } else if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const encoder = await transcodeService.selectH264Encoder('auto', 'linux')
      expect(encoder.name).toBe('libx264')
    })

    it('isEncoderUsable should return true and cache result when probe succeeds', async () => {
      const execFileMock = vi
        .mocked(execFile)
        .mockImplementation(
          (
            _cmd: unknown,
            _args: unknown,
            callback: unknown,
          ): ReturnType<typeof child_process.execFile> => {
            const cb = callback as (
              err: Error | null,
              result?: { stdout: string; stderr: string },
            ) => void
            if (typeof cb === 'function') {
              cb(null, { stdout: '', stderr: '' })
            }
            return {} as ReturnType<typeof child_process.execFile>
          },
        )

      const result1 = await transcodeService.isEncoderUsable('h264_nvenc')
      expect(result1).toBe(true)
      expect(execFileMock).toHaveBeenCalledTimes(1)

      // Subsequent call should hit cache and not call execFile again
      const result2 = await transcodeService.isEncoderUsable('h264_nvenc')
      expect(result2).toBe(true)
      expect(execFileMock).toHaveBeenCalledTimes(1)
    })

    it('isEncoderUsable should return false and cache result when probe fails', async () => {
      const execFileMock = vi
        .mocked(execFile)
        .mockImplementation(
          (
            _cmd: unknown,
            _args: unknown,
            callback: unknown,
          ): ReturnType<typeof child_process.execFile> => {
            const cb = callback as (
              err: Error | null,
              result?: { stdout: string; stderr: string },
            ) => void
            if (typeof cb === 'function') {
              cb(new Error('Driver init failed'))
            }
            return {} as ReturnType<typeof child_process.execFile>
          },
        )

      const result1 = await transcodeService.isEncoderUsable('h264_qsv')
      expect(result1).toBe(false)
      expect(execFileMock).toHaveBeenCalledTimes(1)

      // Cached call
      const result2 = await transcodeService.isEncoderUsable('h264_qsv')
      expect(result2).toBe(false)
      expect(execFileMock).toHaveBeenCalledTimes(1)
    })

    it('isEncoderUsable should return false for h264_vaapi when getVaapiDevice returns null without running ffmpeg', async () => {
      vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue(null)
      const execFileMock = vi.mocked(execFile)

      const result = await transcodeService.isEncoderUsable('h264_vaapi')
      expect(result).toBe(false)
      expect(execFileMock).not.toHaveBeenCalled()
    })

    it('isEncoderUsable should probe vaapi with hw device options when vaapi device exists', async () => {
      vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')
      let probeArgs: string[] = []
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          probeArgs = (args as string[]) || []
          const cb = callback as (
            err: Error | null,
            result?: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const result = await transcodeService.isEncoderUsable('h264_vaapi')
      expect(result).toBe(true)
      expect(probeArgs).toContain('-init_hw_device')
      expect(probeArgs).toContain('vaapi=accel:/dev/dri/renderD128')
      expect(probeArgs).toContain('h264_vaapi')
    })

    it('transcodeVideo with hardwareAcceleration off should use libx264, preset fast, crf 23, -bf 0, maxrate, and yuv420p', async () => {
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const outputFile = path.join(tempDir, 'out_off.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1280,
        height: 720,
        hardwareAcceleration: 'off',
        sourceVideoBitrate: 600_000,
      })

      expect(child_process.execFile).toHaveBeenCalledWith(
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
      vi.spyOn(transcodeService, 'selectH264Encoder').mockResolvedValue(
        H264_ENCODER_CONFIGS.h264_videotoolbox,
      )

      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const outputFile = path.join(tempDir, 'out_vt.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1280,
        height: 720,
        hardwareAcceleration: 'auto',
        sourceVideoBitrate: 600_000,
      })

      expect(child_process.execFile).toHaveBeenCalledWith(
        'ffmpeg',
        expect.arrayContaining([
          '-c:v',
          'h264_videotoolbox',
          '-b:v',
          '720k',
          '-pix_fmt',
          'yuv420p',
        ]),
        expect.any(Function),
      )
      const callArgs = vi.mocked(child_process.execFile).mock.calls[0][1] as string[]
      expect(callArgs).not.toContain('-maxrate')
      expect(callArgs).not.toContain('-bufsize')
    })

    it('transcodeVideo with hardwareAcceleration auto and nvenc should use -preset p4, -rc:v vbr, -cq:v 26, -b:v 0, and -maxrate', async () => {
      vi.spyOn(transcodeService, 'selectH264Encoder').mockResolvedValue(
        H264_ENCODER_CONFIGS.h264_nvenc,
      )

      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const outputFile = path.join(tempDir, 'out_nvenc.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1920,
        height: 1080,
        hardwareAcceleration: 'auto',
        sourceVideoBitrate: 1_000_000,
      })

      expect(child_process.execFile).toHaveBeenCalledWith(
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
      vi.spyOn(transcodeService, 'selectH264Encoder').mockResolvedValue(
        H264_ENCODER_CONFIGS.h264_amf,
      )

      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const outputFile = path.join(tempDir, 'out_amf.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1280,
        height: 720,
        hardwareAcceleration: 'auto',
        sourceVideoBitrate: 600_000,
      })

      expect(child_process.execFile).toHaveBeenCalledWith(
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
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const outputFile = path.join(tempDir, 'out_explicit.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1280,
        height: 720,
        hardwareAcceleration: 'off',
        videoBitrate: '1500k',
      })

      expect(child_process.execFile).toHaveBeenCalledWith(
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
      expect(child_process.execFile).not.toHaveBeenCalledWith(
        'ffmpeg',
        expect.arrayContaining(['-maxrate']),
        expect.any(Function),
      )
    })

    it('transcodeVideo with hardwareAcceleration auto and vaapi should use init_hw_device, hwupload, rc_mode 3, and omit pix_fmt yuv420p', async () => {
      vi.spyOn(transcodeService, 'selectH264Encoder').mockResolvedValue(
        H264_ENCODER_CONFIGS.h264_vaapi,
      )
      vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')
      const loggerSpy = vi.spyOn(logger, 'info')

      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const outputFile = path.join(tempDir, 'out_vaapi.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1280,
        height: 720,
        hardwareAcceleration: 'auto',
        sourceVideoBitrate: 600_000,
      })

      expect(child_process.execFile).toHaveBeenCalledWith(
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

      const callArgs = vi.mocked(child_process.execFile).mock.calls[0][1] as string[]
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
      vi.spyOn(transcodeService, 'selectH264Encoder').mockResolvedValue(
        H264_ENCODER_CONFIGS.h264_vaapi,
      )
      vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')

      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const outputFile = path.join(tempDir, 'out_vaapi_custom.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1920,
        height: 1080,
        hardwareAcceleration: 'auto',
        videoBitrate: '4500k',
      })

      const callArgs = vi.mocked(child_process.execFile).mock.calls[0][1] as string[]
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
      vi.spyOn(transcodeService, 'selectH264Encoder').mockResolvedValue(
        H264_ENCODER_CONFIGS.h264_vaapi,
      )
      vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')
      const warnSpy = vi.spyOn(logger, 'warn')

      let callCount = 0
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          callCount++
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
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
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const outputFile = path.join(tempDir, 'out_vaapi_fallback.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1088,
        height: 1920,
        hardwareAcceleration: 'auto',
      })

      expect(callCount).toBe(2)
      const firstCallArgs = vi.mocked(child_process.execFile).mock.calls[0][1] as string[]
      const secondCallArgs = vi.mocked(child_process.execFile).mock.calls[1][1] as string[]

      expect(firstCallArgs).toContain('h264_vaapi')
      expect(secondCallArgs).toContain('libx264')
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
      vi.spyOn(transcodeService, 'selectH264Encoder').mockResolvedValue(
        H264_ENCODER_CONFIGS.h264_vaapi,
      )
      vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')

      const outputFile = path.join(tempDir, 'out_vaapi_partial.mp4')
      let callCount = 0
      let existedBeforeFallback = false

      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          callCount++
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
            if (callCount === 1) {
              // Simulate ffmpeg creating a partial output file before failing
              fs.writeFileSync(outputFile, 'partial video data')
              cb(new Error('VAAPI encode failed'), { stdout: '', stderr: 'encode failed' })
            } else {
              existedBeforeFallback = fs.existsSync(outputFile)
              cb(null, { stdout: '', stderr: '' })
            }
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1088,
        height: 1920,
        hardwareAcceleration: 'auto',
      })

      expect(callCount).toBe(2)
      expect(existedBeforeFallback).toBe(false)
    })

    it('transcodeVideo should rethrow software transcode error if fallback also fails', async () => {
      vi.spyOn(transcodeService, 'selectH264Encoder').mockResolvedValue(
        H264_ENCODER_CONFIGS.h264_vaapi,
      )
      vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')

      let callCount = 0
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          callCount++
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
            if (callCount === 1) {
              cb(new Error('VAAPI driver error'), { stdout: '', stderr: 'driver error' })
            } else {
              cb(new Error('x264 failed: corrupted frame'), {
                stdout: '',
                stderr: 'x264 error',
              })
            }
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const outputFile = path.join(tempDir, 'out_vaapi_both_fail.mp4')
      await expect(
        transcodeService.transcodeVideo({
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
      vi.spyOn(transcodeService, 'selectH264Encoder').mockResolvedValue(
        H264_ENCODER_CONFIGS.h264_vaapi,
      )
      vi.spyOn(transcodeService, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')

      const abortController = new AbortController()
      let callCount = 0

      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          optionsOrCallback: unknown,
          maybeCallback?: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          callCount++
          const cb = (
            typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback
          ) as (err: Error | null, result: { stdout: string; stderr: string }) => void
          if (typeof cb === 'function') {
            abortController.abort()
            const abortErr = new Error('The operation was aborted')
            abortErr.name = 'AbortError'
            cb(abortErr, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const outputFile = path.join(tempDir, 'out_vaapi_abort.mp4')
      await expect(
        transcodeService.transcodeVideo({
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
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const outputFile = path.join(tempDir, 'out_threads.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1280,
        height: 720,
        threads: 6,
      })

      expect(child_process.execFile).toHaveBeenCalledWith(
        'ffmpeg',
        expect.arrayContaining(['-threads', '6']),
        expect.any(Function),
      )
    })

    it('transcodeVideo with threads 0 or undefined should omit -threads', async () => {
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          callback: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = callback as (
            err: Error | null,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const outputFile = path.join(tempDir, 'out_threads_0.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1280,
        height: 720,
        threads: 0,
      })

      expect(child_process.execFile).not.toHaveBeenCalledWith(
        'ffmpeg',
        expect.arrayContaining(['-threads']),
        expect.any(Function),
      )
    })

    it('transcodeVideo with signal should pass signal to execFile', async () => {
      vi.mocked(execFile).mockImplementation(
        (
          _cmd: unknown,
          _args: unknown,
          optionsOrCallback: unknown,
          maybeCallback?: unknown,
        ): ReturnType<typeof child_process.execFile> => {
          const cb = (
            typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback
          ) as (err: Error | null, result: { stdout: string; stderr: string }) => void
          if (typeof cb === 'function') {
            cb(null, { stdout: '', stderr: '' })
          }
          return {} as ReturnType<typeof child_process.execFile>
        },
      )

      const controller = new AbortController()
      const outputFile = path.join(tempDir, 'out_signal.mp4')
      await transcodeService.transcodeVideo({
        inputFile: 'input.mp4',
        outputFile,
        width: 1280,
        height: 720,
        signal: controller.signal,
      })

      expect(child_process.execFile).toHaveBeenCalledWith(
        'ffmpeg',
        expect.any(Array),
        { signal: controller.signal, killSignal: 'SIGKILL' },
        expect.any(Function),
      )
    })
  })
})
