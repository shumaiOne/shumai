import type { WorkflowTask } from '@shumai/db'
import '@shumai/db/src/prisma-json-types'
import { DBOS, updateAssetStatusActivity } from '@shumai/workflow-core'
import { getHdrProxyRange, getVideoProxyCodecs } from '@shumai/core/src/transcode/video-proxy'
import {
  downloadMediaToTmpActivity,
  getMediaInfoActivity,
  legacyVideoActivity,
  legacyHlsActivity,
  transcodeVideoActivity,
  transcodeHlsActivity,
  transcodeAudioActivity,
  transcodeImageActivity,
  extractPosterActivity,
  generateSpriteActivity,
  updateAssetMediaActivity,
  createEmbeddingTaskIfEnabledActivity,
  createAutofillTaskIfEnabledActivity,
} from '../activities/transcode'
import { startTask, fetchAssetWithKey, completeTask, failTask, cleanupTmpDir } from './common'
import {
  getTargetVideoResolutions,
  getTargetHlsResolutions,
  resolutionToDimensions,
} from './transcode-utils'

export async function transcodeVideoWorkflow(task: WorkflowTask): Promise<void> {
  let tmpDir: string | undefined
  let mediaProcessed = false

  try {
    await startTask(task)

    await updateAssetStatusActivity({
      assetId: task.assetId,
      status: 'processing',
    })

    const { asset, key } = await fetchAssetWithKey(task.assetId)

    const spec = task.payload?.transcode || {}
    const proxyType = asset.mediaType?.startsWith('audio/') ? 'audio' : 'video'
    const mediaInfo = await getMediaInfoActivity({
      assetKey: key,
      assetId: asset.id,
      proxyType,
      mediaType: asset.mediaType || '',
    })

    mediaInfo.original = {
      key,
      filesizeInBytes: 0,
      codec: '',
    }

    const isVideo = mediaInfo.proxyType === 'video'
    // Keep the original step order and names for jobs already checkpointed before this change.
    const incremental =
      isVideo && (!DBOS.isInWorkflow() || (await DBOS.patch('incremental-video-proxies')))
    const previous = incremental && asset.media?.original?.key === key ? asset.media : undefined

    // A fresh retry rebuilds the final manifest. Until it finishes, retain previously
    // playable copies for this same source, replacing each by its storage key.
    const saveProgress = async () => {
      const current = new Set(mediaInfo.videoTranscodes.map((item) => item.key))
      const remaining =
        previous?.videoTranscodes.filter((item) => item.key && !current.has(item.key)) ?? []
      const progress = {
        ...mediaInfo,
        videoTranscodes: [...mediaInfo.videoTranscodes, ...remaining],
      }
      if (previous?.videoPreview?.key && !progress.videoPreview?.key)
        progress.videoPreview = previous.videoPreview
      if (previous?.isHls && previous.hls && !progress.isHls) {
        progress.isHls = true
        progress.hls = previous.hls
      }
      if (previous?.hevcHls && progress.hls?.codec !== 'hevc' && !progress.hevcHls) {
        progress.hevcHls = previous.hevcHls
      }
      await updateAssetMediaActivity({ assetId: asset.id, mediaInfo: progress })
    }

    if (spec.poster && isVideo) {
      const lastSlashIndex = key.lastIndexOf('/')
      const assetDir = lastSlashIndex === -1 ? '' : key.substring(0, lastSlashIndex)
      const posterSpec: PrismaJson.PosterInfo = {
        key: assetDir ? `${assetDir}/poster.webp` : 'poster.webp',
      }
      const posterResult = await extractPosterActivity({
        assetKey: key,
        posterSpec,
        taskId: task.id,
        isHdr: mediaInfo.metadata?.isHdr,
        hdrType: mediaInfo.metadata?.hdrType,
        colorTransfer: mediaInfo.metadata?.colorTransfer,
        streamIndex: mediaInfo.metadata?.videoStreamIndex,
      })
      mediaInfo.poster = posterResult.poster
      await saveProgress()
    }

    const download = await downloadMediaToTmpActivity({
      assetKey: key,
    })
    const { filePath } = download
    tmpDir = download.tmpDir

    // Generate the sprite (and its poster fallback) before the expensive proxy transcodes so the
    // file list can show a poster/sprite preview while the asset is still processing.
    if ((spec.sprite || (spec.poster && !mediaInfo.poster)) && isVideo) {
      const lastSlashIndex = key.lastIndexOf('/')
      const assetDir = lastSlashIndex === -1 ? '' : key.substring(0, lastSlashIndex)

      const spriteSpec: PrismaJson.SpriteInfo = {
        key: assetDir ? `${assetDir}/sprite.webp` : 'sprite.webp',
        frames: 100,
        tileX: 10,
        tileY: 10,
      }
      const posterSpec: PrismaJson.PosterInfo = mediaInfo.poster || {
        key: assetDir ? `${assetDir}/poster.webp` : 'poster.webp',
      }

      const spriteResult = await generateSpriteActivity({
        taskId: task.id,
        assetKey: key,
        filePath,
        spriteSpec,
        posterSpec,
        mediaInfo,
      })
      if (spec.sprite) {
        mediaInfo.sprite = spriteResult.sprite
      }
      if (!mediaInfo.poster) {
        mediaInfo.poster = spriteResult.poster
      }

      await saveProgress()
    }

    const metadata = mediaInfo.metadata

    if (isVideo && metadata) {
      const encodeHls = incremental ? transcodeHlsActivity : legacyHlsActivity
      const encodeVideo = incremental ? transcodeVideoActivity : legacyVideoActivity
      const codecs = getVideoProxyCodecs(spec.videoProxyMode, metadata)
      const hdrRange = getHdrProxyRange(metadata.hdrType)
      const sourceOptions = {
        taskId: task.id,
        assetId: asset.id,
        assetKey: key,
        filePath,
        duration: metadata.duration,
        originalFps: metadata.frameRate,
        hardwareAcceleration: spec.hardwareAcceleration,
        sourceVideoBitrate: metadata.videoBitRate || metadata.bitRate,
        threads: spec.threads,
        sourceIsHdr: metadata.isHdr,
        sourceHdrType: metadata.hdrType,
        sourceColorTransfer: metadata.colorTransfer,
        sourceColorPrimaries: metadata.colorPrimaries,
        sourceColorSpace: metadata.colorSpace,
        sourceRotation: metadata.rotation ?? 0,
        hdr10Metadata: metadata.hdr10Metadata,
        streamIndex: metadata.videoStreamIndex,
        audioStreamIndex: metadata.audioStreamIndex,
      }

      const videoResolutions = getTargetVideoResolutions(
        spec.videoStrategy || 'best_match',
        metadata.originalWidth,
        metadata.originalHeight,
        spec.videoResolutions,
      )
      for (const res of videoResolutions) {
        const [width, height] = resolutionToDimensions(
          res,
          metadata.originalWidth,
          metadata.originalHeight,
        )

        const isPreview = res === '180p'
        for (const codec of isPreview ? codecs.slice(0, 1) : codecs) {
          const toneMapToSdr = codec === 'h264' && Boolean(hdrRange)
          const videoSpec: PrismaJson.VideoTranscode = {
            resolution: res,
            width,
            height,
            hdr: Boolean(metadata.isHdr && !toneMapToSdr),
            codec,
            videoRange: codec === 'hevc' ? (hdrRange ?? 'sdr') : toneMapToSdr ? 'sdr' : undefined,
            masteringDisplay: codec === 'hevc' && Boolean(metadata.hdr10Metadata?.masterDisplay),
          }
          const videoTranscode = await encodeVideo({
            ...sourceOptions,
            videoSpec,
            toneMapToSdr,
          })
          if (isPreview) {
            mediaInfo.videoPreview = videoTranscode
          } else {
            mediaInfo.videoTranscodes.push(videoTranscode)
          }
          if (incremental) await saveProgress()
        }
      }

      if (spec.hlsEnabled) {
        const hlsLadders = getTargetHlsResolutions(
          spec.hlsResolutions,
          metadata.originalWidth,
          metadata.originalHeight,
        )
        if (hlsLadders.length > 0) {
          for (const codec of codecs) {
            const toneMapToSdr = codec === 'h264' && Boolean(hdrRange)
            const hlsResult = await encodeHls({
              previous: [previous?.hls, previous?.hevcHls].find(
                (item) => item && (item.codec ?? 'h264') === codec,
              ),
              ...sourceOptions,
              ladders: hlsLadders,
              originalWidth: metadata.originalWidth,
              originalHeight: metadata.originalHeight,
              codec,
              toneMapToSdr,
              videoRange: codec === 'hevc' ? (hdrRange ?? 'sdr') : toneMapToSdr ? 'sdr' : undefined,
            })
            if (codec === 'hevc' && codecs.length > 1) {
              mediaInfo.hevcHls = { ...hlsResult, codec }
            } else {
              mediaInfo.hls = hlsResult
            }
            mediaInfo.isHls = true
            if (incremental) await saveProgress()
          }
        }
      }
    }

    const isAudio = mediaInfo.proxyType === 'audio'
    if (isAudio && metadata) {
      const audioTranscode = await transcodeAudioActivity({
        taskId: task.id,
        assetKey: key,
        filePath,
        threads: spec.threads,
        audioStreamIndex: metadata.audioStreamIndex,
      })
      mediaInfo.videoTranscodes.push(audioTranscode)
    }

    if (spec.thumbnail && isVideo) {
      const thumbTranscode = await transcodeImageActivity({
        assetKey: key,
        filePath,
        imageSpec: { width: 300, height: 300, quality: 80, format: 'webp', isPreview: true },
      })
      mediaInfo.thumbnail = thumbTranscode
    }

    await updateAssetMediaActivity({
      assetId: asset.id,
      mediaInfo,
    })

    await updateAssetStatusActivity({
      assetId: asset.id,
      status: 'processed',
    })
    mediaProcessed = true

    await createEmbeddingTaskIfEnabledActivity({
      assetId: asset.id,
      teamId: task.teamId,
      projectId: task.projectId,
    })

    await createAutofillTaskIfEnabledActivity({
      assetId: asset.id,
      teamId: task.teamId,
      projectId: task.projectId,
    })

    await completeTask(task.id)
  } catch (err) {
    console.error(`transcodeVideoWorkflow failed for task ${task.id}:`, err)
    await failTask(task.id, err, mediaProcessed ? undefined : task.assetId)
    throw err
  } finally {
    await cleanupTmpDir(tmpDir)
  }
}
