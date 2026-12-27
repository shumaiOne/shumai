import { mediaFixture } from '@shumai/db/test'
import { metadataService } from '@shumai/core/src/metadata/metadata'
import { s3Service } from '@shumai/core/src/s3/s3'
import { prisma, AssetStatus, AssetType } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import {
  registerLocalTaskAbortController,
  unregisterLocalTaskAbortController,
} from '@shumai/workflow-core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { gotenbergService } from '@shumai/core/src/gotenberg/gotenberg'
import { transcodeService } from '@shumai/core/src/transcode/transcode'
import { sampleVideoChunkSprite } from '@shumai/core/src/transcode/video-chunk-sprite'
import * as child_process from 'child_process'
import * as fs from 'fs'

type ExecCallback = (err: Error | null, result: { stdout: string; stderr: string }) => void
type ExecHandler = (command: string, args: string[], callback: ExecCallback) => void
type ExecWithOptions = (
  command: string,
  args: string[],
  options: { signal?: AbortSignal },
  callback: ExecCallback,
) => void

// The promisified calls use both the plain and options overloads.
const execFileStub = vi.hoisted(() => vi.fn())
vi.mock('child_process', () => ({ execFile: execFileStub }))
function mockExec(handler: ExecHandler) {
  execFileStub.mockImplementation(handler)
}
function mockExecWithOptions(handler: ExecWithOptions) {
  execFileStub.mockImplementation(handler)
}
vi.mock('@shumai/core/src/transcode/video-chunk-sprite', () => ({
  composeVideoChunkSprite: vi.fn(),
  sampleVideoChunkSprite: vi.fn(),
}))
import {
  withinReuseBitrate,
  ensureLocalMediaFile,
  getMediaInfoActivity,
  overlayAnnotationsActivity,
  renderPdfPagesActivity,
  takeScreenshotsActivity,
  transcodeVideoActivity,
  transcodeHlsActivity,
  transcodeAudioActivity,
  updateAssetMediaActivity,
  downloadMediaToTmpActivity,
  transcodeImageActivity,
  extractPosterActivity,
  generateSpriteActivity,
  generatePdfProxyActivity,
  transcodeVideoChunkActivity,
  deleteS3ObjectActivity,
  createAutofillTaskIfEnabledActivity,
  createEmbeddingTaskIfEnabledActivity,
} from './transcode'

vi.mock('@shumai/core/src/s3/s3', () => ({
  s3Service: {
    getObject: vi.fn(),
    putObject: vi.fn(),
    headObject: vi.fn(),
    presign: vi.fn(),
    downloadToFile: vi.fn(),
    deleteObject: vi.fn(),
    resolveInput: vi.fn().mockImplementation(async (_bucket, key) => `https://mock-url/${key}`),
  },
}))

vi.mock('@shumai/core/src/transcode/transcode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shumai/core/src/transcode/transcode')>()
  return {
    ...actual,
    transcodeService: {
      getVideoInfo: vi.fn(),
      getAudioInfo: vi.fn(),
      getImageInfo: vi.fn(),
      getPdfInfo: vi.fn().mockResolvedValue({
        originalWidth: 800,
        originalHeight: 1000,
        duration: 0,
        bitRate: 0,
        frameRate: 0,
        totalFrames: 10,
        hasAudio: false,
        mimeType: 'application/pdf',
      }),
      transcodeVideo: vi.fn(),
      transcodeHlsRendition: vi.fn(),
      inspectMp4Proxy: vi.fn().mockResolvedValue({
        width: 1280,
        height: 720,
        codecString: 'avc1.64001f',
        bitrate: 2_400_000,
        bitDepth: 8,
        pixelFormat: 'yuv420p',
        colorPrimaries: 'bt709',
        colorTransfer: 'bt709',
        colorSpace: 'bt709',
        colorRange: 'tv',
      }),
      transcodeAudio: vi.fn(),
      transcodeImage: vi.fn(),
      generateSprite: vi.fn(),
      generatePoster: vi.fn(),
      generatePdfSprite: vi.fn().mockResolvedValue({
        pageCount: 10,
        originalWidth: 800,
        originalHeight: 1000,
      }),
      generatePdfFromText: vi.fn(),
      generatePdfFromCsv: vi.fn(),
      createTempDir: vi.fn().mockReturnValue('/tmp'),
      removeDir: vi.fn(),
      takeScreenshots: vi.fn(),
      overlayAnnotations: vi.fn(),
      renderPdfPages: vi.fn(),
      getAvailableFilters: vi.fn().mockResolvedValue(new Set(['zscale', 'tonemap'])),
    },
  }
})

vi.mock('@shumai/core/src/metadata/metadata', () => ({
  metadataService: {
    updateAssetMetadata: vi.fn(),
  },
}))

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>()
  return {
    ...actual,
    readFileSync: vi.fn().mockReturnValue(Buffer.from('fake data')),
    statSync: vi.fn().mockReturnValue({ size: 9 }),
    existsSync: vi.fn().mockReturnValue(true),
    mkdirSync: vi.fn(),
    unlinkSync: vi.fn(),
  }
})

