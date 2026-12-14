import { logger } from '@shumai/core/src/logger'
import { s3Service } from '@shumai/core/src/s3/s3'
import { buildHlsMasterPlaylist } from '@shumai/core/src/transcode/transcode'
import { DBOS } from '@shumai/workflow-core'
import type { HlsActivityParams, VideoActivityParams } from './transcode'

export function getEncodeTimeoutMs(value = process.env.TRANSCODE_TIMEOUT_HOURS) {
  const ms = Math.round(Number(value) * 3_600_000)
  // setTimeout clamps delays above the signed 32-bit limit to one millisecond.
  return ms > 0 && ms <= 2_147_483_647 ? ms : 6 * 3_600_000
}

export const encodeOptions = { timeoutMs: getEncodeTimeoutMs(), retryOnTimeout: false }

export function logEncode(params: VideoActivityParams | HlsActivityParams) {
  const video = 'videoSpec' in params ? params.videoSpec : params
  logger.info(
    {
      taskId: params.taskId,
      assetId: params.assetId,
      codec: video.codec,
      resolution: 'ladders' in params ? params.ladders : params.videoSpec.resolution,
      attempt: DBOS.stepStatus?.currentAttempt,
      timeoutMs: encodeOptions.timeoutMs,
    },
    'Starting video encode',
  )
}

// A master alone is insufficient. Verify the codec, ladder and every referenced
// segment before reusing a complete VOD output from an earlier workflow.
export async function reusableHls(bucket: string, masterKey: string, params: HlsActivityParams) {
  const previous = params.previous
  if (
    !previous ||
    previous.key !== masterKey ||
    (previous.codec ?? 'h264') !== params.codec ||
    previous.resolutions.length !== params.ladders.length
  )
    return
  const specs: Parameters<typeof buildHlsMasterPlaylist>[0] = []
  for (const [index, resolution] of params.ladders.entries()) {
    const item = previous.resolutions[index]
    if (
      item.resolution !== resolution ||
      item.codec !== params.codec ||
      !item.bitrate ||
      item.videoRange !== params.videoRange ||
      item.hdr !== Boolean(params.sourceIsHdr && !params.toneMapToSdr)
    )
      return
    specs.push({
      ...item,
      resolution,
      bitrateBps: item.bitrate,
      isHdr: item.hdr,
      hasAudio: params.audioStreamIndex !== undefined,
    })
  }
  try {
    const master = await s3Service.getObject(bucket, masterKey)
    if (master.buffer.toString() !== buildHlsMasterPlaylist(specs)) return
    const base = masterKey.slice(0, masterKey.lastIndexOf('/') + 1)
    for (const resolution of params.ladders) {
      const prefix = base + resolution + '/'
      const playlist = (await s3Service.getObject(bucket, prefix + 'index.m3u8')).buffer.toString()
      const lines = playlist.trim().split(/\r?\n/)
      const segments = lines.filter((line) => line && !line.startsWith('#'))
      if (
        lines[0] !== '#EXTM3U' ||
        lines.at(-1) !== '#EXT-X-ENDLIST' ||
        !lines.includes('#EXT-X-MAP:URI="init.mp4"') ||
        !segments.length
      )
        return
      const keys = new Set(await s3Service.listObjects(bucket, prefix))
      if (
        !keys.has(prefix + 'init.mp4') ||
        !segments.every(
          (name, i) =>
            name === 'segment_' + String(i).padStart(3, '0') + '.m4s' && keys.has(prefix + name),
        )
      )
        return
    }
    return previous
  } catch (err) {
    logger.warn({ err, masterKey }, 'Could not verify previous HLS output')
  }
}
