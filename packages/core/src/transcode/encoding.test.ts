import { mockExec } from './transcode-test-mocks'
import { describe, it, expect } from 'vitest'
import {
  getDefaultBitrateBps,
  getDefaultBitrate,
  calculateMaxBitrate,
  transcodeService,
} from './transcode'

describe('Review copy bitrate policy', () => {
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

    // With low source bitrate (600k * 0.95 = 570k)
    expect(calculateMaxBitrate(720, 1280, 600_000)).toEqual({
      maxrate: '570k',
      bufsize: '1140k',
    })

    // With high source bitrate (3000k * 0.95 = 2850k, capped at 2500k)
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

    // With extremely low source bitrate without targetFps (50k * 0.95 = 47.5k, minimum floor 100k)
    expect(calculateMaxBitrate(720, 1280, 50_000)).toEqual({
      maxrate: '100k',
      bufsize: '200k',
    })
  })

  it.each([
    { width: 1280, height: 720, sourceVideoBitrate: 600_000, maxrate: '570k', bufsize: '1140k' },
    {
      width: 1920,
      height: 1080,
      sourceVideoBitrate: 1_000_000,
      maxrate: '950k',
      bufsize: '1900k',
    },
  ])(
    'applies the height $height source bitrate limit to MP4 and HLS',
    async ({ width, height, sourceVideoBitrate, maxrate, bufsize }) => {
      const commands: string[][] = []
      mockExec((_file, args, done) => {
        commands.push(args)
        done(null, { stdout: '', stderr: '' })
      })
      const dir = transcodeService.createTempDir('bitrate-')
      try {
        const params = {
          inputFile: 'input.mp4',
          width,
          height,
          sourceVideoBitrate,
        }
        await transcodeService.transcodeVideo({ ...params, outputFile: dir + '/review.mp4' })
        await transcodeService.transcodeHlsRendition({ ...params, outputDir: dir })
        expect(commands).toHaveLength(2)
        for (const args of commands) {
          expect(args[args.indexOf('-maxrate') + 1]).toBe(maxrate)
          expect(args[args.indexOf('-bufsize') + 1]).toBe(bufsize)
        }
      } finally {
        transcodeService.removeDir(dir)
      }
    },
  )
})
