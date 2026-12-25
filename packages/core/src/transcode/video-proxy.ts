import type { VideoProxyCodec, VideoProxyMode, VideoProxyRange } from '@shumai/dtos'
import '@shumai/db/src/prisma-json-types'

export { getVideoBitDepth, readHdr10Metadata, readMp4VideoCodec } from '@shumai/ffmpeg'
export function getVideoProxyCodecs(
  mode: VideoProxyMode | undefined,
  video: Pick<PrismaJson.Metadata, 'videoBitDepth' | 'dvProfile' | 'dvCompatibilityId' | 'hdrType'>,
): VideoProxyCodec[] {
  const isCompatibleDolbyVision =
    video.dvProfile === 8 &&
    video.dvCompatibilityId !== 0 &&
    (video.hdrType === 'pq' || video.hdrType === 'hlg' || video.hdrType === 'sdr')

  if (
    (video.videoBitDepth ?? 0) < 10 ||
    video.hdrType === 'dovi_p5' ||
    video.hdrType === 'dovi_p8' ||
    (video.dvProfile !== undefined && !isCompatibleDolbyVision)
  ) {
    return ['h264']
  }
  if (mode === 'hevc') return ['hevc']
  if (mode === 'h264_hevc') return ['h264', 'hevc']
  return ['h264']
}

export function getHdrProxyRange(hdrType?: PrismaJson.HdrType): VideoProxyRange | undefined {
  if (hdrType === 'pq' || hdrType === 'hlg') return hdrType
}
