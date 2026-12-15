import { mockExec, mockExecWithOptions } from './transcode-test-mocks'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  transcodeService,
  calculatePreviewDimensions,
  buildHlsMasterPlaylist,
  rewriteM3u8WithPresignedUrls,
} from './transcode'
import { s3Service } from '@shumai/core/src/s3/s3'
import * as path from 'path'
import * as child_process from 'child_process'
import { execFile } from 'child_process'
import * as fs from 'fs'
import { WorkflowTask } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import sharp from 'sharp'
import * as rawExtract from './raw-extract'
vi.mock('@shumai/core/src/s3/s3', () => ({
  s3Service: {
    downloadToFile: vi.fn(),
    putObject: vi.fn(),
    resolveInput: vi.fn().mockImplementation(async (_bucket, key) => `http://mock-storage/${key}`),
    presign: vi
      .fn()
      .mockImplementation(async (_bucket, key) => `https://presigned.example.com/${key}`),
  },
}))

// Mock sharp
const sharpStub = vi.hoisted(() => {
  const mockSharp = {
    resize: vi.fn().mockReturnThis(),
    toColorspace: vi.fn().mockReturnThis(),
    webp: vi.fn().mockReturnThis(),
    rotate: vi.fn().mockReturnThis(),
    flip: vi.fn().mockReturnThis(),
    flop: vi.fn().mockReturnThis(),
    composite: vi.fn().mockReturnThis(),
    png: vi.fn().mockReturnThis(),
    toBuffer: vi.fn().mockResolvedValue(Buffer.from('fake-webp-buffer')),
    toFile: vi.fn().mockImplementation(async (filePath: string) => {
      fs.writeFileSync(filePath, 'fake-webp-data')
      return {}
    }),
    metadata: vi.fn().mockResolvedValue({ width: 800, height: 600, format: 'png' }),
  }
  return vi.fn<() => Partial<import('sharp').Sharp>>(() => mockSharp)
})
vi.mock('sharp', () => ({ default: sharpStub }))

