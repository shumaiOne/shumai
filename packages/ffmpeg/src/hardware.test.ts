import { describe, it, expect, vi, beforeEach } from 'vitest'
import { execFile, logger, mockExec, respond, temporaryDirectory } from './test-utils'
import {
  getPlatformEncoderCandidates,
  getDriDevice,
  getVaapiDevice,
  HardwareCapabilities,
} from './hardware'
import { H264_ENCODER_CONFIGS } from './encoders'
import * as fs from 'fs'
import * as path from 'path'

describe('Hardware capabilities', () => {
  let hardware: HardwareCapabilities
  let tempDir: string
  beforeEach(() => {
    for (const key of ['SHUMAI_HW_DEVICE', 'SHUMAI_VAAPI_DEVICE', 'VAAPI_DEVICE'])
      vi.stubEnv(key, undefined)
    hardware = new HardwareCapabilities(logger)
    tempDir = temporaryDirectory()
  })

  it.each([
    {
      flag: '-filters',
      listing: 'Filters:\n ... zscale V->V\n .S. tonemap V->V',
      expected: ['zscale', 'tonemap'],
      load: () => hardware.getAvailableFilters(),
      clear: () => hardware.clearFiltersCache(),
    },
    {
      flag: '-encoders',
      listing: 'Encoders:\n V....D libx264 H.264\n V..... hevc_qsv HEVC',
      expected: ['libx264', 'hevc_qsv'],
      load: () => hardware.getAvailableEncoders(),
      clear: () => hardware.clearEncodersCache(),
    },
  ])(
    'retries failed $flag probes and caches successful listings until cleared',
    async ({ flag, listing, expected, load, clear }) => {
      const err = new Error('FFmpeg unavailable')
      mockExec((_file, _args, done) => done(err))
      expect(await load()).toEqual(new Set())
      expect(logger.warn).toHaveBeenCalledWith({ err }, expect.stringContaining('Failed to probe'))
      respond(listing)
      expect(await load()).toEqual(new Set(expected))
      respond('')
      expect(await load()).toEqual(new Set(expected))
      expect(execFile).toHaveBeenCalledTimes(2)
      clear()
      expect(await load()).toEqual(new Set())
      expect(execFile).toHaveBeenCalledTimes(3)
      for (const [command, args] of execFile.mock.calls) {
        expect(command).toBe('ffmpeg')
        expect(args).toEqual([flag])
      }
    },
  )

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
    vi.stubEnv('VAAPI_DEVICE', '/dev/dri/custom2')
    vi.stubEnv('SHUMAI_VAAPI_DEVICE', '/dev/dri/custom1')
    vi.stubEnv('SHUMAI_HW_DEVICE', '/dev/dri/custom0')
    expect(getDriDevice()).toBe('/dev/dri/custom0')
    vi.stubEnv('SHUMAI_HW_DEVICE', undefined)
    expect(getDriDevice()).toBe('/dev/dri/custom1')
    expect(getVaapiDevice()).toBe('/dev/dri/custom1')
    vi.stubEnv('SHUMAI_VAAPI_DEVICE', undefined)
    expect(getDriDevice()).toBe('/dev/dri/custom2')
    expect(getVaapiDevice()).toBe('/dev/dri/custom2')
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

  it('selectH264Encoder should return libx264 when hardwareAcceleration is off', async () => {
    const encoder = await hardware.selectH264Encoder('off')
    expect(encoder).toEqual(H264_ENCODER_CONFIGS.libx264)
    expect(execFile).not.toHaveBeenCalledWith('ffmpeg', ['-encoders'], expect.any(Function))
  })

  const vaapiPreset = ['-compression_level', '4']
  const amfPreset = ['-quality', 'balanced', '-rc', 'qvbr', '-qvbr_quality_level', '26']
  const softwarePreset = ['-preset', 'fast', '-crf', '23', '-bf', '0']
  it.each([
    {
      platform: 'darwin',
      available: ['h264_videotoolbox'],
      expected: 'h264_videotoolbox',
      preset: [],
    },
    {
      platform: 'linux',
      available: ['h264_nvenc', 'h264_qsv'],
      expected: 'h264_nvenc',
      preset: ['-preset', 'p4', '-rc:v', 'vbr', '-cq:v', '26', '-b:v', '0'],
    },
    {
      platform: 'linux',
      available: ['h264_qsv'],
      expected: 'h264_qsv',
      preset: ['-preset', 'fast', '-global_quality', '26'],
    },
    {
      platform: 'linux',
      available: ['h264_qsv', 'h264_vaapi'],
      expected: 'h264_vaapi',
      preset: vaapiPreset,
    },
    { platform: 'win32', available: ['h264_amf'], expected: 'h264_amf', preset: amfPreset },
    { platform: 'linux', available: [], expected: 'libx264', preset: softwarePreset },
    {
      platform: 'linux',
      available: ['h264_vaapi', 'h264_amf'],
      expected: 'h264_vaapi',
      preset: vaapiPreset,
    },
    {
      platform: 'linux',
      available: ['h264_vaapi', 'h264_amf'],
      missingDevice: true,
      expected: 'h264_amf',
      preset: amfPreset,
    },
    {
      platform: 'linux',
      available: ['h264_nvenc'],
      driverFailure: true,
      expected: 'libx264',
      preset: softwarePreset,
    },
  ] satisfies Array<{
    platform: NodeJS.Platform
    available: string[]
    expected: string
    preset: string[]
    missingDevice?: boolean
    driverFailure?: boolean
  }>)(
    'selects $expected on $platform with $available',
    async ({ platform, available, expected, preset, missingDevice, driverFailure }) => {
      const listing = ['libx264', ...available]
        .map((name) => ' V....D ' + name + ' Video encoder')
        .join('\n')
      vi.spyOn(hardware, 'getVaapiDevice').mockReturnValue(
        missingDevice ? null : '/dev/dri/renderD128',
      )
      mockExec((_file, args, done) => {
        if (driverFailure && args.includes('h264_nvenc'))
          return done(new Error('Cannot load libcuda.so.1'))
        done(null, { stdout: args[0] === '-encoders' ? listing : '', stderr: '' })
      })
      const encoder = await hardware.selectH264Encoder('auto', platform)
      expect(encoder.name).toBe(expected)
      expect(encoder.presetArgs).toEqual(preset)
      if (driverFailure)
        expect(execFile.mock.calls.some(([, args]) => args.includes('h264_nvenc'))).toBe(true)
    },
  )

  it.each([
    { encoder: 'h264_nvenc', usable: true },
    { encoder: 'h264_qsv', usable: false },
  ])('caches the $encoder probe when usable is $usable', async ({ encoder, usable }) => {
    if (!usable) mockExec((_file, _args, done) => done(new Error('Driver init failed')))
    expect(await hardware.isEncoderUsable(encoder)).toBe(usable)
    expect(execFile).toHaveBeenCalledTimes(1)
    expect(await hardware.isEncoderUsable(encoder)).toBe(usable)
    expect(execFile).toHaveBeenCalledTimes(1)
    hardware.clearEncodersCache()
    expect(await hardware.isEncoderUsable(encoder)).toBe(usable)
    expect(execFile).toHaveBeenCalledTimes(2)
  })

  it('isEncoderUsable should return false for h264_vaapi when getVaapiDevice returns null without running ffmpeg', async () => {
    vi.spyOn(hardware, 'getVaapiDevice').mockReturnValue(null)
    const execFileMock = vi.mocked(execFile)

    const result = await hardware.isEncoderUsable('h264_vaapi')
    expect(result).toBe(false)
    expect(execFileMock).not.toHaveBeenCalled()
  })

  it('isEncoderUsable should probe vaapi with hw device options when vaapi device exists', async () => {
    vi.spyOn(hardware, 'getVaapiDevice').mockReturnValue('/dev/dri/renderD128')

    const result = await hardware.isEncoderUsable('h264_vaapi')
    const probeArgs = execFile.mock.calls[0][1]
    expect(result).toBe(true)
    expect(probeArgs).toContain('-init_hw_device')
    expect(probeArgs).toContain('vaapi=accel:/dev/dri/renderD128')
    expect(probeArgs).toContain('h264_vaapi')
  })
})
