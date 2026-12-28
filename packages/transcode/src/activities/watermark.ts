import { availableMedia, originalUnavailable } from '@shumai/core/src/transcode/available-media'
import { measureHlsBandwidth } from './hls-bandwidth'
import { prisma, WatermarkFileStatus } from '@shumai/db'
import '@shumai/db/src/prisma-json-types'
import { s3Service } from '@shumai/core/src/s3/s3'
import { transcodeService, buildHlsMasterPlaylist } from '@shumai/core/src/transcode/transcode'
import {
  generateWatermarkSvg,
  RenderBlockImageData,
} from '@shumai/core/src/watermark/watermark-svg'
import { watermarkService } from '@shumai/core/src/watermark/watermark'
import { logger } from '@shumai/core/src/logger'
import { stemFromKey } from '@shumai/core/src/utils/filename'
import { ApplicationFailure, defineStep } from '@shumai/workflow-core'
import * as path from 'path'
import * as fs from 'fs'
import { ulid } from 'ulid'
import {
  DEFAULT_PROXY_PROFILE,
  getHardwareAcceleration,
  type WatermarkConfigSpec,
  type WatermarkBlockImage,
} from '@shumai/dtos'

// Max dimension for watermark block images embedded into the SVG overlay.
// Bounding this keeps the SVG (and its base64 payload) small for large logos.
const MAX_BLOCK_IMAGE_DIMENSION = 1024

export interface InitWatermarkFileParams {
  assetId: string
  watermarkConfigId: string
}

export type InitWatermarkFileAction = 'created' | 'completed' | 'processing' | 'failed'

export interface InitWatermarkFileResult {
  action: InitWatermarkFileAction
  media?: PrismaJson.MediaInfo | null
}

export const initWatermarkFileActivity = defineStep(async function initWatermarkFileActivity(
  params: InitWatermarkFileParams,
): Promise<InitWatermarkFileResult> {
  return await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{
        id: string
        status: WatermarkFileStatus
        media: PrismaJson.MediaInfo | null
      }>
    >`
        SELECT id, status, media
        FROM watermark_files
        WHERE asset_id = ${params.assetId}
          AND watermark_config_id = ${params.watermarkConfigId}
        FOR UPDATE
      `

    if (rows.length > 0) {
      const existing = rows[0]
      if (existing.status === WatermarkFileStatus.completed) {
        return { action: 'completed', media: existing.media }
      }
      if (existing.status === WatermarkFileStatus.failed) {
        return { action: 'failed' }
      }
      return { action: 'processing' }
    }

    await tx.watermarkFile.create({
      data: {
        assetId: params.assetId,
        watermarkConfigId: params.watermarkConfigId,
        status: WatermarkFileStatus.processing,
      },
    })

    return { action: 'created' }
  })
})

export interface WaitForWatermarkFileParams {
  assetId: string
  watermarkConfigId: string
}

export interface WaitForWatermarkFileResult {
  status: WatermarkFileStatus
  media?: PrismaJson.MediaInfo | null
}

export const waitForWatermarkFileActivity = defineStep(async function waitForWatermarkFileActivity(
  params: WaitForWatermarkFileParams,
): Promise<WaitForWatermarkFileResult> {
  const pollIntervalMs = 1000
  const maxWaitMs = 600000 // 10 minutes timeout

  const startTime = Date.now()

  while (Date.now() - startTime < maxWaitMs) {
    const wf = await prisma.watermarkFile.findUnique({
      where: {
        // eslint-disable-next-line @typescript-eslint/naming-convention
        assetId_watermarkConfigId: {
          assetId: params.assetId,
          watermarkConfigId: params.watermarkConfigId,
        },
      },
    })

    if (wf && wf.status !== WatermarkFileStatus.processing) {
      return { status: wf.status, media: wf.media }
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs))
  }

  return { status: WatermarkFileStatus.failed }
})