describe('TranscodeService', () => {
  setupTestDbHooks()
  let tempDir: string

  beforeEach(() => {
    tempDir = transcodeService.createTempDir('transcode-test-')
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    transcodeService.removeDir(tempDir)
  })

  it('should get image info using sharp', async () => {
    const mockMetadata = {
      width: 800,
      height: 600,
      format: 'png' as const,
    }
    const mockSharp = vi.mocked(sharp())
    vi.mocked(mockSharp.metadata, { partial: true }).mockResolvedValue(mockMetadata)

    const info = await transcodeService.getImageInfo('test.png')

    expect(info.originalWidth).toBe(800)
    expect(info.originalHeight).toBe(600)
    expect(info.mimeType).toBe('png')
    expect(info.duration).toBe(0)
    expect(sharp).toHaveBeenCalledWith('test.png', { limitInputPixels: false })
  })

  it('should construct correct ffmpeg arguments for video transcoding', async () => {
    mockExec((file, args, cb) => {
      cb(null, { stdout: '', stderr: '' })
    })

    const outputFile = path.join(tempDir, 'output.mp4')
    await transcodeService.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      frameRate: 24,
      disableAudio: true,
    })

    expect(child_process.execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-filter_complex', expect.stringContaining('scale=w=1280:h=720')]),
      expect.any(Function),
    )
    expect(child_process.execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-filter_complex', expect.stringContaining('fps=24')]),
      expect.any(Function),
    )
    // Should NOT have audio maps if disabled
    expect(child_process.execFile).not.toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-map', '0:a?']),
      expect.any(Function),
    )
  })

  it('should handle rational fraction frame rate for video transcoding', async () => {
    mockExec((file, args, cb) => {
      cb(null, { stdout: '', stderr: '' })
    })

    const outputFile = path.join(tempDir, 'output_rational.mp4')
    await transcodeService.transcodeVideo({
      inputFile: 'input.mp4',
      outputFile,
      width: 1280,
      height: 720,
      frameRate: '160000/142512',
      disableAudio: true,
    })

    expect(child_process.execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-filter_complex', expect.stringContaining('fps=160000/142512')]),
      expect.any(Function),
    )
  })

  it('should use sharp for image transcoding with sRGB conversion (production 300p spec)', async () => {
    const outputFile = path.join(tempDir, 'output.webp')
    await transcodeService.transcodeImage('input.png', outputFile, 300, 80, { isPreview: true })

    expect(sharp).toHaveBeenCalledWith('input.png', { limitInputPixels: false, autoOrient: true })
    const mockSharp = vi.mocked(sharp).mock.results[0].value
    expect(mockSharp.toColorspace).toHaveBeenCalledWith('srgb')
    expect(mockSharp.resize).toHaveBeenCalledWith(400, 300, expect.any(Object))
    expect(mockSharp.webp).toHaveBeenCalledWith({ quality: 80 })
    expect(mockSharp.toFile).toHaveBeenCalledWith(outputFile)
  })

  it('should support legacy 480 width fallback shim', async () => {
    const outputFile = path.join(tempDir, 'output_legacy.webp')
    await transcodeService.transcodeImage('input.png', outputFile, 480, 80)

    const mockSharp = vi.mocked(sharp).mock.results[vi.mocked(sharp).mock.results.length - 1].value
    expect(mockSharp.resize).toHaveBeenCalledWith(400, 300, expect.any(Object))
  })

  it('should handle preview and full-res proxy dimension calculations correctly', async () => {
    const outputFile = path.join(tempDir, 'out.webp')

    // 16:9 source (1920x1080) in preview mode -> 533x300
    const mockSharp169 = {
      resize: vi.fn().mockReturnThis(),
      toColorspace: vi.fn().mockReturnThis(),
      webp: vi.fn().mockReturnThis(),
      toFile: vi.fn().mockResolvedValue({}),
      metadata: vi.fn().mockResolvedValue({ width: 1920, height: 1080 }),
    }
    sharpStub.mockReturnValueOnce(mockSharp169)
    await transcodeService.transcodeImage('169.png', outputFile, 300, 80, { isPreview: true })
    expect(mockSharp169.resize).toHaveBeenCalledWith(533, 300, expect.any(Object))

    // Small image (200x150) in preview mode -> 200x150
    const mockSharpSmall = {
      resize: vi.fn().mockReturnThis(),
      toColorspace: vi.fn().mockReturnThis(),
      webp: vi.fn().mockReturnThis(),
      toFile: vi.fn().mockResolvedValue({}),
      metadata: vi.fn().mockResolvedValue({ width: 200, height: 150 }),
    }
    sharpStub.mockReturnValueOnce(mockSharpSmall)
    await transcodeService.transcodeImage('small.png', outputFile, 300, 80, { isPreview: true })
    expect(mockSharpSmall.resize).toHaveBeenCalledWith(200, 150, expect.any(Object))

    // 1:10 Tall screenshot (1000x10000) in preview mode -> 53x533
    const mockSharpTall = {
      resize: vi.fn().mockReturnThis(),
      toColorspace: vi.fn().mockReturnThis(),
      webp: vi.fn().mockReturnThis(),
      toFile: vi.fn().mockResolvedValue({}),
      metadata: vi.fn().mockResolvedValue({ width: 1000, height: 10000 }),
    }
    sharpStub.mockReturnValueOnce(mockSharpTall)
    await transcodeService.transcodeImage('tall.png', outputFile, 300, 80, { isPreview: true })
    expect(mockSharpTall.resize).toHaveBeenCalledWith(53, 533, expect.any(Object))

    // Square full-resolution proxy (10000x10000, isPreview: false) -> capped at WEBP_MAX_DIMENSION (7680)
    const mockSharpSquareProxy = {
      resize: vi.fn().mockReturnThis(),
      toColorspace: vi.fn().mockReturnThis(),
      webp: vi.fn().mockReturnThis(),
      toFile: vi.fn().mockResolvedValue({}),
      metadata: vi.fn().mockResolvedValue({ width: 10000, height: 10000 }),
    }
    sharpStub.mockReturnValueOnce(mockSharpSquareProxy)
    await transcodeService.transcodeImage('square.png', outputFile, 10000, 90, {
      height: 10000,
      isPreview: false,
    })
    expect(mockSharpSquareProxy.resize).toHaveBeenCalledWith(7680, 7680, expect.any(Object))
  })

  it('should calculate preview dimensions correctly for 300p (short side 300, max long side 533)', () => {
    // 16:9 Landscape
    expect(calculatePreviewDimensions(1920, 1080)).toEqual({ width: 533, height: 300 })
    // 9:16 Portrait
    expect(calculatePreviewDimensions(1080, 1920)).toEqual({ width: 300, height: 533 })
    // 1:1 Square
    expect(calculatePreviewDimensions(1000, 1000)).toEqual({ width: 300, height: 300 })
    // 21:9 Ultrawide
    expect(calculatePreviewDimensions(2560, 1080)).toEqual({ width: 533, height: 225 })
    // 1:10 Tall screenshot (capped at max long side = 533)
    expect(calculatePreviewDimensions(1000, 10000)).toEqual({ width: 53, height: 533 })
    // Small image (no enlargement)
    expect(calculatePreviewDimensions(200, 150)).toEqual({ width: 200, height: 150 })
  })

  it('should use ImageMagick for PSD image transcoding', async () => {
    const outputFile = path.join(tempDir, 'output_psd.webp')
    const psdBuffer = Buffer.from('8BPS-fake-psd-content')
    await transcodeService.transcodeImage(psdBuffer, outputFile, 480, 80)

    expect(execFile).toHaveBeenCalledWith(
      'magick',
      expect.arrayContaining([
        '-colorspace',
        'sRGB',
        expect.stringContaining('[0]'),
        '-quality',
        '80',
      ]),
      expect.any(Function),
    )
  })

  it('should get PSD image info using ImageMagick identify', async () => {
    const mockExecFile = vi.mocked(execFile)
    mockExecFile.mockImplementation((cmd: unknown, args: unknown, callback: unknown) => {
      const cb = callback as (
        err: Error | null,
        result: { stdout: string; stderr: string },
        extra: string,
      ) => void
      const argsArr = args as string[] | undefined
      if (cmd === 'magick' && argsArr && argsArr[0] === 'identify') {
        cb(null, { stdout: '1920 1080\n', stderr: '' }, '')
      } else if (typeof cb === 'function') {
        cb(null, { stdout: '', stderr: '' }, '')
      }
      return {} as ReturnType<typeof execFile>
    })

    const psdPath = path.join(tempDir, 'sample.psd')
    fs.writeFileSync(psdPath, '8BPS-sample')

    const info = await transcodeService.getImageInfo(psdPath)
    expect(info.originalWidth).toBe(1920)
    expect(info.originalHeight).toBe(1080)
    expect(info.mimeType).toBe('psd')
  })

  it('should extract embedded preview for RAW image in getImageInfo', async () => {
    const rawPath = path.join(tempDir, 'photo.cr2')
    const cleanupSpy = vi.fn()
    vi.spyOn(rawExtract, 'extractAndValidateRawPreview').mockResolvedValueOnce({
      previewPath: '/tmp/preview.jpg',
      cleanup: cleanupSpy,
      width: 6000,
      height: 4000,
      orientation: 1,
    })

    const info = await transcodeService.getImageInfo(rawPath)
    expect(info.originalWidth).toBe(6000)
    expect(info.originalHeight).toBe(4000)
    expect(info.mimeType).toBe('jpeg')
    expect(cleanupSpy).toHaveBeenCalled()
  })

  it('should swap dimensions in getImageInfo when RAW orientation is portrait (orientation 6)', async () => {
    const rawPath = path.join(tempDir, 'portrait.dng')
    const cleanupSpy = vi.fn()
    vi.spyOn(rawExtract, 'extractAndValidateRawPreview').mockResolvedValueOnce({
      previewPath: '/tmp/preview.jpg',
      cleanup: cleanupSpy,
      width: 6000,
      height: 4000,
      orientation: 6,
    })

    const info = await transcodeService.getImageInfo(rawPath)
    expect(info.originalWidth).toBe(4000)
    expect(info.originalHeight).toBe(6000)
    expect(info.mimeType).toBe('jpeg')
    expect(cleanupSpy).toHaveBeenCalled()
  })

  it('should return zero dimensions in getImageInfo when RAW has no usable preview', async () => {
    const rawPath = path.join(tempDir, 'nopreview.arw')
    vi.spyOn(rawExtract, 'extractAndValidateRawPreview').mockResolvedValueOnce(null)

    const info = await transcodeService.getImageInfo(rawPath)
    expect(info.originalWidth).toBe(0)
    expect(info.originalHeight).toBe(0)
    expect(info.mimeType).toBe('')
  })

  it('should prioritize rawWidth and rawHeight in getImageInfo when available', async () => {
    const rawPath = path.join(tempDir, 'highres.arw')
    const cleanupSpy = vi.fn()
    vi.spyOn(rawExtract, 'extractAndValidateRawPreview').mockResolvedValueOnce({
      previewPath: '/tmp/decoded-half.tiff',
      cleanup: cleanupSpy,
      width: 4752,
      height: 3168,
      rawWidth: 9504,
      rawHeight: 6336,
      orientation: undefined,
    })

    const info = await transcodeService.getImageInfo(rawPath)
    expect(info.originalWidth).toBe(9504)
    expect(info.originalHeight).toBe(6336)
    expect(info.mimeType).toBe('jpeg')
    expect(cleanupSpy).toHaveBeenCalled()
  })

  it('should transcode RAW image by extracting preview to temp file and feeding to sharp', async () => {
    const rawPath = path.join(tempDir, 'sample.nef')
    const outputFile = path.join(tempDir, 'output-raw.webp')
    const cleanupSpy = vi.fn()
    vi.spyOn(rawExtract, 'extractAndValidateRawPreview').mockResolvedValueOnce({
      previewPath: '/tmp/extracted-raw.jpg',
      cleanup: cleanupSpy,
      width: 3000,
      height: 2000,
      orientation: 1,
    })

    await transcodeService.transcodeImage(rawPath, outputFile, 1920, 85)

    // The RAW container orientation (1 here) is authoritative, so no auto-orient on top of it.
    expect(sharp).toHaveBeenCalledWith('/tmp/extracted-raw.jpg', {
      limitInputPixels: false,
      autoOrient: false,
    })
    const mockSharp = vi.mocked(sharp).mock.results[vi.mocked(sharp).mock.results.length - 1].value
    expect(mockSharp.toColorspace).toHaveBeenCalledWith('srgb')
    expect(mockSharp.webp).toHaveBeenCalledWith({ quality: 85 })
    expect(mockSharp.toFile).toHaveBeenCalledWith(outputFile)
    expect(cleanupSpy).toHaveBeenCalled()
  })

  it('should transcode RAW image from dcraw_emu fallback TIFF without double-rotating', async () => {
    const rawPath = path.join(tempDir, 'fallback.dng')
    const outputFile = path.join(tempDir, 'output-fallback.webp')
    const cleanupSpy = vi.fn()
    vi.spyOn(rawExtract, 'extractAndValidateRawPreview').mockResolvedValueOnce({
      previewPath: '/tmp/decoded-dcraw.tiff',
      cleanup: cleanupSpy,
      width: 3168,
      height: 4752,
      rawWidth: 6336,
      rawHeight: 9504,
      orientation: undefined,
    })

    await transcodeService.transcodeImage(rawPath, outputFile, 1920, 85)

    expect(sharp).toHaveBeenCalledWith('/tmp/decoded-dcraw.tiff', {
      limitInputPixels: false,
      autoOrient: true,
    })
    const mockSharp = vi.mocked(sharp).mock.results[vi.mocked(sharp).mock.results.length - 1].value
    expect(mockSharp.rotate).not.toHaveBeenCalled()
    expect(mockSharp.toColorspace).toHaveBeenCalledWith('srgb')
    expect(mockSharp.webp).toHaveBeenCalledWith({ quality: 85 })
    expect(mockSharp.toFile).toHaveBeenCalledWith(outputFile)
    expect(cleanupSpy).toHaveBeenCalled()
  })

  it('should apply orientation rotation when transcoding RAW image', async () => {
    const rawPath = path.join(tempDir, 'rotated.cr3')
    const outputFile = path.join(tempDir, 'output-rotated.webp')
    const cleanupSpy = vi.fn()
    vi.spyOn(rawExtract, 'extractAndValidateRawPreview').mockResolvedValueOnce({
      previewPath: '/tmp/extracted-rotated.jpg',
      cleanup: cleanupSpy,
      width: 4000,
      height: 3000,
      orientation: 6, // 90° CW
    })

    await transcodeService.transcodeImage(rawPath, outputFile, 1920, 85)

    const mockSharp = vi.mocked(sharp).mock.results[vi.mocked(sharp).mock.results.length - 1].value
    expect(mockSharp.rotate).toHaveBeenCalledWith(90)
    // Rotated from the container EXIF only, never also auto-oriented (would double-rotate).
    expect(sharp).toHaveBeenCalledWith('/tmp/extracted-rotated.jpg', {
      limitInputPixels: false,
      autoOrient: false,
    })
    expect(cleanupSpy).toHaveBeenCalled()
  })

  it('should apply EXIF orientation when transcoding a rotated photo', async () => {
    // A camera portrait: stored 7728x5152 (landscape) with EXIF orientation 8, shown 5152x7728.
    const mockRotated = {
      resize: vi.fn().mockReturnThis(),
      toColorspace: vi.fn().mockReturnThis(),
      webp: vi.fn().mockReturnThis(),
      toFile: vi.fn().mockResolvedValue({}),
      metadata: vi.fn().mockResolvedValue({
        width: 7728,
        height: 5152,
        orientation: 8,
        autoOrient: { width: 5152, height: 7728 },
        format: 'jpeg',
      }),
    }
    sharpStub.mockReturnValueOnce(mockRotated)

    await transcodeService.transcodeImage(
      'DSCF5056.JPG',
      path.join(tempDir, 'rotated.webp'),
      300,
      80,
      { isPreview: true },
    )

    expect(sharp).toHaveBeenCalledWith(
      'DSCF5056.JPG',
      expect.objectContaining({ autoOrient: true }),
    )
    // Portrait preview: 300 wide on the short edge, not a 450x300 landscape one.
    expect(mockRotated.resize).toHaveBeenCalledWith(300, 450, expect.any(Object))
  })

  it('should report the displayed size of a rotated photo', async () => {
    const mockRotated = {
      metadata: vi.fn().mockResolvedValue({
        width: 7728,
        height: 5152,
        orientation: 8,
        autoOrient: { width: 5152, height: 7728 },
        format: 'jpeg',
      }),
    }
    sharpStub.mockReturnValueOnce(mockRotated)

    const info = await transcodeService.getImageInfo('DSCF5056.JPG')

    expect(info.originalWidth).toBe(5152)
    expect(info.originalHeight).toBe(7728)
  })

  it('should throw error when transcoding RAW without usable preview', async () => {
    const rawPath = path.join(tempDir, 'corrupt.raf')
    const outputFile = path.join(tempDir, 'output-fail.webp')
    vi.spyOn(rawExtract, 'extractAndValidateRawPreview').mockResolvedValueOnce(null)

    await expect(transcodeService.transcodeImage(rawPath, outputFile, 1920, 85)).rejects.toThrow(
      'Cannot generate preview for RAW file',
    )
  })

  it('should fetch image if input is a URL', async () => {
    const mockBuffer = Buffer.from('fake-image-data')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(mockBuffer)))

    const outputFile = path.join(tempDir, 'output.webp')
    await transcodeService.transcodeImage('http://example.com/image.png', outputFile, 480, 80)

    expect(global.fetch).toHaveBeenCalledWith('http://example.com/image.png')
    expect(sharp).toHaveBeenCalledWith(expect.any(Buffer), {
      limitInputPixels: false,
      autoOrient: true,
    })
  })

  it('should support Buffer as input for image transcoding', async () => {
    const inputBuffer = Buffer.from('fake-buffer-image')
    const outputFile = path.join(tempDir, 'output-buffer.webp')
    await transcodeService.transcodeImage(inputBuffer, outputFile, 480, 80)

    expect(sharp).toHaveBeenCalledWith(inputBuffer, { limitInputPixels: false, autoOrient: true })
    const mockSharp = vi.mocked(sharp).mock.results[vi.mocked(sharp).mock.results.length - 1].value
    expect(mockSharp.toColorspace).toHaveBeenCalledWith('srgb')
    expect(mockSharp.resize).toHaveBeenCalledWith(400, 300, expect.any(Object))
    expect(mockSharp.webp).toHaveBeenCalledWith({ quality: 80 })
    expect(mockSharp.toFile).toHaveBeenCalledWith(outputFile)
  })

  it('should use transcodeImage in extractVideoFrames for images', async () => {
    const transcodeImageSpy = vi.spyOn(transcodeService, 'transcodeImage').mockResolvedValue()
    const result = await transcodeService.extractVideoFrames({
      inputFile: 'input.png',
      outputDir: tempDir,
      numFrames: 1,
      frameHeight: 720,
      isImage: true,
    })

    expect(transcodeImageSpy).toHaveBeenCalledWith(
      'input.png',
      expect.stringContaining('1.webp'),
      -1,
      80,
      720,
    )
    expect(result).toHaveLength(1)
    expect(result[0]).toContain('1.webp')
  })

  it('should use ffmpeg with libwebp in extractVideoFrames for videos', async () => {
    vi.spyOn(transcodeService, 'getVideoInfo').mockResolvedValue({
      duration: 10,
      originalWidth: 1920,
      originalHeight: 1080,
      bitRate: 1000,
      frameRate: 30,
      totalFrames: 300,
      hasAudio: true,
      mimeType: 'video/mp4',
    })
    mockExec((file, args, cb) => {
      cb(null, { stdout: '', stderr: '' })
    })

    await transcodeService.extractVideoFrames({
      inputFile: 'input.mp4',
      outputDir: tempDir,
      numFrames: 10,
      frameHeight: 720,
      isImage: false,
    })

    expect(child_process.execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-c:v', 'libwebp']),
      expect.any(Function),
    )
  })

  it('should create transcode tasks correctly', async () => {
    const task = (await transcodeService.createVideoTranscodeTask('asset-123', 'proj-123', {
      videoStrategy: 'best_match',
      thumbnail: true,
    })) as WorkflowTask

    expect(task.assetId).toBe('asset-123')
    expect(task.type).toBe('transcode_video')
    expect(task.status).toBe('pending')
    expect(task.payload?.projectId).toBe('proj-123')
    expect(task.payload?.transcode?.videoStrategy).toBe('best_match')
  })

  it('should generate PDF sprite sheet and poster using pdftoppm, ffmpeg, and sharp', async () => {
    mockExec(
      (
        cmd: string,
        args: string[],
        cb: (err: Error | null, res: { stdout: string; stderr: string }) => void,
      ) => {
        if (cmd === 'pdftoppm') {
          // Create dummy page-1.png in temp directory (target output path prefix is args[args.length - 1])
          const pagePrefix = args[args.length - 1]
          const pagePath = `${pagePrefix}-1.png`
          fs.writeFileSync(pagePath, 'fake-png-data')
          cb(null, { stdout: '', stderr: '' })
        } else if (cmd === 'pdfinfo') {
          cb(null, { stdout: 'Title: Document\nPages: 15\nPage size: 612 x 792 pts', stderr: '' })
        } else if (cmd === 'ffmpeg') {
          cb(null, { stdout: '', stderr: '' })
        } else {
          cb(null, { stdout: '', stderr: '' })
        }
      },
    )

    const outputSprite = path.join(tempDir, 'sprite.webp')
    const outputPoster = path.join(tempDir, 'poster.webp')

    const result = await transcodeService.generatePdfSprite('input.pdf', outputSprite, outputPoster)

    expect(result.pageCount).toBe(15)
    expect(result.originalWidth).toBe(800)
    expect(result.originalHeight).toBe(600)

    expect(child_process.execFile).toHaveBeenCalledWith(
      'pdftoppm',
      expect.arrayContaining(['-png', '-f', '1', '-l', '100', 'input.pdf']),
      expect.any(Function),
    )
    expect(child_process.execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-filter_complex', 'scale=w=300:h=-2,tile=10x10']),
      expect.any(Function),
    )
    expect(child_process.execFile).toHaveBeenCalledWith(
      'pdfinfo',
      ['input.pdf'],
      expect.any(Function),
    )
  })

  it('should extract PDF info metadata using pdftoppm and pdfinfo', async () => {
    mockExec(
      (
        cmd: string,
        args: string[],
        cb: (err: Error | null, res: { stdout: string; stderr: string }) => void,
      ) => {
        if (cmd === 'pdftoppm') {
          const pagePrefix = args[args.length - 1]
          const pagePath = `${pagePrefix}-1.png`
          fs.writeFileSync(pagePath, 'fake-png-data')
          cb(null, { stdout: '', stderr: '' })
        } else if (cmd === 'pdfinfo') {
          cb(null, { stdout: 'Pages: 42\n', stderr: '' })
        } else {
          cb(null, { stdout: '', stderr: '' })
        }
      },
    )

    const info = await transcodeService.getPdfInfo('document.pdf')

    expect(info.mimeType).toBe('application/pdf')
    expect(info.totalFrames).toBe(42)
    expect(info.originalWidth).toBe(800)
    expect(info.originalHeight).toBe(600)
    expect(info.hasAudio).toBe(false)
  })

  it('should render PDF pages and upload to S3', async () => {
    mockExec(
      (
        cmd: string,
        args: string[],
        cb: (err: Error | null, res: { stdout: string; stderr: string }) => void,
      ) => {
        if (cmd === 'pdftoppm') {
          const pagePrefix = args[args.length - 1]
          const pagePath = `${pagePrefix}-1.png`
          fs.writeFileSync(pagePath, 'fake-png-data')
          cb(null, { stdout: '', stderr: '' })
        } else {
          cb(null, { stdout: '', stderr: '' })
        }
      },
    )

    vi.mocked(s3Service.downloadToFile).mockResolvedValue(undefined)
    vi.mocked(s3Service.putObject).mockResolvedValue(undefined)

    const result = await transcodeService.renderPdfPages({
      assetKey: 'projects/p1/doc.pdf',
      assetId: 'asset-1',
      start: 1,
      end: 1,
    })

    expect(result.length).toBe(1)
    expect(result[0].page).toBe(1)
    expect(result[0].key).toContain('projects/p1/pdf_pages/doc-page-1-')
    expect(s3Service.putObject).toHaveBeenCalledWith(
      'shumai',
      result[0].key,
      expect.any(Buffer),
      expect.any(Number),
      'image/webp',
    )
  })

  describe('overlayAnnotationsOnBuffer Pixel Tests', () => {
    it('should draw annotation overlay on a 100x200 image and mutate pixels', async () => {
      const actualSharp = await vi.importActual<typeof import('sharp')>('sharp')
      const realSharp = actualSharp.default || actualSharp

      const inputBuffer = await realSharp({
        create: {
          width: 100,
          height: 200,
          channels: 4,
          background: { r: 255, g: 255, b: 255, alpha: 1 },
        },
      })
        .png()
        .toBuffer()

      const annotations: PrismaJson.AnnotationList = [
        // Older messages can include a marker without drawing coordinates.
        { type: 'line' },
        {
          type: 'box',
          color: '#ff0000',
          points: [
            [0.2, 0.2],
            [0.8, 0.8],
          ],
        },
      ]

      const sharpSpy = vi
        .mocked(sharp)
        .mockImplementation((input: unknown, options?: unknown) =>
          realSharp(input as Parameters<typeof sharp>[0], options as Parameters<typeof sharp>[1]),
        )

      const outputBuffer = await transcodeService.overlayAnnotationsOnBuffer(
        inputBuffer,
        annotations,
      )
      sharpSpy.mockRestore()

      const { data, info } = await realSharp(outputBuffer)
        .raw()
        .toBuffer({ resolveWithObject: true })

      expect(info.width).toBe(100)
      expect(info.height).toBe(200)

      const pixelX = 50
      const pixelY = 40
      const offset = (pixelY * info.width + pixelX) * info.channels

      const r = data[offset]
      const g = data[offset + 1]
      const b = data[offset + 2]

      expect(r).toBeGreaterThan(150)
      expect(g).toBeLessThan(120)
      expect(b).toBeLessThan(120)
    })

    it('should draw annotation overlay on a 200x100 image and mutate pixels', async () => {
      const actualSharp = await vi.importActual<typeof import('sharp')>('sharp')
      const realSharp = actualSharp.default || actualSharp

      const inputBuffer = await realSharp({
        create: {
          width: 200,
          height: 100,
          channels: 4,
          background: { r: 255, g: 255, b: 255, alpha: 1 },
        },
      })
        .png()
        .toBuffer()

      const annotations: PrismaJson.AnnotationList = [
        {
          type: 'box',
          color: '#00ff00',
          points: [
            [0.1, 0.1],
            [0.9, 0.9],
          ],
        },
      ]

      const sharpSpy = vi
        .mocked(sharp)
        .mockImplementation((input: unknown, options?: unknown) =>
          realSharp(input as Parameters<typeof sharp>[0], options as Parameters<typeof sharp>[1]),
        )

      const outputBuffer = await transcodeService.overlayAnnotationsOnBuffer(
        inputBuffer,
        annotations,
      )
      sharpSpy.mockRestore()

      const { data, info } = await realSharp(outputBuffer)
        .raw()
        .toBuffer({ resolveWithObject: true })

      expect(info.width).toBe(200)
      expect(info.height).toBe(100)

      const pixelX = 100
      const pixelY = 10
      const offset = (pixelY * info.width + pixelX) * info.channels

      const r = data[offset]
      const g = data[offset + 1]
      const b = data[offset + 2]

      expect(r).toBeLessThan(100)
      expect(g).toBeGreaterThan(200)
      expect(b).toBeLessThan(100)
    })

    it('should snap commentTimestamp and overlay annotations when start/end has rounding mismatch', async () => {
      mockExec((file, args, cb) => {
        if (file === 'ffmpeg') {
          const outPath = args[args.length - 1]
          fs.writeFileSync(outPath, 'fake-webp-image')
        }
        cb(null, { stdout: '', stderr: '' })
      })

      const overlaySpy = vi
        .spyOn(transcodeService, 'overlayAnnotationsOnBuffer')
        .mockResolvedValue(Buffer.from('composited-buffer'))

      const annotations: PrismaJson.AnnotationList = [
        {
          type: 'box',
          color: '#ff0000',
          points: [
            [0.2, 0.2],
            [0.8, 0.8],
          ],
        },
      ]

      const results = await transcodeService.takeScreenshots({
        assetKey: 'test/video.mp4',
        assetId: 'asset-123',
        start: 4.57,
        end: 4.57,
        count: 1,
        commentTimestamp: 4.566666666666667,
        annotations,
      })

      expect(results).toHaveLength(1)
      expect(results[0].timestamp).toBe(4.566666666666667)
      expect(overlaySpy).toHaveBeenCalledWith(expect.any(Buffer), annotations)

      overlaySpy.mockRestore()
    })

    it('should overlay annotation on ONLY the single snapped frame in a multi-screenshot range', async () => {
      mockExec((file, args, cb) => {
        if (file === 'ffmpeg') {
          const outPath = args[args.length - 1]
          fs.writeFileSync(outPath, 'fake-webp-image')
        }
        cb(null, { stdout: '', stderr: '' })
      })

      const overlaySpy = vi
        .spyOn(transcodeService, 'overlayAnnotationsOnBuffer')
        .mockResolvedValue(Buffer.from('composited-buffer'))

      const annotations: PrismaJson.AnnotationList = [
        {
          type: 'box',
          color: '#ff0000',
          points: [
            [0.2, 0.2],
            [0.8, 0.8],
          ],
        },
      ]

      const results = await transcodeService.takeScreenshots({
        assetKey: 'test/video.mp4',
        assetId: 'asset-123',
        start: 0,
        end: 1,
        count: 30,
        commentTimestamp: 0.566666666666667,
        annotations,
      })

      expect(results).toHaveLength(30)
      // Exactly 1 overlay call for the snapped timestamp out of 30 frames
      expect(overlaySpy).toHaveBeenCalledTimes(1)
      expect(overlaySpy).toHaveBeenCalledWith(expect.any(Buffer), annotations)

      overlaySpy.mockRestore()
    })

    it('should use resolveInput and avoid downloadToFile when taking screenshots', async () => {
      vi.mocked(s3Service.downloadToFile).mockClear()
      vi.mocked(s3Service.resolveInput).mockClear()
      vi.mocked(s3Service.resolveInput).mockResolvedValue('https://mock-r2.com/video.mp4')

      mockExec((file, args, cb) => {
        if (file === 'ffmpeg') {
          const outPath = args[args.length - 1]
          fs.writeFileSync(outPath, 'fake-webp-image')
        }
        cb(null, { stdout: '', stderr: '' })
      })

      const results = await transcodeService.takeScreenshots({
        assetKey: 'test/video.mp4',
        assetId: 'asset-123',
        start: 0,
        end: 10,
        count: 5,
      })

      expect(results).toHaveLength(5)
      expect(s3Service.resolveInput).toHaveBeenCalledWith('shumai', 'test/video.mp4')
      expect(s3Service.downloadToFile).not.toHaveBeenCalled()
      expect(child_process.execFile).toHaveBeenCalledWith(
        'ffmpeg',
        expect.arrayContaining(['-i', 'https://mock-r2.com/video.mp4', '-reconnect', '1']),
        expect.any(Function),
      )
    })

    it('should save screenshots in the same storage directory as assetKey', async () => {
      mockExec((file, args, cb) => {
        if (file === 'ffmpeg') {
          const outPath = args[args.length - 1]
          fs.writeFileSync(outPath, 'fake-webp-image')
        }
        cb(null, { stdout: '', stderr: '' })
      })

      const results = await transcodeService.takeScreenshots({
        assetKey: 'files/storage-ulid-abc/video.mp4',
        assetId: 'asset-db-id-xyz',
        start: 0,
        end: 0,
        count: 1,
      })

      expect(results).toHaveLength(1)
      expect(results[0].key).toMatch(/^files\/storage-ulid-abc\/screenshots\/shot-.*\.webp$/)
      expect(s3Service.putObject).toHaveBeenCalledWith(
        'shumai',
        results[0].key,
        expect.any(Buffer),
        expect.any(Number),
        'image/webp',
      )
    })

    it('should save overlay annotations in the same storage directory as assetKey', async () => {
      vi.mocked(s3Service.downloadToFile).mockImplementation(async (_bucket, _key, filePath) => {
        // Create a dummy image file
        const actualSharp = await vi.importActual<typeof import('sharp')>('sharp')
        const realSharp = actualSharp.default || actualSharp
        await realSharp({
          create: {
            width: 100,
            height: 100,
            channels: 4,
            background: { r: 255, g: 255, b: 255, alpha: 1 },
          },
        })
          .webp()
          .toFile(filePath)
      })

      const key = await transcodeService.overlayAnnotations({
        assetKey: 'files/storage-ulid-img/photo.webp',
        assetId: 'asset-db-id-xyz',
        annotations: [
          {
            type: 'box',
            color: '#ff0000',
            points: [
              [0.1, 0.1],
              [0.5, 0.5],
            ],
          },
        ],
      })

      expect(key).toMatch(/^files\/storage-ulid-img\/annotations\/annotation-.*\.webp$/)
      expect(s3Service.putObject).toHaveBeenCalledWith(
        'shumai',
        key,
        expect.any(Buffer),
        expect.any(Number),
        'image/webp',
      )
    })

    it('should generate PDF from text file including CJK characters', async () => {
      const txtFile = path.join(tempDir, 'test.txt')
      const pdfFile = path.join(tempDir, 'output.pdf')
      fs.writeFileSync(txtFile, 'Hello World\n你好世界\nこんにちは世界\n안녕하세요世界')

      await transcodeService.generatePdfFromText(txtFile, pdfFile)

      expect(fs.existsSync(pdfFile)).toBe(true)
      const stat = fs.statSync(pdfFile)
      expect(stat.size).toBeGreaterThan(0)
    })

    it('should generate PDF from CSV file including CJK characters', async () => {
      const csvFile = path.join(tempDir, 'test.csv')
      const pdfFile = path.join(tempDir, 'output.pdf')
      fs.writeFileSync(
        csvFile,
        'Name,Age,Country\nHello World,25,USA\n你好世界,30,China\nこんにちは,28,Japan\n안녕하세요,22,Korea',
      )

      await transcodeService.generatePdfFromCsv(csvFile, pdfFile)

      expect(fs.existsSync(pdfFile)).toBe(true)
      const stat = fs.statSync(pdfFile)
      expect(stat.size).toBeGreaterThan(0)
    })

    describe('watermark overlay helpers', () => {
      it('renderSvgToPng should rasterize the SVG to a PNG buffer', async () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>WM</text></svg>'
        const result = await transcodeService.renderSvgToPng(svg)
        expect(Buffer.isBuffer(result)).toBe(true)
        // sharp was invoked with the SVG bytes
        expect(sharp).toHaveBeenCalledWith(Buffer.from(svg))
      })

      it('downscaleImageToPng should resize, normalize to PNG and return dimensions', async () => {
        const result = await transcodeService.downscaleImageToPng(Buffer.from('raw-image'), 1024)
        expect(result.buffer).toBeDefined()
        expect(result.width).toBe(800)
        expect(result.height).toBe(600)
        // resize limited to the max dimension without enlargement
        const resizeCall = vi.mocked(sharp().resize).mock.calls[0] as unknown[]
        expect(resizeCall[0]).toBe(1024)
        expect(resizeCall[1]).toBe(1024)
        expect(resizeCall[2]).toEqual({
          fit: 'inside',
          withoutEnlargement: true,
        })
        expect(vi.mocked(sharp().png)).toHaveBeenCalled()
      })

      it('compositeOverlayToWebpFile should composite the overlay and write a webp file', async () => {
        const inputPath = path.join(tempDir, 'input.png')
        const outputPath = path.join(tempDir, 'output.webp')
        fs.writeFileSync(inputPath, 'fake-input')

        await transcodeService.compositeOverlayToWebpFile(
          inputPath,
          Buffer.from('overlay-png'),
          outputPath,
          1920,
          1080,
        )

        expect(fs.existsSync(outputPath)).toBe(true)
        expect(vi.mocked(sharp().resize)).toHaveBeenCalledWith(1920, 1080, {
          fit: 'inside',
        })
        expect(vi.mocked(sharp().composite)).toHaveBeenCalledWith([
          { input: Buffer.from('overlay-png') },
        ])
        expect(vi.mocked(sharp().webp)).toHaveBeenCalledWith({ quality: 90 })
        expect(vi.mocked(sharp().toFile)).toHaveBeenCalledWith(outputPath)
      })
    })
  })

  describe('sprites', () => {
    it('generateSprite extracts smart poster and generates sprite grid for small and short HDR inputs (single-pass)', async () => {
      const executedCommands: string[][] = []
      mockExec((_file, args, cb) => {
        if (args.includes('-filters')) {
          cb(null, { stdout: ' ... zscale ... \n ... tonemap ... ', stderr: '' })
          return {}
        }
        executedCommands.push(args)
        cb(null, { stdout: '', stderr: '' })
        return {}
      })

      const inputPath = path.join(tempDir, 'short.mp4')
      fs.writeFileSync(inputPath, 'dummy short video content')
      const spritePath = path.join(tempDir, 'sprite.webp')
      const posterPath = path.join(tempDir, 'poster.webp')
      await transcodeService.generateSprite(inputPath, spritePath, posterPath, 20, undefined, {
        isHdr: true,
        hdrType: 'pq',
        colorTransfer: 'smpte2084',
      })

      // Poster command
      const posterCmd = executedCommands.find((cmd) => cmd[cmd.length - 1] === posterPath)
      expect(posterCmd).toBeDefined()
      expect(posterCmd).toContain('-skip_frame')
      expect(posterCmd).toContain('nointra')
      const posterVf = posterCmd![posterCmd!.indexOf('-vf') + 1]
      expect(posterVf).toContain('thumbnail=12')
      expect(posterVf).toContain('reverse')
      expect(posterVf).toContain('scale=-2:300')

      // Sprite command
      const spriteCmd = executedCommands.find((cmd) => cmd[cmd.length - 1] === spritePath)
      expect(spriteCmd).toBeDefined()
      const filterIdx = spriteCmd!.indexOf('-filter_complex')
      expect(filterIdx).toBeGreaterThan(-1)
      const filterStr = spriteCmd![filterIdx + 1]
      expect(filterStr).toContain('fps=')
      expect(filterStr).toContain('scale=w=300:h=-2')
      expect(filterStr).toContain('tile=10x10[sprite_out]')
    })

    it('generateSprite extracts smart poster and generates sprite grid for small and short SDR inputs (single-pass)', async () => {
      const executedCommands: string[][] = []
      mockExec((_file, args, cb) => {
        executedCommands.push(args)
        cb(null, { stdout: '', stderr: '' })
        return {}
      })

      const inputPath = path.join(tempDir, 'short.mp4')
      fs.writeFileSync(inputPath, 'dummy short video content')
      const spritePath = path.join(tempDir, 'sprite.webp')
      const posterPath = path.join(tempDir, 'poster.webp')
      await transcodeService.generateSprite(inputPath, spritePath, posterPath, 20)

      // Poster command
      const posterCmd = executedCommands.find((cmd) => cmd[cmd.length - 1] === posterPath)
      expect(posterCmd).toBeDefined()
      expect(posterCmd).toContain('-skip_frame')
      expect(posterCmd).toContain('nointra')
      const posterVf = posterCmd![posterCmd!.indexOf('-vf') + 1]
      expect(posterVf).toContain('thumbnail=12')
      expect(posterVf).toContain('reverse')

      // Sprite command
      const spriteCmd = executedCommands.find((cmd) => cmd[cmd.length - 1] === spritePath)
      expect(spriteCmd).toBeDefined()
      const filterIdx = spriteCmd!.indexOf('-filter_complex')
      expect(filterIdx).toBeGreaterThan(-1)
      const filterStr = spriteCmd![filterIdx + 1]
      expect(filterStr).toContain('[0:V]fps=')
      expect(filterStr).toContain('scale=w=300:h=-2,tile=10x10[sprite_out]')
    })

    it('generateSprite uses seek-pool for long inputs (>30s) and generates sprite and poster', async () => {
      const dummyWebp = await sharp({
        create: { width: 300, height: 168, channels: 3, background: { r: 50, g: 50, b: 50 } },
      })
        .webp()
        .toBuffer()

      const executedCommands: string[][] = []
      mockExec((_file, args, cb) => {
        if (args.includes('-filters')) {
          cb(null, { stdout: ' ... zscale ... \n ... tonemap ... ', stderr: '' })
          return {}
        }
        executedCommands.push(args)
        const outPath = args[args.length - 1]
        if (outPath && outPath.endsWith('.webp')) {
          fs.writeFileSync(outPath, dummyWebp)
        }
        cb(null, { stdout: '', stderr: '' })
        return {}
      })

      const inputPath = path.join(tempDir, 'long.mp4')
      fs.writeFileSync(inputPath, 'dummy long video content')
      const spritePath = path.join(tempDir, 'sprite_pool.webp')
      const posterPath = path.join(tempDir, 'poster_pool.webp')

      await transcodeService.generateSprite(inputPath, spritePath, posterPath, 120, undefined, {
        isHdr: true,
        hdrType: 'pq',
        colorTransfer: 'smpte2084',
      })

      // Poster was extracted with smart poster filter
      const posterCmd = executedCommands.find((cmd) => cmd[cmd.length - 1] === posterPath)
      expect(posterCmd).toBeDefined()
      expect(posterCmd).toContain('-skip_frame')
      expect(posterCmd).toContain('nointra')
      const posterVf = posterCmd![posterCmd!.indexOf('-vf') + 1]
      expect(posterVf).toContain('thumbnail=12')
      expect(posterVf).toContain('reverse')
      expect(posterVf).toContain('scale=-2:300')
      expect(fs.existsSync(posterPath)).toBe(true)

      // 100 seek calls were performed for frames
      const frameCmds = executedCommands.filter((cmd) => cmd[cmd.length - 1].includes('frame_'))
      expect(frameCmds.length).toBe(100)
      // Check pre-scaling before tonemap filter
      expect(frameCmds[0].some((arg) => arg.includes('scale=300:-2'))).toBe(true)

      // Sprite file was generated by Sharp
      expect(fs.existsSync(spritePath)).toBe(true)
      expect(
        vi.mocked(sharp).mock.calls.some((call) => {
          const create = (call[0] as { create?: { width: number; height: number } })?.create
          return create?.width === 8000 && create?.height === 6000
        }),
      ).toBe(true)
    })

    it('generateSprite seek-pool resiliently handles frame failure and abort signal', async () => {
      const dummyWebp = await sharp({
        create: { width: 300, height: 168, channels: 3, background: { r: 10, g: 20, b: 30 } },
      })
        .webp()
        .toBuffer()

      mockExec((_file, args, cb) => {
        const outPath = args[args.length - 1]
        // Simulate failure on frame 50
        if (outPath && outPath.includes('frame_050')) {
          cb(new Error('Simulated frame decode error'), { stdout: '', stderr: 'error' })
          return {}
        }
        if (outPath && outPath.endsWith('.webp')) {
          fs.writeFileSync(outPath, dummyWebp)
        }
        cb(null, { stdout: '', stderr: '' })
        return {}
      })

      const inputPath = path.join(tempDir, 'long_fail.mp4')
      fs.writeFileSync(inputPath, 'dummy video')
      const spritePath = path.join(tempDir, 'sprite_resilient.webp')
      const posterPath = path.join(tempDir, 'poster_resilient.webp')

      // Should not throw even with frame_050 failure
      await transcodeService.generateSprite(inputPath, spritePath, posterPath, 60)
      expect(fs.existsSync(spritePath)).toBe(true)

      // Test abort signal
      const controller = new AbortController()
      controller.abort()
      await expect(
        transcodeService.generateSprite(inputPath, spritePath, posterPath, 60, controller.signal),
      ).rejects.toThrow('Sprite generation cancelled')
    })

    it('generateSprite rejects with cancellation error if aborted while Sharp toFile is pending', async () => {
      const dummyWebp = await sharp({
        create: { width: 300, height: 168, channels: 3, background: { r: 10, g: 20, b: 30 } },
      })
        .webp()
        .toBuffer()

      const controller = new AbortController()

      mockExecWithOptions((_file, args, optOrCb, maybeCb) => {
        const cb = (typeof optOrCb === 'function' ? optOrCb : maybeCb) as (
          err: Error | null,
          res: { stdout: string; stderr: string },
        ) => void
        const outPath = args[args.length - 1]
        if (outPath && outPath.endsWith('.webp')) {
          fs.writeFileSync(outPath, dummyWebp)
        }
        cb(null, { stdout: '', stderr: '' })
        return {}
      })

      // Hook into Sharp toFile: trigger abort while toFile is pending
      const mockSharpInstance = vi.mocked(sharp())
      mockSharpInstance.toFile.mockImplementationOnce(async (filePath: string) => {
        controller.abort()
        fs.writeFileSync(filePath, 'fake-webp-data')
        return {
          format: 'webp',
          size: 14,
          width: 3000,
          height: 1680,
          channels: 4,
          premultiplied: false,
          hasAlpha: false,
        }
      })

      const inputPath = path.join(tempDir, 'cancel_during_sharp.mp4')
      fs.writeFileSync(inputPath, 'dummy video')
      const spritePath = path.join(tempDir, 'sprite_cancel.webp')
      const posterPath = path.join(tempDir, 'poster_cancel.webp')

      await expect(
        transcodeService.generateSprite(inputPath, spritePath, posterPath, 60, controller.signal),
      ).rejects.toThrow('Sprite generation cancelled')
    })
  })

  describe('generatePoster', () => {
    it('generates poster with fast intra skipping and intelligent filter graph', async () => {
      let executedArgs: string[] = []
      mockExec((_file, args, cb) => {
        executedArgs = args
        cb(null, { stdout: '', stderr: '' })
        return {}
      })

      const inputPath = path.join(tempDir, 'sample.mp4')
      const outputPath = path.join(tempDir, 'poster.webp')
      await transcodeService.generatePoster(inputPath, outputPath)

      expect(executedArgs).toContain('-skip_frame')
      expect(executedArgs).toContain('nointra')
      expect(executedArgs).toContain('-frames:v')
      expect(executedArgs).toContain('1')
      expect(executedArgs).toContain('-update')
      expect(executedArgs).toContain('1')
      expect(executedArgs).toContain('-c:v')
      expect(executedArgs).toContain('libwebp')

      const vfIndex = executedArgs.indexOf('-vf')
      expect(vfIndex).toBeGreaterThan(-1)
      const vf = executedArgs[vfIndex + 1]
      expect(vf).toContain('fps=12:start_time=0:eof_action=pass:round=down')
      expect(vf).toContain('thumbnail=12')
      expect(vf).toContain(
        'select=gt(scene\\,0.1)-eq(prev_selected_n\\,n)+isnan(prev_selected_n)+gt(n\\,20)',
      )
      expect(vf).toContain('trim=end_frame=2')
      expect(vf).toContain('reverse')
      expect(vf).toContain('scale=-2:300:force_original_aspect_ratio=decrease')
    })

    it('omits -skip_frame nointra for MPEG-TS files (.ts / .m2ts / .mts)', async () => {
      let executedArgs: string[] = []
      mockExec((_file, args, cb) => {
        executedArgs = args
        cb(null, { stdout: '', stderr: '' })
        return {}
      })

      const inputPath = path.join(tempDir, 'stream.m2ts')
      const outputPath = path.join(tempDir, 'poster.webp')
      await transcodeService.generatePoster(inputPath, outputPath)

      expect(executedArgs).not.toContain('-skip_frame')
      expect(executedArgs).not.toContain('nointra')
      expect(executedArgs).toContain('-i')
      expect(executedArgs).toContain(inputPath)
    })

    it('omits -skip_frame nointra for signed remote MPEG-TS URLs with query parameters', async () => {
      let executedArgs: string[] = []
      mockExec((_file, args, cb) => {
        executedArgs = args
        cb(null, { stdout: '', stderr: '' })
        return {}
      })

      const signedUrl =
        'https://storage.example.com/videos/stream.ts?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abcdef123'
      const outputPath = path.join(tempDir, 'poster.webp')
      await transcodeService.generatePoster(signedUrl, outputPath)

      expect(executedArgs).not.toContain('-skip_frame')
      expect(executedArgs).not.toContain('nointra')
      expect(executedArgs).toContain('-reconnect')
      expect(executedArgs).toContain('-i')
      expect(executedArgs).toContain(signedUrl)
    })

    it('adds reconnect options for remote input sources', async () => {
      let executedArgs: string[] = []
      mockExec((_file, args, cb) => {
        executedArgs = args
        cb(null, { stdout: '', stderr: '' })
        return {}
      })

      const inputUrl = 'https://example.com/video.mp4'
      const outputPath = path.join(tempDir, 'poster.webp')
      await transcodeService.generatePoster(inputUrl, outputPath)

      expect(executedArgs).toContain('-reconnect')
      expect(executedArgs).toContain('1')
      expect(executedArgs).toContain('-reconnect_streamed')
      expect(executedArgs).toContain('-reconnect_delay_max')
    })

    it('applies HDR tone mapping filter when isHdr is true', async () => {
      let executedArgs: string[] = []
      mockExec((_file, args, cb) => {
        if (args.includes('-filters')) {
          cb(null, { stdout: ' ... zscale ... \n ... tonemap ... ', stderr: '' })
          return {}
        }
        executedArgs = args
        cb(null, { stdout: '', stderr: '' })
        return {}
      })

      const inputPath = path.join(tempDir, 'hdr.mp4')
      const outputPath = path.join(tempDir, 'poster.webp')
      await transcodeService.generatePoster(inputPath, outputPath, {
        isHdr: true,
        hdrType: 'pq',
        colorTransfer: 'smpte2084',
      })

      const vfIndex = executedArgs.indexOf('-vf')
      expect(vfIndex).toBeGreaterThan(-1)
      const vf = executedArgs[vfIndex + 1]
      expect(vf).toContain('zscale=tin=smpte2084')
      expect(vf).toContain('tonemap=tonemap=hable')
      expect(vf).toContain('scale=-2:300')
    })

    it('rejects with cancellation error if aborted before or during execution', async () => {
      const controller = new AbortController()
      controller.abort()

      const inputPath = path.join(tempDir, 'aborted.mp4')
      const outputPath = path.join(tempDir, 'poster.webp')

      await expect(
        transcodeService.generatePoster(inputPath, outputPath, { signal: controller.signal }),
      ).rejects.toThrow('Poster generation cancelled')
    })
  })

  describe('generate3dViews', () => {
    it('executes ffmpeg with 2x2 grid filter, libwebp encoder, and q=85', async () => {
      let executedArgs: string[] = []
      mockExec(
        (
          _cmd: string,
          args: string[],
          cb: (err: Error | null, result: { stdout: string; stderr: string }) => void,
        ) => {
          executedArgs = args
          cb(null, { stdout: '', stderr: '' })
        },
      )

      const inputPath = path.join(tempDir, 'turntable.mp4')
      const outputPath = path.join(tempDir, 'views.webp')

      await transcodeService.generate3dViews(inputPath, outputPath)

      expect(child_process.execFile).toHaveBeenCalledWith(
        'ffmpeg',
        expect.any(Array),
        expect.any(Function),
      )
      expect(executedArgs).toEqual([
        '-y',
        '-loglevel',
        'warning',
        '-i',
        inputPath,
        '-filter_complex',
        "[0:v]select='eq(n\\,0)+eq(n\\,6)+eq(n\\,12)+eq(n\\,18)',scale=1440:1440,tile=2x2[views_out]",
        '-map',
        '[views_out]',
        '-frames:v',
        '1',
        '-c:v',
        'libwebp',
        '-q:v',
        '85',
        outputPath,
      ])
    })

    it('passes abort signal to execFile when provided', async () => {
      const controller = new AbortController()
      let optionsPassed: unknown = null
      mockExecWithOptions(
        (_cmd: string, _args: string[], optionsOrCb: unknown, maybeCb?: unknown) => {
          const cb = (typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb) as (
            err: unknown,
            result: { stdout: string; stderr: string },
          ) => void
          if (typeof optionsOrCb !== 'function') {
            optionsPassed = optionsOrCb
          }
          cb(null, { stdout: '', stderr: '' })
        },
      )

      const inputPath = path.join(tempDir, 'turntable.mp4')
      const outputPath = path.join(tempDir, 'views.webp')

      await transcodeService.generate3dViews(inputPath, outputPath, controller.signal)

      expect(optionsPassed).toMatchObject({ signal: controller.signal })
    })

    it('rejects with cancellation error if aborted before execution', async () => {
      const controller = new AbortController()
      controller.abort()

      const inputPath = path.join(tempDir, 'aborted.mp4')
      const outputPath = path.join(tempDir, 'views.webp')

      await expect(
        transcodeService.generate3dViews(inputPath, outputPath, controller.signal),
      ).rejects.toThrow('3D views generation cancelled')
    })
  })

  describe('HLS utilities', () => {
    it('builds master playlist correctly with bandwidth and codecs', () => {
      const playlist = buildHlsMasterPlaylist([
        { resolution: '1080p', width: 1920, height: 1080, bitrateBps: 4_500_000, isHdr: false },
        { resolution: '720p', width: 1280, height: 720, bitrateBps: 2_500_000, isHdr: false },
        { resolution: '480p', width: 854, height: 480, bitrateBps: 1_200_000, isHdr: false },
      ])

      expect(playlist).toContain('#EXTM3U')
      expect(playlist).toContain('#EXT-X-VERSION:7')
      expect(playlist).toContain('#EXT-X-INDEPENDENT-SEGMENTS')
      expect(playlist).toContain('RESOLUTION=1920x1080')
      expect(playlist).toContain('BANDWIDTH=4628000')
      expect(playlist).toContain('1080p/index.m3u8')
      expect(playlist).toContain('RESOLUTION=1280x720')
      expect(playlist).toContain('720p/index.m3u8')
      expect(playlist).toContain('RESOLUTION=854x480')
      expect(playlist).toContain('480p/index.m3u8')
    })

    it('builds master playlist with HDR codec when isHdr is true', () => {
      const playlist = buildHlsMasterPlaylist([
        { resolution: '1080p', width: 1920, height: 1080, bitrateBps: 4_500_000, isHdr: true },
      ])
      expect(playlist).toContain('CODECS="avc1.640028,mp4a.40.2"')
    })

    it('rewrites variant m3u8 playlist with presigned S3 URLs', async () => {
      const sampleM3u8 = [
        '#EXTM3U',
        '#EXT-X-VERSION:7',
        '#EXT-X-TARGETDURATION:4',
        '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXT-X-MAP:URI="init.mp4"',
        '#EXTINF:4.000000,',
        'segment_000.m4s',
        '#EXTINF:4.000000,',
        'segment_001.m4s',
        '#EXT-X-ENDLIST',
      ].join('\n')

      const rewritten = await rewriteM3u8WithPresignedUrls(
        sampleM3u8,
        'files/asset1/hls/1080p',
        'shumai',
      )

      expect(rewritten).toContain(
        '#EXT-X-MAP:URI="https://presigned.example.com/files/asset1/hls/1080p/init.mp4"',
      )
      expect(rewritten).toContain(
        'https://presigned.example.com/files/asset1/hls/1080p/segment_000.m4s',
      )
      expect(rewritten).toContain(
        'https://presigned.example.com/files/asset1/hls/1080p/segment_001.m4s',
      )
      expect(rewritten).toContain('#EXTINF:4.000000,')
      expect(rewritten).toContain('#EXT-X-ENDLIST')
    })

    it('executes transcodeHlsRendition with correct fMP4 CMAF parameters', async () => {
      let executedArgs: string[] = []
      // child_process.execFile mock signature
      mockExec(
        (
          _file: string,
          args: string[],
          cb: (err: Error | null, result: { stdout: string; stderr: string }) => void,
        ) => {
          executedArgs = args
          cb(null, { stdout: '', stderr: '' })
        },
      )

      const outputDir = path.join(tempDir, 'hls_output')
      fs.mkdirSync(outputDir, { recursive: true })

      await transcodeService.transcodeHlsRendition({
        inputFile: 'input.mp4',
        outputDir,
        width: 1920,
        height: 1080,
        frameRate: 30,
        hardwareAcceleration: 'off',
        threads: 4,
      })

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
  })
})