describe('Transcode Activities', () => {
  setupTestDbHooks()

  beforeEach(async () => {
    vi.clearAllMocks()
    const fs = await import('fs')
    vi.mocked(fs.readFileSync).mockImplementation(() => Buffer.from('fake data') as never)
    vi.mocked(fs.existsSync).mockReturnValue(true)
  })

  it('should convert CSV via Gotenberg in landscape mode when maxCols > 5', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'wide.csv', type: 'file', status: 'uploaded' },
    })

    const fs = await import('fs')
    vi.mocked(fs.readFileSync).mockImplementation((_path: unknown, options?: unknown) => {
      if (options) {
        return 'c1,c2,c3,c4,c5,c6,c7\n1,2,3,4,5,6,7' as never
      }
      return Buffer.from('fake data') as never
    })
    vi.spyOn(gotenbergService, 'isAvailable').mockResolvedValue(true)
    const convertSpy = vi
      .spyOn(gotenbergService, 'convertDocumentToPdf')
      .mockResolvedValue(Buffer.from('fake pdf landscape csv'))

    const res = await generatePdfProxyActivity({
      assetId: asset.id,
      assetKey: 'files/asset1/wide.csv',
      filePath: '/tmp/wide.csv',
      mediaType: 'text/csv',
      filename: 'wide.csv',
    })

    expect(res.pdfProxyKey).toBe('files/asset1/proxy.pdf')
    expect(convertSpy).toHaveBeenCalledWith('/tmp/wide.csv', 'wide.csv', { landscape: true })
    vi.mocked(fs.readFileSync).mockImplementation(() => Buffer.from('fake data') as never)
  })

  it('should convert CSV via Gotenberg in portrait mode when maxCols <= 5', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'narrow.csv', type: 'file', status: 'uploaded' },
    })

    const fs = await import('fs')
    vi.mocked(fs.readFileSync).mockImplementation((_path: unknown, options?: unknown) => {
      if (options) {
        return 'c1,c2,c3\n1,2,3' as never
      }
      return Buffer.from('fake data') as never
    })
    vi.spyOn(gotenbergService, 'isAvailable').mockResolvedValue(true)
    const convertSpy = vi
      .spyOn(gotenbergService, 'convertDocumentToPdf')
      .mockResolvedValue(Buffer.from('fake pdf portrait csv'))

    const res = await generatePdfProxyActivity({
      assetId: asset.id,
      assetKey: 'files/asset1/narrow.csv',
      filePath: '/tmp/narrow.csv',
      mediaType: 'text/csv',
      filename: 'narrow.csv',
    })

    expect(res.pdfProxyKey).toBe('files/asset1/proxy.pdf')
    expect(convertSpy).toHaveBeenCalledWith('/tmp/narrow.csv', 'narrow.csv', { landscape: false })
    vi.mocked(fs.readFileSync).mockImplementation(() => Buffer.from('fake data') as never)
  })

  it('should call getVideoInfo and set file_type to video', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'v.mp4', type: 'file', status: 'uploaded' },
    })
    vi.mocked(transcodeService.getVideoInfo).mockResolvedValue({
      originalWidth: 1920,
      originalHeight: 1080,
      duration: 10,
      bitRate: 1000,
      videoBitRate: 850000,
      pixelFormat: 'yuv422p10le',
      frameRate: 30,
      totalFrames: 300,
      hasAudio: true,
      videoCodec: 'Advanced Video Coding',
      audioCodec: 'MPEG-4 Audio',
      audioChannels: 2,
      audioSampleRate: 48000,
      audioBitDepth: 16,
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      colorSpace: 'bt709',
      colorRange: 'tv',
      dvProfile: 8,
      dvCompatibilityId: 2,
      rotation: -90,
      mimeType: 'video/mp4',
    })

    const result = await getMediaInfoActivity({
      assetId: asset.id,
      filePath: '/tmp/v.mp4',
      proxyType: 'video',
      mediaType: 'video/mp4',
    })

    expect(transcodeService.getVideoInfo).toHaveBeenCalledWith('/tmp/v.mp4')
    expect(result.duration).toBe(10)
    expect(result.metadata?.originalWidth).toBe(1920)
    expect(result.metadata?.rotation).toBe(-90)
    expect(result.metadata?.videoBitRate).toBe(850000)
    expect(result.metadata?.pixelFormat).toBe('yuv422p10le')
    expect(result.metadata?.videoCodec).toBe('Advanced Video Coding')
    expect(result.metadata?.audioCodec).toBe('MPEG-4 Audio')
    expect(result.metadata?.audioChannels).toBe(2)
    expect(result.metadata?.audioSampleRate).toBe(48000)
    expect(result.metadata?.audioBitDepth).toBe(16)
    expect(result.metadata?.colorRange).toBe('tv')
    expect(result.metadata?.dvProfile).toBe(8)
    expect(result.metadata?.dvCompatibilityId).toBe(2)
    expect(metadataService.updateAssetMetadata).toHaveBeenCalledWith(
      asset.id,
      expect.arrayContaining([
        { key: 'file_type', value: 'video' },
        { key: 'rotation', value: -90 },
      ]),
      true,
    )
  })

  it('should resolve presigned URL when assetKey is provided without filePath for video', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'remote-video.mp4', type: 'file', status: 'uploaded' },
    })

    vi.spyOn(s3Service, 'resolveInput').mockResolvedValueOnce(
      'http://s3.local/shumai/remote-video.mp4?presigned=true',
    )
    vi.mocked(transcodeService.getVideoInfo).mockResolvedValueOnce({
      originalWidth: 1920,
      originalHeight: 1080,
      duration: 15,
      bitRate: 1000000,
      videoBitRate: 800000,
      frameRate: 30,
      totalFrames: 450,
      hasAudio: false,
      mimeType: 'video/mp4',
    })

    const result = await getMediaInfoActivity({
      assetId: asset.id,
      assetKey: 'remote-video.mp4',
      proxyType: 'video',
      mediaType: 'video/mp4',
    })

    expect(s3Service.resolveInput).toHaveBeenCalledWith(expect.any(String), 'remote-video.mp4')
    expect(transcodeService.getVideoInfo).toHaveBeenCalledWith(
      'http://s3.local/shumai/remote-video.mp4?presigned=true',
    )
    expect(result.duration).toBe(15)
  })

  it('should downgrade proxyType to audio when getVideoInfo throws No video stream found but audio exists', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'audio-with-art.mp4', type: 'file', status: 'uploaded' },
    })

    vi.mocked(transcodeService.getVideoInfo).mockRejectedValueOnce(
      new Error('No video stream found'),
    )
    vi.mocked(transcodeService.getAudioInfo).mockResolvedValueOnce({
      originalWidth: 0,
      originalHeight: 0,
      duration: 42,
      bitRate: 192000,
      frameRate: 0,
      totalFrames: 0,
      hasAudio: true,
      audioCodec: 'aac',
      audioChannels: 2,
      audioSampleRate: 44100,
      audioBitDepth: 16,
      audioStreamIndex: 0,
      mimeType: 'audio/mp4',
    })

    const result = await getMediaInfoActivity({
      assetId: asset.id,
      filePath: '/tmp/audio-with-art.mp4',
      proxyType: 'video',
      mediaType: 'video/mp4',
    })

    expect(transcodeService.getVideoInfo).toHaveBeenCalledWith('/tmp/audio-with-art.mp4')
    expect(transcodeService.getAudioInfo).toHaveBeenCalledWith('/tmp/audio-with-art.mp4')
    expect(result.proxyType).toBe('audio')
    expect(result.duration).toBe(42)
    expect(result.metadata?.hasAudio).toBe(true)
    expect(result.metadata?.audioStreamIndex).toBe(0)
    expect(result.metadata?.videoStreamIndex).toBeUndefined()
    expect(metadataService.updateAssetMetadata).toHaveBeenCalledWith(
      asset.id,
      expect.arrayContaining([
        { key: 'file_type', value: 'audio' },
        { key: 'proxy_type', value: 'audio' },
        { key: 'duration', value: 42 },
      ]),
      true,
    )
  })

  it('should populate videoStreamIndex and audioStreamIndex in mediaInfo.metadata', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'dual-stream.mp4', type: 'file', status: 'uploaded' },
    })

    vi.mocked(transcodeService.getVideoInfo).mockResolvedValueOnce({
      originalWidth: 1920,
      originalHeight: 1080,
      duration: 15,
      bitRate: 2000000,
      frameRate: 30,
      totalFrames: 450,
      hasAudio: true,
      videoCodec: 'h264',
      audioCodec: 'aac',
      videoStreamIndex: 1,
      audioStreamIndex: 2,
      mimeType: 'video/mp4',
    })

    const result = await getMediaInfoActivity({
      assetId: asset.id,
      filePath: '/tmp/dual-stream.mp4',
      proxyType: 'video',
      mediaType: 'video/mp4',
    })

    expect(result.metadata?.videoStreamIndex).toBe(1)
    expect(result.metadata?.audioStreamIndex).toBe(2)
  })

  it('should call getImageInfo and set file_type to image', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'i.png', type: 'file', status: 'uploaded' },
    })
    vi.mocked(transcodeService.getImageInfo).mockResolvedValue({
      originalWidth: 800,
      originalHeight: 600,
      duration: 0,
      bitRate: 0,
      frameRate: 0,
      totalFrames: 0,
      hasAudio: false,
      mimeType: 'image/png',
    })

    const result = await getMediaInfoActivity({
      assetId: asset.id,
      filePath: '/tmp/i.png',
      proxyType: 'image',
      mediaType: 'image/png',
    })

    expect(transcodeService.getImageInfo).toHaveBeenCalledWith('/tmp/i.png')
    expect(result.metadata?.originalWidth).toBe(800)
    expect(result.metadata?.duration).toBe(0)
    expect(metadataService.updateAssetMetadata).toHaveBeenCalledWith(
      asset.id,
      expect.arrayContaining([{ key: 'file_type', value: 'image' }]),
      true,
    )
  })

  it('should set file_type to audio for audio files and extract audio metadata', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'a.mp3', type: 'file', status: 'uploaded' },
    })
    vi.mocked(transcodeService.getAudioInfo).mockResolvedValue({
      originalWidth: 0,
      originalHeight: 0,
      duration: 45.5,
      bitRate: 128000,
      frameRate: 0,
      totalFrames: 0,
      hasAudio: true,
      audioCodec: 'mp3',
      audioChannels: 2,
      audioSampleRate: 44100,
      audioBitDepth: 16,
      mimeType: 'audio/mpeg',
    })

    const result = await getMediaInfoActivity({
      assetId: asset.id,
      filePath: '/tmp/a.mp3',
      proxyType: 'audio',
      mediaType: 'audio/mpeg',
    })

    expect(transcodeService.getAudioInfo).toHaveBeenCalledWith('/tmp/a.mp3')
    expect(result.duration).toBe(45.5)
    expect(result.metadata?.duration).toBe(45.5)
    expect(result.metadata?.audioCodec).toBe('mp3')
    expect(result.metadata?.audioChannels).toBe(2)
    expect(result.metadata?.audioSampleRate).toBe(44100)
    expect(result.metadata?.audioBitDepth).toBe(16)

    expect(metadataService.updateAssetMetadata).toHaveBeenCalledWith(
      asset.id,
      expect.arrayContaining([
        { key: 'file_type', value: 'audio' },
        { key: 'duration', value: 45.5 },
        { key: 'audio_codec', value: 'mp3' },
        { key: 'audio_channels', value: 2 },
        { key: 'audio_sample_rate', value: 44100 },
        { key: 'audio_bit_depth', value: 16 },
      ]),
      true,
    )
  })

  it('should set file_type to document for pdf/text files', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'd.pdf', type: 'file', status: 'uploaded' },
    })

    await getMediaInfoActivity({
      assetId: asset.id,
      filePath: '/tmp/d.pdf',
      proxyType: 'pdf',
      mediaType: 'application/pdf',
    })

    expect(metadataService.updateAssetMetadata).toHaveBeenCalledWith(
      asset.id,
      expect.arrayContaining([
        { key: 'file_type', value: 'document' },
        { key: 'proxy_type', value: 'pdf' },
      ]),
      true,
    )
  })

  it('should generate PDF proxy for text/csv files in generatePdfProxyActivity', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'test.txt', type: 'file', status: 'uploaded' },
    })

    vi.spyOn(gotenbergService, 'isAvailable').mockResolvedValue(false)
    const generatePdfFromTextSpy = vi
      .spyOn(transcodeService, 'generatePdfFromText')
      .mockImplementation(async (_inPath, outPath) => {
        const fs = await import('fs')
        fs.writeFileSync(outPath, 'fake pdf content')
      })

    const res = await generatePdfProxyActivity({
      assetId: asset.id,
      assetKey: 'files/asset1/test.txt',
      filePath: '/tmp/test.txt',
      mediaType: 'text/plain',
      filename: 'test.txt',
    })

    expect(res.pdfProxyKey).toBe('files/asset1/proxy.pdf')
    expect(s3Service.putObject).toHaveBeenCalledWith(
      'shumai',
      'files/asset1/proxy.pdf',
      expect.anything(),
      expect.any(Number),
      'application/pdf',
    )
    expect(generatePdfFromTextSpy).toHaveBeenCalled()
    generatePdfFromTextSpy.mockRestore()
  })

  it('should generate PDF proxy for markdown files in generatePdfProxyActivity', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'README.md', type: 'file', status: 'uploaded' },
    })

    vi.spyOn(gotenbergService, 'isAvailable').mockResolvedValue(false)
    const generatePdfFromTextSpy = vi
      .spyOn(transcodeService, 'generatePdfFromText')
      .mockImplementation(async (_inPath, outPath) => {
        const fs = await import('fs')
        fs.writeFileSync(outPath, 'fake pdf content from md')
      })

    const res = await generatePdfProxyActivity({
      assetId: asset.id,
      assetKey: 'files/asset1/README.md',
      filePath: '/tmp/README.md',
      mediaType: 'text/markdown',
      filename: 'README.md',
    })

    expect(res.pdfProxyKey).toBe('files/asset1/proxy.pdf')
    expect(generatePdfFromTextSpy).toHaveBeenCalledWith(
      '/tmp/README.md',
      expect.stringContaining('proxy.pdf'),
    )
    generatePdfFromTextSpy.mockRestore()
  })

  it('should convert markdown document via Gotenberg Chromium in generatePdfProxyActivity when available', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'README.md', type: 'file', status: 'uploaded' },
    })

    vi.spyOn(gotenbergService, 'isAvailable').mockResolvedValue(true)
    const convertMdSpy = vi
      .spyOn(gotenbergService, 'convertMarkdownToPdf')
      .mockResolvedValue(Buffer.from('fake pdf from gotenberg markdown'))

    const res = await generatePdfProxyActivity({
      assetId: asset.id,
      assetKey: 'files/asset1/README.md',
      filePath: '/tmp/README.md',
      mediaType: 'text/markdown',
      filename: 'README.md',
    })

    expect(res.pdfProxyKey).toBe('files/asset1/proxy.pdf')
    expect(convertMdSpy).toHaveBeenCalledWith('/tmp/README.md', 'README.md')
  })

  it('should convert office document via Gotenberg in generatePdfProxyActivity when available', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'document.docx', type: 'file', status: 'uploaded' },
    })

    vi.spyOn(gotenbergService, 'isAvailable').mockResolvedValue(true)
    const convertSpy = vi
      .spyOn(gotenbergService, 'convertDocumentToPdf')
      .mockResolvedValue(Buffer.from('fake pdf from gotenberg office'))

    const res = await generatePdfProxyActivity({
      assetId: asset.id,
      assetKey: 'files/asset1/document.docx',
      filePath: '/tmp/document.docx',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      filename: 'document.docx',
    })

    expect(res.pdfProxyKey).toBe('files/asset1/proxy.pdf')
    expect(convertSpy).toHaveBeenCalledWith('/tmp/document.docx', 'document.docx')
  })

  it('should convert html document via Gotenberg Chromium in generatePdfProxyActivity when available', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'index.html', type: 'file', status: 'uploaded' },
    })

    vi.spyOn(gotenbergService, 'isAvailable').mockResolvedValue(true)
    const convertHtmlSpy = vi
      .spyOn(gotenbergService, 'convertHtmlToPdf')
      .mockResolvedValue(Buffer.from('fake pdf from gotenberg html'))

    const res = await generatePdfProxyActivity({
      assetId: asset.id,
      assetKey: 'files/asset1/index.html',
      filePath: '/tmp/index.html',
      mediaType: 'text/html',
      filename: 'index.html',
    })

    expect(res.pdfProxyKey).toBe('files/asset1/proxy.pdf')
    expect(convertHtmlSpy).toHaveBeenCalledWith('/tmp/index.html', 'index.html')
  })

  it('should throw ApplicationFailure when Office document conversion is attempted but Gotenberg is unavailable', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'sheet.xlsx', type: 'file', status: 'uploaded' },
    })

    vi.spyOn(gotenbergService, 'isAvailable').mockResolvedValue(false)

    await expect(
      generatePdfProxyActivity({
        assetId: asset.id,
        assetKey: 'files/asset1/sheet.xlsx',
        filePath: '/tmp/sheet.xlsx',
        mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        filename: 'sheet.xlsx',
      }),
    ).rejects.toThrow('Gotenberg service is required for Office document conversion')
  })

  it('should throw ApplicationFailure when HTML document conversion is attempted but Gotenberg is unavailable', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'index.html', type: 'file', status: 'uploaded' },
    })

    vi.spyOn(gotenbergService, 'isAvailable').mockResolvedValue(false)

    await expect(
      generatePdfProxyActivity({
        assetId: asset.id,
        assetKey: 'files/asset1/index.html',
        filePath: '/tmp/index.html',
        mediaType: 'text/html',
        filename: 'index.html',
      }),
    ).rejects.toThrow('Gotenberg service is required for HTML document conversion')
  })

  it('should fallback to transcodeService.generatePdfFromCsv for CSV when Gotenberg is unavailable', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'data.csv', type: 'file', status: 'uploaded' },
    })

    vi.spyOn(gotenbergService, 'isAvailable').mockResolvedValue(false)
    const generatePdfFromCsvSpy = vi
      .spyOn(transcodeService, 'generatePdfFromCsv')
      .mockImplementation(async (_inPath, outPath) => {
        const fs = await import('fs')
        fs.writeFileSync(outPath, 'fake pdf from csv fallback')
      })

    const res = await generatePdfProxyActivity({
      assetId: asset.id,
      assetKey: 'files/asset1/data.csv',
      filePath: '/tmp/data.csv',
      mediaType: 'text/csv',
      filename: 'data.csv',
    })

    expect(res.pdfProxyKey).toBe('files/asset1/proxy.pdf')
    expect(generatePdfFromCsvSpy).toHaveBeenCalledWith(
      '/tmp/data.csv',
      expect.stringContaining('proxy.pdf'),
    )
    generatePdfFromCsvSpy.mockRestore()
  })

  it('should convert TXT document via Gotenberg when available', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'notes.txt', type: 'file', status: 'uploaded' },
    })

    vi.spyOn(gotenbergService, 'isAvailable').mockResolvedValue(true)
    const convertSpy = vi
      .spyOn(gotenbergService, 'convertDocumentToPdf')
      .mockResolvedValue(Buffer.from('fake pdf from txt gotenberg'))

    const res = await generatePdfProxyActivity({
      assetId: asset.id,
      assetKey: 'files/asset1/notes.txt',
      filePath: '/tmp/notes.txt',
      mediaType: 'text/plain',
      filename: 'notes.txt',
    })

    expect(res.pdfProxyKey).toBe('files/asset1/proxy.pdf')
    expect(convertSpy).toHaveBeenCalledWith('/tmp/notes.txt', 'notes.txt')
  })

  it('should fallback to transcodeService.generatePdfFromText for TXT when Gotenberg is unavailable', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'notes.txt', type: 'file', status: 'uploaded' },
    })

    vi.spyOn(gotenbergService, 'isAvailable').mockResolvedValue(false)
    const generatePdfFromTextSpy = vi
      .spyOn(transcodeService, 'generatePdfFromText')
      .mockImplementation(async (_inPath, outPath) => {
        const fs = await import('fs')
        fs.writeFileSync(outPath, 'fake pdf from txt fallback')
      })

    const res = await generatePdfProxyActivity({
      assetId: asset.id,
      assetKey: 'files/asset1/notes.txt',
      filePath: '/tmp/notes.txt',
      mediaType: 'text/plain',
      filename: 'notes.txt',
    })

    expect(res.pdfProxyKey).toBe('files/asset1/proxy.pdf')
    expect(generatePdfFromTextSpy).toHaveBeenCalledWith(
      '/tmp/notes.txt',
      expect.stringContaining('proxy.pdf'),
    )
    generatePdfFromTextSpy.mockRestore()
  })

  it('should set file_type to file for unknown types', async () => {
    const asset = await prisma.asset.create({
      data: { name: 'u.xyz', type: 'file', status: 'uploaded' },
    })

    await getMediaInfoActivity({
      assetId: asset.id,
      filePath: '/tmp/u.xyz',
      mediaType: 'application/octet-stream',
    })

    expect(metadataService.updateAssetMetadata).toHaveBeenCalledWith(
      asset.id,
      expect.arrayContaining([{ key: 'file_type', value: 'file' }]),
      true,
    )
  })

  it('should update asset media field', async () => {
    const asset = await prisma.asset.create({
      data: {
        name: 'v.mp4',
        storageKey: { create: { key: 'v.mp4' } },
        status: 'uploaded',
        type: 'file',
        hasJpegPreview: true,
      },
    })

    const mediaInfo = mediaFixture({ duration: 123 })
    await updateAssetMediaActivity({ assetId: asset.id, mediaInfo })

    const updated = await prisma.asset.findUnique({ where: { id: asset.id } })
    expect(updated).not.toBeNull()
    expect(updated?.media?.duration).toBe(123)
    expect(updated?.hasJpegPreview).toBe(false)
    expect(s3Service.putObject).toHaveBeenCalled()
  })

  it('should throw non-retryable ApplicationFailure and not upload when asset is pending_purge in updateAssetMediaActivity', async () => {
    const asset = await prisma.asset.create({
      data: {
        name: 'purging.mp4',
        storageKey: { create: { key: 'purging.mp4' } },
        status: 'pending_purge',
        type: 'file',
      },
    })

    const putObjectSpy = vi.mocked(s3Service.putObject)
    putObjectSpy.mockClear()

    await expect(
      updateAssetMediaActivity({
        assetId: asset.id,
        mediaInfo: mediaFixture({ duration: 100 }),
      }),
    ).rejects.toThrow('Asset not found, has no key, or is being purged')

    expect(putObjectSpy).not.toHaveBeenCalled()
  })

  it('should tolerate missing or deleted asset without throwing P2025 in updateAssetMediaActivity', async () => {
    const asset = await prisma.asset.create({
      data: {
        name: 'deleted-during-update.mp4',
        storageKey: { create: { key: 'deleted-during-update.mp4' } },
        status: 'uploaded',
        type: 'file',
      },
    })

    const putObjectSpy = vi.mocked(s3Service.putObject)
    putObjectSpy.mockClear()
    putObjectSpy.mockImplementationOnce(async () => {
      await prisma.asset.delete({ where: { id: asset.id } })
    })

    await expect(
      updateAssetMediaActivity({
        assetId: asset.id,
        mediaInfo: mediaFixture({ duration: 100 }),
      }),
    ).resolves.toBeUndefined()
  })

  it('should throw non-retryable ApplicationFailure and not upload when asset is pending_purge in transcodeVideoActivity', async () => {
    await prisma.asset.create({
      data: {
        name: 'purging-video.mp4',
        storageKey: { create: { key: 'purging-video.mp4' } },
        status: 'pending_purge',
        type: 'file',
      },
    })

    vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
    const putObjectSpy = vi.mocked(s3Service.putObject)
    putObjectSpy.mockClear()

    await expect(
      transcodeVideoActivity({
        assetKey: 'purging-video.mp4',
        filePath: '/tmp/purging-video.mp4',
        videoSpec: { resolution: '720p', width: 1280, height: 720 },
        duration: 10,
        originalFps: 30,
      }),
    ).rejects.toThrow('Asset or storage key has been purged or is pending purge')

    expect(putObjectSpy).not.toHaveBeenCalled()
  })

  it.each([
    { profile: undefined, key: 'files/source-720p.mp4' },
    {
      profile: { quality: 'compact' } as const,
      key: 'files/p1-compact-off/source-720p.mp4',
    },
    {
      profile: { quality: 'high' } as const,
      key: 'files/p1-high-off/source-720p.mp4',
    },
    {
      profile: { quality: 'high' } as const,
      stem: 'a'.repeat(230),
      key: 'files/p1-high-off/' + 'a'.repeat(230) + '-720p.mp4',
    },
  ])(
    'only reuses the requested H.264 profile at $key',
    async ({ profile, key, stem = 'source' }) => {
      vi.mocked(s3Service.headObject).mockResolvedValueOnce({
        key,
        size: 2048,
        contentType: 'video/mp4',
        lastModified: new Date(),
        eTag: 'cached',
      })
      const videoSpec = { resolution: '720p', width: 1280, height: 720, codec: 'h264' as const }
      const result = await transcodeVideoActivity({
        assetKey: 'files/' + stem + '.mp4',
        filePath: '/tmp/' + stem + '.mp4',
        profile,
        videoSpec,
        duration: 10,
        originalFps: 30,
      })
      expect(s3Service.headObject).toHaveBeenCalledWith(expect.any(String), key)
      expect(s3Service.resolveInput).toHaveBeenCalledWith(expect.any(String), key)
      expect(s3Service.downloadToFile).not.toHaveBeenCalled()
      expect(transcodeService.inspectMp4Proxy).toHaveBeenCalledWith(`https://mock-url/${key}`)
      expect(result).toEqual({
        ...videoSpec,
        key,
        size: 2048,
        codecString: 'avc1.64001f',
        bitrate: 2_400_000,
        bitDepth: 8,
        pixelFormat: 'yuv420p',
        colorPrimaries: 'bt709',
        colorTransfer: 'bt709',
        colorSpace: 'bt709',
        colorRange: 'tv',
      })
      expect(transcodeService.transcodeVideo).not.toHaveBeenCalled()
      expect(s3Service.putObject).not.toHaveBeenCalled()
    },
  )

  it('fails with non-retryable ApplicationFailure when inspecting a corrupt cached MP4 proxy fails', async () => {
    const key = 'files/corrupt-720p.mp4'
    vi.mocked(s3Service.headObject).mockResolvedValueOnce({
      key,
      size: 128,
      contentType: 'video/mp4',
      lastModified: new Date(),
      eTag: 'corrupt',
    })
    vi.mocked(transcodeService.inspectMp4Proxy).mockRejectedValueOnce(
      new Error('Missing MP4 video codec configuration'),
    )

    await expect(
      transcodeVideoActivity({
        assetKey: 'files/corrupt.mp4',
        filePath: '/tmp/corrupt.mp4',
        videoSpec: { resolution: '720p', width: 1280, height: 720, codec: 'h264' },
        duration: 10,
        originalFps: 30,
      }),
    ).rejects.toMatchObject({
      nonRetryable: true,
      message: expect.stringContaining('Missing MP4 video codec configuration'),
    })
    expect(transcodeService.transcodeVideo).not.toHaveBeenCalled()
    expect(s3Service.putObject).not.toHaveBeenCalled()
  })

  it('wraps inspectMp4Proxy codec configuration errors as non-retryable ApplicationFailure', async () => {
    vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
    vi.mocked(transcodeService.inspectMp4Proxy).mockRejectedValueOnce(
      new Error('Missing MP4 video codec configuration'),
    )

    await expect(
      transcodeVideoActivity({
        assetKey: 'files/bad.mp4',
        filePath: '/tmp/bad.mp4',
        videoSpec: { resolution: '720p', width: 1280, height: 720, codec: 'h264' },
        duration: 10,
        originalFps: 30,
      }),
    ).rejects.toMatchObject({
      nonRetryable: true,
      message: expect.stringContaining('Missing MP4 video codec configuration'),
    })
  })

  it('encodes a separate copy when the reuse probe cannot read the original', async () => {
    vi.mocked(s3Service.headObject).mockRejectedValueOnce(new Error('Not found'))
    vi.mocked(fs.statSync).mockReturnValue({ size: 123_456 } as fs.Stats)
    const result = await transcodeVideoActivity({
      assetKey: 'files/source.mp4',
      filePath: '/tmp/missing-reuse-probe/source.mp4',
      videoSpec: { resolution: '1080p', width: 1920, height: 1080, codec: 'h264' },
      reuseOriginalVideo: true,
      duration: 10,
      originalFps: 30,
    })
    expect(transcodeService.transcodeVideo).toHaveBeenCalledOnce()
    expect(result.key).toBe('files/source-1080p.mp4')
    expect(s3Service.putObject).toHaveBeenCalledWith(
      expect.any(String),
      result.key,
      expect.anything(),
      123_456,
      'video/mp4',
    )
  })

  it('inspects freshly encoded H.264 proxies and saves size and color tags while skipping 180p preview inspection', async () => {
    vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
    vi.mocked(fs.statSync).mockReturnValue({ size: 123_456 } as fs.Stats)
    vi.mocked(transcodeService.inspectMp4Proxy).mockClear()
    vi.mocked(transcodeService.inspectMp4Proxy).mockResolvedValueOnce({
      width: 1920,
      height: 1080,
      codecString: 'avc1.640028',
      bitrate: 5_100_000,
      bitDepth: 8,
      pixelFormat: 'yuv420p',
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      colorSpace: 'bt709',
      colorRange: 'tv',
    })

    const fullProxy = await transcodeVideoActivity({
      assetKey: 'files/clip.mp4',
      filePath: '/tmp/clip.mp4',
      videoSpec: { resolution: '1080p', width: 1920, height: 1080, codec: 'h264' },
      duration: 10,
      originalFps: 30,
    })

    expect(transcodeService.inspectMp4Proxy).toHaveBeenCalledTimes(1)
    expect(fullProxy).toMatchObject({
      key: 'files/clip-1080p.mp4',
      size: 123_456,
      codecString: 'avc1.640028',
      bitrate: 5_100_000,
      bitDepth: 8,
      pixelFormat: 'yuv420p',
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      colorSpace: 'bt709',
      colorRange: 'tv',
    })

    vi.mocked(transcodeService.inspectMp4Proxy).mockClear()
    const previewProxy = await transcodeVideoActivity({
      assetKey: 'files/clip.mp4',
      filePath: '/tmp/clip.mp4',
      videoSpec: { resolution: '180p', width: 320, height: 180, codec: 'h264' },
      duration: 10,
      originalFps: 30,
    })

    expect(transcodeService.inspectMp4Proxy).not.toHaveBeenCalled()
    expect(previewProxy.size).toBe(123_456)
  })

  it('transcodeHlsActivity sums uploaded rendition file sizes and persists inspected color metadata', async () => {
    const playlist =
      '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:5.000000,\nsegment_000.m4s\n#EXT-X-ENDLIST\n'
    const fileSizes: Record<string, number> = {
      'index.m3u8': 120,
      'init.mp4': 800,
      'segment_000.m4s': 500_000,
    }
    vi.mocked(fs.readFileSync).mockImplementation(((p: fs.PathOrFileDescriptor) => {
      if (String(p).endsWith('index.m3u8')) return playlist
      return Buffer.from('fake data')
    }) as typeof fs.readFileSync)
    vi.spyOn(fs, 'readdirSync').mockReturnValueOnce(Object.keys(fileSizes) as never)
    vi.mocked(fs.statSync).mockImplementation(((p: fs.PathLike) => {
      const name = String(p).split('/').pop() ?? ''
      return { size: fileSizes[name] ?? 9 } as fs.Stats
    }) as typeof fs.statSync)
    vi.mocked(transcodeService.inspectMp4Proxy).mockResolvedValueOnce({
      width: 1280,
      height: 720,
      codecString: 'hvc1.2.4.L93.B0',
      bitDepth: 10,
      pixelFormat: 'yuv420p10le',
      colorPrimaries: 'bt2020',
      colorTransfer: 'smpte2084',
      colorSpace: 'bt2020nc',
      colorRange: 'tv',
    })

    const hls = await transcodeHlsActivity({
      taskId: 'task-hls-1',
      assetKey: 'files/hdr.mov',
      filePath: '/tmp/hdr.mov',
      ladders: ['720p'],
      originalWidth: 1920,
      originalHeight: 1080,
      duration: 5,
      originalFps: 30,
      sourceIsHdr: true,
      codec: 'hevc',
      videoRange: 'pq',
    })

    expect(hls.codec).toBe('hevc')
    expect(hls.resolutions).toHaveLength(1)
    expect(hls.resolutions[0]).toMatchObject({
      resolution: '720p',
      width: 1280,
      height: 720,
      codec: 'hevc',
      codecString: 'hvc1.2.4.L93.B0',
      bitDepth: 10,
      pixelFormat: 'yuv420p10le',
      bitrate: 800_000,
      peakBitrate: 800_000,
      size: 500_920,
      hdr: true,
      videoRange: 'pq',
      colorPrimaries: 'bt2020',
      colorTransfer: 'smpte2084',
      colorSpace: 'bt2020nc',
      colorRange: 'tv',
    })

    vi.mocked(fs.readFileSync).mockReturnValue(Buffer.from('fake data') as never)
    vi.mocked(fs.statSync).mockReturnValue({ size: 9 } as fs.Stats)
  })

  it('should call transcodeService.transcodeVideo', async () => {
    vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))

    await transcodeVideoActivity({
      assetKey: 'v.mp4',
      filePath: '/tmp/v.mp4',
      videoSpec: { resolution: '720p', width: 1280, height: 720 },
      duration: 10,
      originalFps: 30,
      hardwareAcceleration: 'auto',
      profile: { quality: 'high' },
      sourceVideoBitrate: 600_000,
      threads: 8,
    })

    expect(transcodeService.transcodeVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        inputFile: '/tmp/v.mp4',
        hardwareAcceleration: 'auto',
        profile: { quality: 'high' },
        sourceVideoBitrate: 600_000,
        threads: 8,
      }),
    )
  })

  it('transcodeVideoActivity forwards streamIndex and audioStreamIndex to transcodeService', async () => {
    vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))

    await transcodeVideoActivity({
      assetKey: 'v.mp4',
      filePath: '/tmp/v.mp4',
      videoSpec: { resolution: '720p', width: 1280, height: 720 },
      duration: 10,
      originalFps: 30,
      streamIndex: 2,
      audioStreamIndex: 1,
    })

    expect(transcodeService.transcodeVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        inputFile: '/tmp/v.mp4',
        streamIndex: 2,
        audioStreamIndex: 1,
      }),
    )
  })

  it('transcodeVideoActivity appends -hdr.mp4 suffix and forwards HDR metadata', async () => {
    vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))

    const result = await transcodeVideoActivity({
      assetKey: 'files/asset-1/video.mp4',
      filePath: '/tmp/video.mp4',
      videoSpec: { resolution: '1080p', width: 1920, height: 1080, hdr: true },
      duration: 10,
      originalFps: 30,
      sourceIsHdr: true,
      sourceHdrType: 'pq',
      sourceColorTransfer: 'smpte2084',
      sourceColorPrimaries: 'bt2020',
      sourceColorSpace: 'bt2020nc',
    })

    expect(result.key).toBe('files/asset-1/video-1080p-hdr.mp4')
    expect(result.hdr).toBe(true)
    expect(transcodeService.transcodeVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        inputFile: '/tmp/video.mp4',
        hdr: true,
        sourceIsHdr: true,
        sourceHdrType: 'pq',
        sourceColorTransfer: 'smpte2084',
        sourceColorPrimaries: 'bt2020',
        sourceColorSpace: 'bt2020nc',
      }),
    )
  })

  it('should call transcodeService.takeScreenshots', async () => {
    vi.mocked(transcodeService.takeScreenshots).mockResolvedValue([
      { key: 'screenshots/shot1.webp', timestamp: 1.0 },
    ])

    const result = await takeScreenshotsActivity({
      assetKey: 'v.mp4',
      assetId: 'asset-1',
      start: 0,
      end: 10,
      count: 1,
      commentTimestamp: 1.0,
      annotations: [],
    })

    expect(transcodeService.takeScreenshots).toHaveBeenCalledWith({
      assetKey: 'v.mp4',
      assetId: 'asset-1',
      start: 0,
      end: 10,
      count: 1,
      commentTimestamp: 1.0,
      annotations: [],
    })
    expect(result).toEqual([{ key: 'screenshots/shot1.webp', timestamp: 1.0 }])
  })

  it('should call transcodeService.overlayAnnotations', async () => {
    vi.mocked(transcodeService.overlayAnnotations).mockResolvedValue('annotations/ann.webp')

    const result = await overlayAnnotationsActivity({
      assetKey: 'i.png',
      assetId: 'asset-2',
      annotations: [],
    })

    expect(transcodeService.overlayAnnotations).toHaveBeenCalledWith({
      assetKey: 'i.png',
      assetId: 'asset-2',
      annotations: [],
    })
    expect(result).toBe('annotations/ann.webp')
  })

  it('should call transcodeService.renderPdfPages', async () => {
    vi.mocked(transcodeService.renderPdfPages).mockResolvedValue([
      { key: 'pdf_pages/doc-page-1.webp', page: 1 },
    ])

    const result = await renderPdfPagesActivity({
      assetKey: 'doc.pdf',
      assetId: 'asset-pdf',
      start: 1,
      end: 1,
      commentTimestamp: 1,
      annotations: [],
    })

    expect(transcodeService.renderPdfPages).toHaveBeenCalledWith({
      assetKey: 'doc.pdf',
      assetId: 'asset-pdf',
      start: 1,
      end: 1,
      commentTimestamp: 1,
      annotations: [],
    })
    expect(result).toEqual([{ key: 'pdf_pages/doc-page-1.webp', page: 1 }])
  })

  describe('Non-retryable Error Handling', () => {
    it('should throw non-retryable ApplicationFailure when downloadMediaToTmpActivity fails with ENOENT or AWS SDK NoSuchKey', async () => {
      vi.mocked(s3Service.downloadToFile).mockRejectedValue({
        name: 'NoSuchKey',
        message: 'The specified key does not exist.',
      })

      await expect(downloadMediaToTmpActivity({ assetKey: 'missing.mp4' })).rejects.toMatchObject({
        message: expect.stringMatching(/Failed to download media to tmp/),
        nonRetryable: true,
      })
    })

    it('should throw non-retryable ApplicationFailure when ensureLocalMediaFile fails with ENOENT or AWS SDK NoSuchKey', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false)
      vi.mocked(s3Service.downloadToFile).mockRejectedValue({
        name: 'NoSuchKey',
        message: 'The specified key does not exist.',
      })

      const targetPath = `/tmp/test-recovery-${Date.now()}.mp4`
      await expect(ensureLocalMediaFile('missing.mp4', targetPath)).rejects.toMatchObject({
        message: expect.stringMatching(/Failed to download media to local file/),
        nonRetryable: true,
      })
    })

    it('should recover missing local file from S3 via ensureLocalMediaFile', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false)
      vi.mocked(s3Service.downloadToFile).mockResolvedValue()
      const targetPath = `/tmp/test-recovery-${Date.now()}.mp4`

      const result = await ensureLocalMediaFile('asset.mp4', targetPath)
      expect(result).toBe(targetPath)
      expect(s3Service.downloadToFile).toHaveBeenCalledWith(
        expect.any(String),
        'asset.mp4',
        targetPath,
      )
    })

    it('should throw non-retryable ApplicationFailure when getMediaInfoActivity fails with ENOENT', async () => {
      const asset = await prisma.asset.create({
        data: { name: 'missing.mp4', type: 'file', status: 'uploaded' },
      })
      vi.mocked(transcodeService.getVideoInfo).mockRejectedValue({
        code: 'ENOENT',
        message: 'ENOENT: no such file or directory',
      })

      await expect(
        getMediaInfoActivity({
          assetId: asset.id,
          filePath: '/tmp/missing.mp4',
          mediaType: 'video/mp4',
        }),
      ).rejects.toThrowError(/Failed to get media info/)
    })

    it('should throw non-retryable ApplicationFailure when transcodeVideoActivity fails with ffmpeg error', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      vi.mocked(transcodeService.transcodeVideo).mockRejectedValue(new Error('FFmpeg failed'))

      await expect(
        transcodeVideoActivity({
          assetKey: 'v.mp4',
          filePath: '/tmp/v.mp4',
          videoSpec: { resolution: '720p', width: 1280, height: 720 },
          duration: 10,
          originalFps: 30,
        }),
      ).rejects.toThrowError(/Video transcoding failed/)
    })

    it('should throw non-retryable ApplicationFailure when transcodeVideoActivity is cancelled', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      const abortError = new Error('The operation was aborted')
      abortError.name = 'AbortError'
      vi.mocked(transcodeService.transcodeVideo).mockRejectedValue(abortError)

      const promise = transcodeVideoActivity({
        assetKey: 'v.mp4',
        filePath: '/tmp/v.mp4',
        videoSpec: { resolution: '720p', width: 1280, height: 720 },
        duration: 10,
        originalFps: 30,
      })

      await expect(promise).rejects.toThrowError(/Video transcoding cancelled/)
      await expect(promise).rejects.toMatchObject({
        nonRetryable: true,
      })
    })

    it('should throw non-retryable ApplicationFailure when transcodeImageActivity fails with sharp error', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      vi.mocked(transcodeService.transcodeImage).mockRejectedValue(new Error('sharp failed'))

      await expect(
        transcodeImageActivity({
          assetKey: 'i.png',
          filePath: '/tmp/i.png',
          imageSpec: { width: 800, height: 600, quality: 90, format: 'webp' },
        }),
      ).rejects.toThrowError(/Image transcoding failed/)
    })

    it('should throw non-retryable ApplicationFailure when transcodeImageActivity fails with ImageMagick error', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      vi.mocked(transcodeService.transcodeImage).mockRejectedValue(
        new Error('imagemagick convert failed'),
      )

      await expect(
        transcodeImageActivity({
          assetKey: 'i.psd',
          filePath: '/tmp/i.psd',
          imageSpec: { width: 800, height: 600, quality: 90, format: 'webp' },
        }),
      ).rejects.toThrowError(/Image transcoding failed/)
    })

    it('should throw non-retryable ApplicationFailure when transcodeImageActivity fails with dcraw error', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      vi.mocked(transcodeService.transcodeImage).mockRejectedValue(
        new Error('dcraw_emu failed to decode RAW file'),
      )

      await expect(
        transcodeImageActivity({
          assetKey: 'photo.cr2',
          filePath: '/tmp/photo.cr2',
          imageSpec: { width: 800, height: 600, quality: 90, format: 'webp' },
        }),
      ).rejects.toMatchObject({
        message: expect.stringContaining('Image transcoding failed'),
        nonRetryable: true,
      })
    })

    it('should throw non-retryable ApplicationFailure when generateSpriteActivity fails with error', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      vi.mocked(transcodeService.generateSprite).mockRejectedValue(new Error('FFmpeg failed'))

      await expect(
        generateSpriteActivity({
          assetKey: 'v.mp4',
          filePath: '/tmp/v.mp4',
          mediaInfo: mediaFixture({ duration: 10 }),
          spriteSpec: { key: 'sprite.webp', frames: 100, tileX: 10, tileY: 10 },
          posterSpec: { key: 'poster.webp' },
        }),
      ).rejects.toThrowError(/Sprite\/Poster generation failed/)
    })

    it('generateSpriteActivity forwards HDR options to transcodeService.generateSprite', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      vi.mocked(transcodeService.generateSprite).mockImplementation(
        async (_in, spriteOut, posterOut) => {
          fs.writeFileSync(spriteOut, Buffer.from('fake-sprite'))
          fs.writeFileSync(posterOut, Buffer.from('fake-poster'))
        },
      )

      await generateSpriteActivity({
        assetKey: 'files/asset-1/video.mp4',
        filePath: '/tmp/video.mp4',
        mediaInfo: mediaFixture({
          duration: 10,
          metadata: {
            isHdr: true,
            hdrType: 'pq',
            colorTransfer: 'smpte2084',
          },
        }),
        spriteSpec: { key: 'files/asset-1/sprite.webp', frames: 100, tileX: 10, tileY: 10 },
        posterSpec: { key: 'files/asset-1/poster.webp' },
      })

      expect(transcodeService.generateSprite).toHaveBeenCalledWith(
        '/tmp/video.mp4',
        expect.any(String),
        expect.any(String),
        10,
        undefined,
        {
          isHdr: true,
          hdrType: 'pq',
          colorTransfer: 'smpte2084',
        },
        undefined,
      )
    })

    it('generateSpriteActivity forwards videoStreamIndex to transcodeService.generateSprite', async () => {
      vi.mocked(transcodeService.generateSprite).mockImplementation(
        async (_in, spriteOut, posterOut) => {
          const fs = await import('fs')
          fs.writeFileSync(spriteOut, 'fake-sprite')
          fs.writeFileSync(posterOut, 'fake-poster')
        },
      )

      await generateSpriteActivity({
        assetKey: 'files/asset-1/video.mp4',
        filePath: '/tmp/video.mp4',
        mediaInfo: mediaFixture({
          duration: 10,
          metadata: {
            videoStreamIndex: 1,
          },
        }),
        spriteSpec: { key: 'files/asset-1/sprite.webp', frames: 100, tileX: 10, tileY: 10 },
        posterSpec: { key: 'files/asset-1/poster.webp' },
      })

      expect(transcodeService.generateSprite).toHaveBeenCalledWith(
        '/tmp/video.mp4',
        expect.any(String),
        expect.any(String),
        10,
        undefined,
        {
          isHdr: undefined,
          hdrType: undefined,
          colorTransfer: undefined,
        },
        1,
      )
    })

    it('generateSpriteActivity recovers local file from inputKey when provided and missing on disk', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false)
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      vi.mocked(s3Service.downloadToFile).mockResolvedValue()
      vi.mocked(transcodeService.generateSprite).mockImplementation(
        async (_in, spriteOut, posterOut) => {
          const fs = await import('fs')
          fs.writeFileSync(spriteOut, 'fake-sprite')
          fs.writeFileSync(posterOut, 'fake-poster')
        },
      )

      const targetPath = `/tmp/test-sprite-${Date.now()}.pdf`
      await generateSpriteActivity({
        assetKey: 'files/asset-1/doc.docx',
        inputKey: 'files/asset-1/proxy.pdf',
        filePath: targetPath,
        mediaInfo: mediaFixture({
          duration: 10,
        }),
        spriteSpec: { key: 'files/asset-1/sprite.webp', frames: 100, tileX: 10, tileY: 10 },
        posterSpec: { key: 'files/asset-1/poster.webp' },
      })

      expect(s3Service.downloadToFile).toHaveBeenCalledWith(
        expect.any(String),
        'files/asset-1/proxy.pdf',
        targetPath,
      )
    })

    it('should throw non-retryable ApplicationFailure when takeScreenshotsActivity fails with error', async () => {
      vi.mocked(transcodeService.takeScreenshots).mockRejectedValue(new Error('FFmpeg failed'))

      await expect(
        takeScreenshotsActivity({
          assetKey: 'v.mp4',
          assetId: 'asset-1',
          start: 0,
          end: 10,
          count: 1,
          commentTimestamp: 1.0,
          annotations: [],
        }),
      ).rejects.toThrowError(/Screenshot extraction failed/)
    })

    it('should throw non-retryable ApplicationFailure when overlayAnnotationsActivity fails with error', async () => {
      vi.mocked(transcodeService.overlayAnnotations).mockRejectedValue(new Error('sharp failed'))

      await expect(
        overlayAnnotationsActivity({
          assetKey: 'i.png',
          assetId: 'asset-2',
          annotations: [],
        }),
      ).rejects.toThrowError(/Overlay annotations failed/)
    })
  })

  describe('Video Chunk Activities', () => {
    it('returns the embedding clip when the optional sprite upload fails', async () => {
      vi.mocked(child_process.execFile).mockImplementation(
        // The activity awaits the promisified callback overload.
        ((_file: string, _args: string[], callback: (err: null) => void) => {
          callback(null)
        }) as typeof child_process.execFile,
      )
      vi.mocked(sampleVideoChunkSprite).mockResolvedValueOnce({
        image: Buffer.from('mock sprite'),
        columns: 1,
        rows: 1,
        frameCount: 1,
      })
      vi.mocked(s3Service.putObject)
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('Sprite storage unavailable'))

      const chunk = await transcodeVideoChunkActivity({
        assetId: 'asset-abc',
        assetKey: 'files/storage-id/proxy.mp4',
        originalKey: 'files/storage-id/original.mp4',
        startTime: 0,
        endTime: 1,
      })

      expect(chunk.chunkKey).toMatch(/\.mp4$/)
      expect(chunk.sprite).toBeUndefined()
      expect(s3Service.putObject).toHaveBeenLastCalledWith(
        'shumai',
        'files/storage-id/chunk-sprites/asset-abc/video-0-1.webp',
        expect.any(Buffer),
        expect.any(Number),
        'image/webp',
      )
    })

    it('should transcode video chunk using ffmpeg and upload to S3', async () => {
      // Mock child_process.execFile to simulate ffmpeg succeeding
      mockExec(
        (
          file: string,
          args: string[],
          cb: (err: Error | null, result: { stdout: string; stderr: string }) => void,
        ) => {
          cb(null, { stdout: '', stderr: '' })
        },
      )

      const res = await transcodeVideoChunkActivity({
        assetId: 'asset-abc',
        filePath: '/tmp/full-video.mp4',
        startTime: 10,
        endTime: 25,
      })

      // Verify ffmpeg command args
      expect(child_process.execFile).toHaveBeenCalledWith(
        'ffmpeg',
        expect.arrayContaining([
          '-y',
          '-i',
          '/tmp/full-video.mp4',
          '-ss',
          '10',
          '-t',
          '15',
          '-vf',
          'fps=1',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '28',
          '-an',
        ]),
        expect.any(Function),
      )

      // Verify S3 upload
      expect(s3Service.putObject).toHaveBeenCalledWith(
        'shumai',
        expect.stringMatching(/^files\/asset-abc\/tmp-embedding-chunks\/chunk-10-25-.*\.mp4$/),
        expect.any(Buffer),
        expect.any(Number),
        'video/mp4',
      )

      expect(res.chunkKey).toMatch(/^files\/asset-abc\/tmp-embedding-chunks\/chunk-10-25-.*\.mp4$/)
    })

    it('should transcode video chunk using assetKey directly via resolveInput', async () => {
      mockExec(
        (
          file: string,
          args: string[],
          cb: (err: Error | null, result: { stdout: string; stderr: string }) => void,
        ) => {
          cb(null, { stdout: '', stderr: '' })
        },
      )
      vi.mocked(s3Service.resolveInput).mockResolvedValue('https://mock-r2.com/video.mp4')

      const res = await transcodeVideoChunkActivity({
        assetId: 'asset-abc',
        assetKey: 'video.mp4',
        startTime: 10,
        endTime: 25,
      })

      expect(s3Service.resolveInput).toHaveBeenCalledWith('shumai', 'video.mp4')
      expect(child_process.execFile).toHaveBeenCalledWith(
        'ffmpeg',
        expect.arrayContaining([
          '-ss',
          '10',
          '-i',
          'https://mock-r2.com/video.mp4',
          '-reconnect',
          '1',
        ]),
        expect.any(Function),
      )
      expect(res.chunkKey).toMatch(/^files\/asset-abc\/tmp-embedding-chunks\/chunk-10-25-.*\.mp4$/)
    })

    it('should extract frames archive when format is frames', async () => {
      mockExec(
        (
          _file: string,
          args: string[],
          cb: (err: Error | null, result: { stdout: string; stderr: string }) => void,
        ) => {
          if (_file === 'ffmpeg' && args) {
            const outPattern = args[args.length - 1]
            if (outPattern && outPattern.includes('frame_%04d.jpg')) {
              // eslint-disable-next-line @typescript-eslint/no-require-imports
              const fsActual = require('fs')
              // eslint-disable-next-line @typescript-eslint/no-require-imports
              const pathActual = require('path')
              const dir = pathActual.dirname(outPattern)
              fsActual.writeFileSync(
                pathActual.join(dir, 'frame_0001.jpg'),
                Buffer.from('mock-frame'),
              )
            }
          }
          cb(null, { stdout: '', stderr: '' })
        },
      )

      const res = await transcodeVideoChunkActivity({
        assetId: 'asset-abc',
        filePath: '/tmp/full-video.mp4',
        startTime: 10,
        endTime: 25,
        format: 'frames',
      })

      expect(child_process.execFile).toHaveBeenCalledWith(
        'ffmpeg',
        expect.arrayContaining(['-vf', 'fps=1', '-q:v', '2']),
        expect.any(Function),
      )
      expect(child_process.execFile).not.toHaveBeenCalledWith(
        'tar',
        expect.anything(),
        expect.anything(),
      )
      expect(s3Service.putObject).toHaveBeenCalledWith(
        'shumai',
        expect.stringMatching(/^files\/asset-abc\/tmp-embedding-chunks\/frames-10-25-.*\.tar$/),
        expect.any(Buffer),
        expect.any(Number),
        'application/x-tar',
      )
      expect(res.chunkKey).toMatch(/^files\/asset-abc\/tmp-embedding-chunks\/frames-10-25-.*\.tar$/)

      const putCall = vi.mocked(s3Service.putObject).mock.calls[0]
      const uploadedBuffer = putCall[2] as Buffer
      const uploadedArchive = new Bun.Archive(uploadedBuffer)
      const archiveFiles = await uploadedArchive.files()
      expect(archiveFiles.has('frame_0001.jpg')).toBe(true)
      const uploadedFile = archiveFiles.get('frame_0001.jpg')!
      expect(uploadedFile.size).toBeGreaterThan(0)
      const uploadedFileBytes = await uploadedFile.bytes()
      expect(uploadedFileBytes.byteLength).toBeGreaterThan(0)
    })

    it('should sample uniform 16 frames when chunk duration > 16s', async () => {
      mockExec(
        (
          _cmd: unknown,
          _args: unknown,
          cb: (err: null, res: { stdout: string; stderr: string }) => void,
        ) => {
          cb(null, {
            stdout: '',
            stderr: '',
          })
        },
      )

      await transcodeVideoChunkActivity({
        assetId: 'asset-abc',
        filePath: '/tmp/full-video.mp4',
        startTime: 0,
        endTime: 60,
        format: 'frames',
      })

      expect(child_process.execFile).toHaveBeenCalledWith(
        'ffmpeg',
        expect.arrayContaining(['-vf', `fps=${16 / 60}`, '-vframes', '16', '-q:v', '2']),
        expect.any(Function),
      )
    })

    it('should throw non-retryable ApplicationFailure when neither filePath nor assetKey is provided', async () => {
      expect.assertions(2)
      try {
        await transcodeVideoChunkActivity({
          assetId: 'asset-abc',
          startTime: 0,
          endTime: 10,
        })
      } catch (err: unknown) {
        expect(err).toMatchObject({ nonRetryable: true })
        expect((err as Error).message).toContain(
          'Neither filePath nor assetKey was provided for video chunk transcoding',
        )
      }
    })

    it('should throw retryable ApplicationFailure when ffmpeg fails', async () => {
      mockExec(
        (
          _file: string,
          _args: string[],
          cb: (err: Error | null, result: { stdout: string; stderr: string }) => void,
        ) => {
          cb(new Error('ffmpeg segmentation fault'), { stdout: '', stderr: '' })
        },
      )

      expect.assertions(2)
      try {
        await transcodeVideoChunkActivity({
          assetId: 'asset-abc',
          filePath: '/tmp/test.mp4',
          startTime: 0,
          endTime: 10,
        })
      } catch (err: unknown) {
        expect(err).toMatchObject({ nonRetryable: false })
        expect((err as Error).message).toContain('Failed to transcode video chunk')
      }
    })

    it('should fail fast with non-retryable error when task is already cancelled', async () => {
      const taskId = 'task-chunk-pre-aborted'
      const abortController = new AbortController()
      abortController.abort()
      registerLocalTaskAbortController(taskId, abortController)

      try {
        expect.assertions(3)
        try {
          await transcodeVideoChunkActivity({
            taskId,
            assetId: 'asset-abc',
            filePath: '/tmp/test.mp4',
            startTime: 0,
            endTime: 10,
          })
        } catch (err: unknown) {
          expect((err as { nonRetryable?: boolean }).nonRetryable).toBe(true)
          expect((err as Error).message).toContain('Video chunk transcoding cancelled')
        }
        expect(child_process.execFile).not.toHaveBeenCalled()
      } finally {
        unregisterLocalTaskAbortController(taskId)
      }
    })

    it('should pass AbortSignal to ffmpeg and throw non-retryable error on in-flight cancellation', async () => {
      const taskId = 'task-chunk-inflight-abort'
      const abortController = new AbortController()
      registerLocalTaskAbortController(taskId, abortController)

      mockExecWithOptions(
        (
          _file: string,
          _args: string[],
          options: { signal?: AbortSignal },
          cb: (err: Error | null, result: { stdout: string; stderr: string }) => void,
        ) => {
          expect(options?.signal).toBe(abortController.signal)
          abortController.abort()
          const abortErr = new Error('The operation was aborted') as Error & { code?: string }
          abortErr.code = 'ABORT_ERR'
          cb(abortErr, { stdout: '', stderr: '' })
        },
      )

      try {
        expect.assertions(4)
        try {
          await transcodeVideoChunkActivity({
            taskId,
            assetId: 'asset-abc',
            filePath: '/tmp/test.mp4',
            startTime: 0,
            endTime: 10,
          })
        } catch (err: unknown) {
          expect((err as { nonRetryable?: boolean }).nonRetryable).toBe(true)
          expect((err as Error).message).toContain('Video chunk transcoding cancelled')
        }
        expect(s3Service.putObject).not.toHaveBeenCalled()
      } finally {
        unregisterLocalTaskAbortController(taskId)
      }
    })

    it('should fail with non-retryable error before S3 upload if asset is pending_purge', async () => {
      const purgingAsset = await prisma.asset.create({
        data: {
          name: 'purging-video.mp4',
          type: AssetType.file,
          status: AssetStatus.pending_purge,
          mediaType: 'video/mp4',
        },
      })

      mockExec(
        (
          _file: string,
          _args: string[],
          cb: (err: Error | null, result: { stdout: string; stderr: string }) => void,
        ) => {
          cb(null, { stdout: '', stderr: '' })
        },
      )

      expect.assertions(3)
      try {
        await transcodeVideoChunkActivity({
          assetId: purgingAsset.id,
          assetKey: 'files/proxy-720p.mp4',
          startTime: 0,
          endTime: 10,
        })
      } catch (err: unknown) {
        expect((err as { nonRetryable?: boolean }).nonRetryable).toBe(true)
        expect((err as Error).message).toContain('pending purge')
      }
      expect(s3Service.putObject).not.toHaveBeenCalled()
    })

    it('should return existing poster if already present in S3', async () => {
      vi.mocked(s3Service.headObject, { partial: true }).mockResolvedValue({})

      const res = await extractPosterActivity({
        assetKey: 'video.mp4',
        posterSpec: { key: 'poster.webp' },
      })

      expect(res.poster.key).toBe('poster.webp')
      expect(child_process.execFile).not.toHaveBeenCalled()
    })

    it('should extract poster upfront and upload to S3', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      vi.mocked(s3Service.resolveInput).mockResolvedValue('https://mock-r2.com/video.mp4')
      vi.mocked(transcodeService.generatePoster).mockImplementation(async (_in, posterOut) => {
        fs.writeFileSync(posterOut, Buffer.from('fake-poster-bytes'))
      })

      const res = await extractPosterActivity({
        assetKey: 'video.mp4',
        posterSpec: { key: 'files/asset-1/poster.webp' },
      })

      expect(res.poster.key).toBe('files/asset-1/poster.webp')
      expect(s3Service.resolveInput).toHaveBeenCalledWith('shumai', 'video.mp4')
      expect(transcodeService.generatePoster).toHaveBeenCalledWith(
        'https://mock-r2.com/video.mp4',
        expect.stringContaining('poster.webp'),
        {
          isHdr: undefined,
          hdrType: undefined,
          colorTransfer: undefined,
          signal: undefined,
        },
      )
      expect(s3Service.putObject).toHaveBeenCalledWith(
        'shumai',
        'files/asset-1/poster.webp',
        expect.any(Buffer),
        expect.any(Number),
        'image/webp',
      )
    })

    it('extractPosterActivity applies tone mapping filter when isHdr is true', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      vi.mocked(s3Service.resolveInput).mockResolvedValue('https://mock-r2.com/video.mp4')
      vi.mocked(transcodeService.generatePoster).mockImplementation(async (_in, posterOut) => {
        fs.writeFileSync(posterOut, Buffer.from('fake-poster-bytes'))
      })

      await extractPosterActivity({
        assetKey: 'video.mp4',
        posterSpec: { key: 'files/asset-1/poster.webp' },
        isHdr: true,
        hdrType: 'pq',
        colorTransfer: 'smpte2084',
      })

      expect(transcodeService.generatePoster).toHaveBeenCalledWith(
        'https://mock-r2.com/video.mp4',
        expect.stringContaining('poster.webp'),
        {
          isHdr: true,
          hdrType: 'pq',
          colorTransfer: 'smpte2084',
          signal: undefined,
        },
      )
    })

    it('should throw non-retryable ApplicationFailure when poster extraction is cancelled with aborted signal', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      const controller = new AbortController()
      controller.abort()

      await expect(
        extractPosterActivity({
          assetKey: 'video.mp4',
          posterSpec: { key: 'files/asset-1/poster.webp' },
          signal: controller.signal,
        }),
      ).rejects.toMatchObject({
        message: 'Poster extraction cancelled',
        nonRetryable: true,
      })
    })

    it('should throw non-retryable ApplicationFailure when poster extraction ffmpeg execution is aborted', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      vi.mocked(s3Service.resolveInput).mockResolvedValue('https://mock-r2.com/video.mp4')
      const controller = new AbortController()

      const abortErr = new Error('The operation was aborted')
      Object.assign(abortErr, { code: 'ABORT_ERR' })
      vi.mocked(transcodeService.generatePoster).mockRejectedValue(abortErr)

      await expect(
        extractPosterActivity({
          assetKey: 'video.mp4',
          posterSpec: { key: 'files/asset-1/poster.webp' },
          signal: controller.signal,
        }),
      ).rejects.toMatchObject({
        message: 'Poster extraction cancelled',
        nonRetryable: true,
      })
    })

    it('should throw non-retryable ApplicationFailure and not upload when asset is pending_purge before poster upload', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      vi.mocked(s3Service.resolveInput).mockResolvedValue('https://mock-r2.com/video.mp4')
      const putObjectSpy = vi.mocked(s3Service.putObject)
      putObjectSpy.mockClear()

      await prisma.asset.create({
        data: {
          name: 'purging-poster.mp4',
          storageKey: { create: { key: 'purging-poster.mp4' } },
          status: 'pending_purge',
          type: 'file',
        },
      })

      vi.mocked(transcodeService.generatePoster).mockImplementation(async (_in, posterOut) => {
        fs.writeFileSync(posterOut, Buffer.from('fake-poster-bytes'))
      })

      await expect(
        extractPosterActivity({
          assetKey: 'purging-poster.mp4',
          posterSpec: { key: 'files/asset-1/poster.webp' },
        }),
      ).rejects.toMatchObject({
        message: 'Asset or storage key has been purged or is pending purge',
        nonRetryable: true,
      })

      expect(putObjectSpy).not.toHaveBeenCalled()
    })

    it('should delete S3 object successfully', async () => {
      await deleteS3ObjectActivity({ key: 'files/test-key.mp4' })
      expect(s3Service.deleteObject).toHaveBeenCalledWith('shumai', 'files/test-key.mp4')
    })

    it('should transcode audio file and upload proxy to S3', async () => {
      vi.mocked(s3Service.headObject).mockRejectedValue(new Error('Not found'))
      vi.mocked(transcodeService.transcodeAudio).mockResolvedValue()

      const res = await transcodeAudioActivity({
        assetKey: 'files/proj-123/a.wav',
        filePath: '/tmp/a.wav',
        threads: 4,
      })

      expect(transcodeService.transcodeAudio).toHaveBeenCalledWith({
        inputFile: '/tmp/a.wav',
        outputFile: expect.stringContaining('a-audio-proxy.mp4'),
        bitrate: '128k',
        threads: 4,
      })

      expect(s3Service.putObject).toHaveBeenCalledWith(
        'shumai',
        'files/proj-123/a-audio-proxy.mp4',
        expect.any(ReadableStream),
        expect.any(Number),
        'video/mp4',
      )

      expect(res).toEqual({
        width: 0,
        height: 0,
        key: 'files/proj-123/a-audio-proxy.mp4',
      })
    })

    it('should return existing audio transcode if already exists in S3', async () => {
      vi.mocked(s3Service.headObject).mockResolvedValue(
        {} as Awaited<ReturnType<typeof s3Service.headObject>>,
      )

      const res = await transcodeAudioActivity({
        assetKey: 'files/proj-123/a.wav',
        filePath: '/tmp/a.wav',
      })

      expect(transcodeService.transcodeAudio).not.toHaveBeenCalled()
      expect(res).toEqual({
        width: 0,
        height: 0,
        key: 'files/proj-123/a-audio-proxy.mp4',
      })
    })

    it('should create ai_metadata_autofill task when autofill agent exists and asset is image', async () => {
      const user = await prisma.user.create({
        data: { name: 'Test User Autofill', email: 'test-autofill-agent@test.com' },
      })
      const team = await prisma.team.create({
        data: { name: 'Test Team Autofill' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: user.id, role: 'owner' },
      })
      const project = await prisma.project.create({
        data: { name: 'Test Project Autofill', teamId: team.id },
      })
      const autofillAgent = await prisma.agent.create({
        data: {
          id: user.id,
          type: 'autofill',
          enabled: true,
          teamId: team.id,
          config: { provider: 'test', model: 'test' },
        },
      })
      const asset = await prisma.asset.create({
        data: {
          name: 'photo.png',
          mediaType: 'image/png',
          type: 'file',
          status: 'processed',
          projectId: project.id,
          media: mediaFixture({ proxyType: 'image' }),
        },
      })

      await createAutofillTaskIfEnabledActivity({
        assetId: asset.id,
        teamId: team.id,
        projectId: project.id,
      })

      const task = await prisma.workflowTask.findFirst({
        where: { assetId: asset.id, type: 'ai_metadata_autofill' },
      })
      expect(task).toBeDefined()
      expect(task?.status).toBe('pending')
      expect(task?.payload?.agent?.agentId).toBe(autofillAgent.id)
    })

    it('should create ai_metadata_autofill task when autofill agent exists and asset is pdf', async () => {
      const user = await prisma.user.create({
        data: { name: 'Test User Autofill PDF', email: 'test-autofill-agent-pdf@test.com' },
      })
      const team = await prisma.team.create({
        data: { name: 'Test Team Autofill PDF' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: user.id, role: 'owner' },
      })
      const project = await prisma.project.create({
        data: { name: 'Test Project Autofill PDF', teamId: team.id },
      })
      const autofillAgent = await prisma.agent.create({
        data: {
          id: user.id,
          type: 'autofill',
          enabled: true,
          teamId: team.id,
          config: { provider: 'test', model: 'test' },
        },
      })
      const asset = await prisma.asset.create({
        data: {
          name: 'document.pdf',
          mediaType: 'application/pdf',
          type: 'file',
          status: 'processed',
          projectId: project.id,
          media: mediaFixture({ proxyType: 'pdf' }),
        },
      })

      await createAutofillTaskIfEnabledActivity({
        assetId: asset.id,
        teamId: team.id,
        projectId: project.id,
      })

      const task = await prisma.workflowTask.findFirst({
        where: { assetId: asset.id, type: 'ai_metadata_autofill' },
      })
      expect(task).toBeDefined()
      expect(task?.status).toBe('pending')
      expect(task?.payload?.agent?.agentId).toBe(autofillAgent.id)
    })

    it('should create ai_metadata_autofill task when autofill agent exists and asset is audio', async () => {
      const user = await prisma.user.create({
        data: { name: 'Test User Autofill Audio', email: 'test-autofill-agent-audio@test.com' },
      })
      const team = await prisma.team.create({
        data: { name: 'Test Team Autofill Audio' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: user.id, role: 'owner' },
      })
      const project = await prisma.project.create({
        data: { name: 'Test Project Autofill Audio', teamId: team.id },
      })
      const autofillAgent = await prisma.agent.create({
        data: {
          id: user.id,
          type: 'autofill',
          enabled: true,
          teamId: team.id,
          config: { provider: 'test', model: 'test' },
        },
      })
      const asset = await prisma.asset.create({
        data: {
          name: 'audio.mp3',
          mediaType: 'audio/mpeg',
          type: 'file',
          status: 'processed',
          projectId: project.id,
          media: mediaFixture({ proxyType: 'audio' }),
        },
      })

      await createAutofillTaskIfEnabledActivity({
        assetId: asset.id,
        teamId: team.id,
        projectId: project.id,
      })

      const task = await prisma.workflowTask.findFirst({
        where: { assetId: asset.id, type: 'ai_metadata_autofill' },
      })
      expect(task).toBeDefined()
      expect(task?.status).toBe('pending')
      expect(task?.payload?.agent?.agentId).toBe(autofillAgent.id)
    })

    it('should not create ai_metadata_autofill task if asset is a folder', async () => {
      const user = await prisma.user.create({
        data: { name: 'Test User Autofill Folder', email: 'test-autofill-agent-folder@test.com' },
      })
      const team = await prisma.team.create({
        data: { name: 'Test Team Autofill Folder' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: user.id, role: 'owner' },
      })
      const project = await prisma.project.create({
        data: { name: 'Test Project Autofill Folder', teamId: team.id },
      })
      await prisma.agent.create({
        data: {
          id: user.id,
          type: 'autofill',
          enabled: true,
          teamId: team.id,
          config: { provider: 'test', model: 'test' },
        },
      })
      const folderAsset = await prisma.asset.create({
        data: {
          name: 'Folder',
          type: 'folder',
          status: 'processed',
          projectId: project.id,
        },
      })

      await createAutofillTaskIfEnabledActivity({
        assetId: folderAsset.id,
        teamId: team.id,
        projectId: project.id,
      })

      const task = await prisma.workflowTask.findFirst({
        where: { assetId: folderAsset.id, type: 'ai_metadata_autofill' },
      })
      expect(task).toBeNull()
    })

    it('should create ai_metadata_autofill task when asset is in trash (isDeleted: true)', async () => {
      const user = await prisma.user.create({
        data: { name: 'Test User Trashed Autofill', email: 'test-trashed-autofill@test.com' },
      })
      const team = await prisma.team.create({
        data: { name: 'Test Team Trashed Autofill' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: user.id, role: 'owner' },
      })
      const project = await prisma.project.create({
        data: { name: 'Test Project Trashed Autofill', teamId: team.id },
      })
      const autofillAgent = await prisma.agent.create({
        data: {
          id: user.id,
          type: 'autofill',
          enabled: true,
          teamId: team.id,
          config: { provider: 'test', model: 'test' },
        },
      })
      const asset = await prisma.asset.create({
        data: {
          name: 'trashed-video.mp4',
          mediaType: 'video/mp4',
          type: 'file',
          status: 'trashed',
          isDeleted: true,
          projectId: project.id,
          media: mediaFixture({ proxyType: 'video' }),
        },
      })

      await createAutofillTaskIfEnabledActivity({
        assetId: asset.id,
        teamId: team.id,
        projectId: project.id,
      })

      const task = await prisma.workflowTask.findFirst({
        where: { assetId: asset.id, type: 'ai_metadata_autofill' },
      })
      expect(task).toBeDefined()
      expect(task?.status).toBe('pending')
      expect(task?.payload?.agent?.agentId).toBe(autofillAgent.id)
    })
  })

  describe('createEmbeddingTaskIfEnabledActivity', () => {
    it('should create ai_embedding task for 3D asset with imageTranscodes', async () => {
      const user = await prisma.user.create({
        data: { name: 'Test User Embedding', email: 'test-embedding-agent@test.com' },
      })
      const team = await prisma.team.create({
        data: { name: 'Test Team Embedding' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: user.id, role: 'owner' },
      })
      const project = await prisma.project.create({
        data: { name: 'Test Project Embedding', teamId: team.id },
      })
      const embeddingAgent = await prisma.agent.create({
        data: {
          id: user.id,
          type: 'embedding',
          enabled: true,
          teamId: team.id,
          config: { provider: 'test', model: 'test' },
        },
      })
      const asset = await prisma.asset.create({
        data: {
          name: 'robot.glb',
          mediaType: 'model/gltf-binary',
          type: 'file',
          status: 'processed',
          projectId: project.id,
          media: mediaFixture({
            proxyType: '3d',
            imageTranscodes: [
              {
                key: 'files/asset-1/views.webp',
                width: 2880,
                height: 2880,
                quality: 85,
                format: 'webp',
              },
            ],
          }),
        },
      })

      await createEmbeddingTaskIfEnabledActivity({
        assetId: asset.id,
        teamId: team.id,
        projectId: project.id,
      })

      const task = await prisma.workflowTask.findFirst({
        where: { assetId: asset.id, type: 'ai_embedding' },
      })
      expect(task).toBeDefined()
      expect(task?.status).toBe('pending')
      expect(task?.payload?.agent?.agentId).toBe(embeddingAgent.id)
    })

    it('should NOT create ai_embedding task for 3D asset without imageTranscodes', async () => {
      const user = await prisma.user.create({
        data: { name: 'Test User Embedding 2', email: 'test-embedding-agent-2@test.com' },
      })
      const team = await prisma.team.create({
        data: { name: 'Test Team Embedding 2' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: user.id, role: 'owner' },
      })
      const project = await prisma.project.create({
        data: { name: 'Test Project Embedding 2', teamId: team.id },
      })
      await prisma.agent.create({
        data: {
          id: user.id,
          type: 'embedding',
          enabled: true,
          teamId: team.id,
          config: { provider: 'test', model: 'test' },
        },
      })
      const asset = await prisma.asset.create({
        data: {
          name: 'robot.glb',
          mediaType: 'model/gltf-binary',
          type: 'file',
          status: 'processed',
          projectId: project.id,
          media: mediaFixture({
            proxyType: '3d',
            imageTranscodes: [],
          }),
        },
      })

      await createEmbeddingTaskIfEnabledActivity({
        assetId: asset.id,
        teamId: team.id,
        projectId: project.id,
      })

      const task = await prisma.workflowTask.findFirst({
        where: { assetId: asset.id, type: 'ai_embedding' },
      })
      expect(task).toBeNull()
    })

    it('should NOT create ai_embedding task when ENABLE_EMBEDDING_AGENT is false', async () => {
      const user = await prisma.user.create({
        data: { name: 'Test User Embedding 3', email: 'test-embedding-agent-3@test.com' },
      })
      const team = await prisma.team.create({
        data: { name: 'Test Team Embedding 3' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: user.id, role: 'owner' },
      })
      const project = await prisma.project.create({
        data: { name: 'Test Project Embedding 3', teamId: team.id },
      })
      await prisma.agent.create({
        data: {
          id: user.id,
          type: 'embedding',
          enabled: true,
          teamId: team.id,
          config: { provider: 'test', model: 'test' },
        },
      })
      const asset = await prisma.asset.create({
        data: {
          name: 'robot.glb',
          mediaType: 'model/gltf-binary',
          type: 'file',
          status: 'processed',
          projectId: project.id,
          media: mediaFixture({
            proxyType: '3d',
            imageTranscodes: [
              {
                key: 'files/asset-1/views.webp',
                width: 2880,
                height: 2880,
                quality: 85,
                format: 'webp',
              },
            ],
          }),
        },
      })

      process.env.ENABLE_EMBEDDING_AGENT = 'false'
      try {
        await createEmbeddingTaskIfEnabledActivity({
          assetId: asset.id,
          teamId: team.id,
          projectId: project.id,
        })

        const task = await prisma.workflowTask.findFirst({
          where: { assetId: asset.id, type: 'ai_embedding' },
        })
        expect(task).toBeNull()
      } finally {
        delete process.env.ENABLE_EMBEDDING_AGENT
      }
    })
  })
})

describe('original reuse bitrate', () => {
  it.each(['', '0', '-10', 'NaN', 'Infinity', '40'])(
    'applies the 40 Mbps boundary for "%s"',
    (value) => {
      expect(withinReuseBitrate(10_000_000, 2, value)).toBe(true)
      expect(withinReuseBitrate(10_000_001, 2, value)).toBe(false)
    },
  )

  it('uses the worker limit for the entire file and rejects invalid durations', () => {
    vi.stubEnv('TRANSCODE_REUSE_MAX_BITRATE_MBPS', '8.5')
    try {
      expect(withinReuseBitrate(1_062_500, 1)).toBe(true)
      expect(withinReuseBitrate(1_062_501, 1)).toBe(false)
      expect(withinReuseBitrate(1, 0)).toBe(false)
      expect(withinReuseBitrate(1, Infinity)).toBe(false)
      expect(withinReuseBitrate(0, 1)).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