export interface TranscodeWatermarkMediaParams {
  assetId: string
  watermarkConfigId: string
}

export const transcodeWatermarkMediaActivity = defineStep(
  async function transcodeWatermarkMediaActivity(
    params: TranscodeWatermarkMediaParams,
  ): Promise<PrismaJson.MediaInfo> {
    const bucket = process.env.S3_BUCKET || 'shumai'

    const watermarkConfigRecord = await prisma.watermarkConfig.findUnique({
      where: { id: params.watermarkConfigId },
    })
    if (!watermarkConfigRecord) {
      throw ApplicationFailure.create({
        message: `Watermark config not found: ${params.watermarkConfigId}`,
        nonRetryable: true,
      })
    }

    const asset = await prisma.asset.findUnique({
      where: { id: params.assetId },
      include: {
        storageKey: true,
        project: {
          include: { team: true },
        },
      },
    })

    if (!asset || !asset.storageKey?.key) {
      throw ApplicationFailure.create({
        message: `Asset or storage key not found: ${params.assetId}`,
        nonRetryable: true,
      })
    }

    const teamSettings = asset.project?.team?.settings as PrismaJson.Settings | null
    const threads = teamSettings?.transcode?.threads ?? 0

    // The config column is declared as PrismaJson.WatermarkConfigSpec, which is
    // structurally identical to the DTO type, so no cast is required.
    const config: WatermarkConfigSpec = watermarkConfigRecord.config
    const assetKey = asset.storageKey.key
    const stem = stemFromKey(assetKey)

    const tmpDir = transcodeService.createTempDir('watermark-')

    try {
      const is3d = (asset.media as PrismaJson.MediaInfo | null)?.proxyType === '3d'
      const isVideo =
        !is3d &&
        (asset.mediaType?.startsWith('video/') ||
          (asset.media as PrismaJson.MediaInfo | null)?.proxyType === 'video')
      const isImage =
        !is3d &&
        (asset.mediaType?.startsWith('image/') ||
          (asset.media as PrismaJson.MediaInfo | null)?.proxyType === 'image')

      if (!isVideo && !isImage && !is3d) {
        throw ApplicationFailure.create({
          message: `Asset ${params.assetId} is neither video nor image`,
          nonRetryable: true,
        })
      }

      const isArchived = originalUnavailable(asset)
      const originalMedia = availableMedia(asset)
      let inputKey: string | undefined
      if (is3d) {
        inputKey =
          (asset.media as PrismaJson.MediaInfo | null)?.videoTranscodes?.[0]?.key ||
          (asset.media as PrismaJson.MediaInfo | null)?.videoPreview?.key
        if (!inputKey) {
          throw ApplicationFailure.create({
            message: `Turntable video transcode not found for 3D asset ${params.assetId}`,
            nonRetryable: true,
          })
        }
      } else if (isArchived) {
        const media = originalMedia
        if (isVideo) {
          const sortedVideos = (media?.videoTranscodes || [])
            .filter((t) => Boolean(t.key))
            .sort((a, b) => (b.height || 0) - (a.height || 0))
          inputKey =
            sortedVideos.find((video) => video.codec === 'hevc')?.key ||
            sortedVideos[0]?.key ||
            (asset.media?.videoTranscodes?.length ? undefined : media?.videoPreview?.key)
        } else if (isImage) {
          const sortedImages = [...(media?.imageTranscodes || [])]
            .filter((t) => Boolean(t.key))
            .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))
          inputKey = sortedImages[0]?.key
        }
        if (!inputKey) {
          throw ApplicationFailure.create({
            message: `Original file is archived and no transcoded proxy is available in main storage for asset ${params.assetId}`,
            nonRetryable: true,
          })
        }
      } else {
        inputKey = assetKey
      }

      const rawFilePath = path.join(tmpDir, path.basename(inputKey!))
      await s3Service.downloadToFile(bucket, inputKey!, rawFilePath)

      let originalWidth = 1920
      let originalHeight = 1080
      let duration = 0
      let bitRate = 0
      let videoBitRate: number | undefined
      let frameRate = 30
      let totalFrames = 0
      let startTimecode = '00:00:00:00'
      let hasAudio = false
      let sourceVideoBitrate: number | undefined
      let colorTransfer: string | undefined
      let colorPrimaries: string | undefined
      let colorSpace: string | undefined
      let isHdr: boolean | undefined
      let hdrType: PrismaJson.HdrType | undefined
      let hdr10Metadata: PrismaJson.Hdr10Metadata | undefined
      let videoStreamIndex: number | undefined
      let audioStreamIndex: number | undefined
      let dvProfile: number | undefined
      let dvCompatibilityId: number | undefined

      if (isVideo || is3d) {
        const info = await transcodeService.getVideoInfo(rawFilePath)
        originalWidth = info.originalWidth
        originalHeight = info.originalHeight
        duration = info.duration
        bitRate = info.bitRate
        videoBitRate = info.videoBitRate
        frameRate = info.frameRate
        totalFrames = info.totalFrames
        startTimecode = info.startTimecode || '00:00:00:00'
        hasAudio = info.hasAudio
        sourceVideoBitrate = info.videoBitRate || info.bitRate
        colorTransfer = info.colorTransfer
        colorPrimaries = info.colorPrimaries
        colorSpace = info.colorSpace
        isHdr = info.isHdr
        hdrType = info.hdrType
        hdr10Metadata = info.hdr10Metadata
        videoStreamIndex = info.videoStreamIndex
        audioStreamIndex = info.audioStreamIndex
        dvProfile = info.dvProfile
        dvCompatibilityId = info.dvCompatibilityId
      } else if (isImage) {
        const info = await transcodeService.getImageInfo(rawFilePath)
        originalWidth = info.originalWidth
        originalHeight = info.originalHeight
      }

      // Process image blocks if any
      const blockImagesMap = new Map<string, RenderBlockImageData>()
      const imageBlocks = (config.blocks || []).filter(
        (b) => b.type === 'image',
      ) as WatermarkBlockImage[]

      for (const imgBlock of imageBlocks) {
        if (!imgBlock.imageAssetKey) continue
        try {
          const imgTmpPath = path.join(tmpDir, `block-${ulid()}`)
          await s3Service.downloadToFile(bucket, imgBlock.imageAssetKey, imgTmpPath)
          const buffer = fs.readFileSync(imgTmpPath)
          // Downscale to a bounded size and normalize to PNG so large logo assets
          // don't balloon the SVG/base64 payload.
          const processed = await transcodeService.downscaleImageToPng(
            buffer,
            MAX_BLOCK_IMAGE_DIMENSION,
          )
          blockImagesMap.set(imgBlock.imageAssetKey, {
            imageAssetKey: imgBlock.imageAssetKey,
            base64Data: processed.buffer.toString('base64'),
            mimeType: 'image/png',
            width: processed.width,
            height: processed.height,
          })
        } catch (err) {
          logger.warn(
            { imageAssetKey: imgBlock.imageAssetKey, err },
            'Failed to load watermark block image',
          )
        }
      }

      const mediaInfo: PrismaJson.MediaInfo = {
        duration,
        filesize: 0,
        frames: totalFrames,
        proxyType: is3d ? '3d' : isVideo ? 'video' : 'image',
        imageTranscodes: [],
        videoTranscodes: [],
        poster: originalMedia?.poster,
        sprite: originalMedia?.sprite,
        finishedAt: new Date().toISOString(),
        metadata: {
          originalWidth,
          originalHeight,
          duration,
          bitRate,
          videoBitRate,
          frameRate,
          totalFrames,
          startTimecode,
          hasAudio,
          colorTransfer: colorTransfer ?? originalMedia?.metadata?.colorTransfer,
          colorPrimaries: colorPrimaries ?? originalMedia?.metadata?.colorPrimaries,
          colorSpace: colorSpace ?? originalMedia?.metadata?.colorSpace,
          isHdr: isHdr ?? originalMedia?.metadata?.isHdr,
          hdrType: hdrType ?? originalMedia?.metadata?.hdrType,
          dvProfile: dvProfile ?? originalMedia?.metadata?.dvProfile,
          dvCompatibilityId: dvCompatibilityId ?? originalMedia?.metadata?.dvCompatibilityId,
          format: originalMedia?.metadata?.format ?? {},
        },
        original: {
          key: assetKey,
          filesizeInBytes: 0,
          codec: '',
        },
      }

      if (isImage) {
        const originalTranscodes = originalMedia?.imageTranscodes || []
        let totalSize = 0

        for (let i = 0; i < originalTranscodes.length; i++) {
          const it = originalTranscodes[i]
          const targetWidth = it.width || originalWidth
          const targetHeight = it.height || originalHeight

          const svgString = generateWatermarkSvg(config, targetWidth, targetHeight, blockImagesMap)
          const overlayPngBuffer = await transcodeService.renderSvgToPng(svgString)

          const outFileName = `${stem}-watermark-${params.watermarkConfigId}-${targetWidth}x${targetHeight}.webp`
          const outFilePath = path.join(tmpDir, outFileName)

          await transcodeService.compositeOverlayToWebpFile(
            rawFilePath,
            overlayPngBuffer,
            outFilePath,
            targetWidth,
            targetHeight,
          )

          const stat = fs.statSync(outFilePath)
          totalSize += stat.size
          const outputKey = path.posix.join(path.posix.dirname(assetKey), outFileName)

          await s3Service.putObject(
            bucket,
            outputKey,
            Bun.file(outFilePath).stream(),
            stat.size,
            'image/webp',
          )

          mediaInfo.imageTranscodes.push({
            key: outputKey,
            width: targetWidth,
            height: targetHeight,
            quality: it.quality ?? 90,
            format: it.format ?? 'webp',
          })
        }
        mediaInfo.filesize = totalSize
      } else if (isVideo || is3d) {
        const originalTranscodes = originalMedia?.videoTranscodes || []
        let totalSize = 0
        const sourceOptions = {
          profile: isVideo
            ? (teamSettings?.transcode?.profile ?? DEFAULT_PROXY_PROFILE)
            : undefined,
          sourceIsHdr: isHdr,
          sourceHdrType: hdrType,
          sourceColorTransfer: colorTransfer,
          sourceColorPrimaries: colorPrimaries,
          sourceColorSpace: colorSpace,
          hdr10Metadata,
          streamIndex: videoStreamIndex,
          audioStreamIndex,
        }

        for (let i = 0; i < originalTranscodes.length; i++) {
          const vt = originalTranscodes[i]
          const targetWidth = vt.width || originalWidth
          const targetHeight = vt.height || originalHeight
          const resolution = vt.resolution || `${targetHeight}p`
          const isVtHdr = Boolean(vt.hdr)
          const suffix = `${resolution}${isVtHdr ? '-hdr' : ''}${vt.codec === 'hevc' ? '-hevc' : ''}`

          const svgString = generateWatermarkSvg(config, targetWidth, targetHeight, blockImagesMap)
          const overlayPngBuffer = await transcodeService.renderSvgToPng(svgString)

          const overlayPngPath = path.join(tmpDir, `watermarkOverlay-${i}.png`)
          fs.writeFileSync(overlayPngPath, overlayPngBuffer)

          const outFileName = `${stem}-watermark-${params.watermarkConfigId}-${suffix}.mp4`
          const outFilePath = path.join(tmpDir, outFileName)

          await transcodeService.transcodeVideo({
            inputFile: rawFilePath,
            outputFile: outFilePath,
            sourceFrameRate: isVideo ? frameRate : undefined,
            width: targetWidth,
            height: targetHeight,
            disableAudio: !hasAudio,
            overlayFile: overlayPngPath,
            hardwareAcceleration: getHardwareAcceleration(teamSettings?.transcode, vt.codec),
            sourceVideoBitrate,
            threads,
            hdr: isVtHdr,
            codec: vt.codec,
            toneMapToSdr: Boolean(isHdr && vt.codec === 'h264' && vt.videoRange === 'sdr'),
            ...sourceOptions,
          })

          const encoded =
            vt.codec === 'hevc' ? await transcodeService.inspectMp4Proxy(outFilePath) : undefined
          const stat = fs.statSync(outFilePath)
          totalSize += stat.size
          const outputKey = path.posix.join(path.posix.dirname(assetKey), outFileName)

          await s3Service.putObject(
            bucket,
            outputKey,
            Bun.file(outFilePath).stream(),
            stat.size,
            'video/mp4',
          )

          mediaInfo.videoTranscodes.push({
            ...vt,
            key: outputKey,
            width: targetWidth,
            height: targetHeight,
            resolution,
            hdr: isVtHdr,
            ...encoded,
          })
        }

        if (is3d && mediaInfo.videoTranscodes.length > 0) {
          mediaInfo.videoPreview = {
            key: mediaInfo.videoTranscodes[0].key,
            width: mediaInfo.videoTranscodes[0].width,
            height: mediaInfo.videoTranscodes[0].height,
            resolution: mediaInfo.videoTranscodes[0].resolution,
          }
        }

        const playlists = originalMedia?.isHls ? [originalMedia.hls, originalMedia.hevcHls] : []
        for (const [index, playlist] of playlists.entries()) {
          if (!playlist?.resolutions?.length) continue
          const isHevc = playlist.codec === 'hevc'
          const folder = `hls-watermark-${params.watermarkConfigId}${isHevc ? '-hevc' : ''}`
          const hlsWatermarkDirKey = path.posix.join(path.posix.dirname(assetKey), folder)
          const masterKey = path.posix.join(hlsWatermarkDirKey, 'master.m3u8')
          const hlsTmpDir = path.join(tmpDir, folder)
          fs.mkdirSync(hlsTmpDir, { recursive: true })

          const renditionSpecs: Parameters<typeof buildHlsMasterPlaylist>[0] = []
          const hlsResolutions: PrismaJson.VideoTranscode[] = []

          for (const vt of playlist.resolutions) {
            const ladder = vt.resolution || `${vt.height}p`
            const targetWidth = vt.width || originalWidth
            const targetHeight = vt.height || originalHeight
            const isVtHdr = Boolean(vt.hdr)

            const svgString = generateWatermarkSvg(
              config,
              targetWidth,
              targetHeight,
              blockImagesMap,
            )
            const overlayPngBuffer = await transcodeService.renderSvgToPng(svgString)
            const overlayPngPath = path.join(tmpDir, `watermarkOverlay-hls-${ladder}.png`)
            fs.writeFileSync(overlayPngPath, overlayPngBuffer)

            const ladderDir = path.join(hlsTmpDir, ladder)
            await transcodeService.transcodeHlsRendition({
              inputFile: rawFilePath,
              outputDir: ladderDir,
              width: targetWidth,
              height: targetHeight,
              overlayFile: overlayPngPath,
              frameRate,
              hardwareAcceleration: getHardwareAcceleration(
                teamSettings?.transcode,
                playlist.codec,
              ),
              sourceVideoBitrate,
              threads,
              hdr: isVtHdr,
              disableAudio: !hasAudio,
              codec: playlist.codec,
              toneMapToSdr: Boolean(isHdr && !isHevc && vt.videoRange === 'sdr'),
              ...sourceOptions,
            })

            const { bitrate, peakBitrate } = measureHlsBandwidth(ladderDir)
            const encoded = await transcodeService.inspectMp4Proxy(path.join(ladderDir, 'init.mp4'))
            renditionSpecs.push({
              resolution: ladder,
              ...encoded,
              bitrateBps: bitrate,
              peakBitrate,
              isHdr: isVtHdr,
              videoRange: vt.videoRange,
              hasAudio,
            })

            const ladderFiles = fs.readdirSync(ladderDir)
            for (const file of ladderFiles) {
              const filePath = path.join(ladderDir, file)
              const stat = fs.statSync(filePath)
              totalSize += stat.size
              const contentType = file.endsWith('.m3u8')
                ? 'application/vnd.apple.mpegurl'
                : file.endsWith('.m4s')
                  ? 'video/iso.segment'
                  : 'video/mp4'
              const s3Key = path.posix.join(hlsWatermarkDirKey, ladder, file)
              await s3Service.putObject(
                bucket,
                s3Key,
                Bun.file(filePath).stream(),
                stat.size,
                contentType,
              )
            }

            hlsResolutions.push({
              ...vt,
              key: path.posix.join(hlsWatermarkDirKey, ladder, 'index.m3u8'),
              ...encoded,
              bitrate,
              peakBitrate,
              resolution: ladder,
              hdr: isVtHdr,
            })
          }

          const masterM3u8Content = buildHlsMasterPlaylist(renditionSpecs)
          const masterM3u8Buffer = Buffer.from(masterM3u8Content, 'utf-8')
          await s3Service.putObject(
            bucket,
            masterKey,
            masterM3u8Buffer,
            masterM3u8Buffer.length,
            'application/vnd.apple.mpegurl',
          )

          mediaInfo.isHls = true
          if (index === 0) {
            mediaInfo.hls = { key: masterKey, resolutions: hlsResolutions, codec: playlist.codec }
          } else {
            mediaInfo.hevcHls = { key: masterKey, resolutions: hlsResolutions, codec: 'hevc' }
          }
        }

        mediaInfo.filesize = totalSize
      }

      return mediaInfo
    } catch (err) {
      logger.error({ assetId: params.assetId, err }, 'Failed to generate watermark proxy')
      throw ApplicationFailure.create({
        message: `Failed to generate watermark proxy: ${err instanceof Error ? err.message : String(err)}`,
        nonRetryable: true,
        cause: err instanceof Error ? err : undefined,
      })
    } finally {
      transcodeService.removeDir(tmpDir)
    }
  },
)

export interface CompleteWatermarkFileParams {
  assetId: string
  watermarkConfigId: string
  mediaInfo?: PrismaJson.MediaInfo | null
  status: WatermarkFileStatus
  shareLinkId?: string | null
}

export const completeWatermarkFileActivity = defineStep(
  async function completeWatermarkFileActivity(params: CompleteWatermarkFileParams): Promise<void> {
    await prisma.watermarkFile.upsert({
      where: {
        // eslint-disable-next-line @typescript-eslint/naming-convention
        assetId_watermarkConfigId: {
          assetId: params.assetId,
          watermarkConfigId: params.watermarkConfigId,
        },
      },
      create: {
        assetId: params.assetId,
        watermarkConfigId: params.watermarkConfigId,
        media: params.mediaInfo ?? undefined,
        status: params.status,
      },
      update: {
        media: params.mediaInfo ?? undefined,
        status: params.status,
      },
    })

    if (params.shareLinkId) {
      await watermarkService.checkAndUpdateShareLinkStatus(params.shareLinkId)
    }
  },
  { runOnCancel: true },
)

export interface TriggerShareWatermarkTasksParams {
  assetId: string
}

export const triggerShareWatermarkTasksIfNeededActivity = defineStep(
  async function triggerShareWatermarkTasksIfNeededActivity(
    params: TriggerShareWatermarkTasksParams,
  ): Promise<number> {
    return await watermarkService.syncWatermarksForAssetsBestEffort([params.assetId])
  },
)
