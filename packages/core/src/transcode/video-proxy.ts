import type { VideoProxyCodec, VideoProxyMode, VideoProxyRange } from '@shumai/dtos'
import '@shumai/db/src/prisma-json-types'

export { getVideoBitDepth, readHdr10Metadata, readMp4VideoCodec } from '@shumai/ffmpeg'
export function getVideoProxyCodecs(
  mode: VideoProxyMode | undefined,
  video: Pick<
    PrismaJson.Metadata,
    'videoBitDepth' | 'dvProfile' | 'dvCompatibilityId' | 'hdrType' | 'colorTransfer'
  >,
): VideoProxyCodec[] {
  const id = video.dvCompatibilityId
  const isCompatibleDolbyVision =
    video.dvProfile === 8 &&
    ((video.hdrType === 'pq' && (id === undefined || id === 1 || id === 6)) ||
      (video.hdrType === 'hlg' && (id === undefined || id === 4)) ||
      (video.hdrType === 'sdr' &&
        (id === 2 || (id === undefined && video.colorTransfer === 'bt709'))))

  if (
    (video.videoBitDepth ?? 0) < 10 ||
    video.hdrType === 'dovi_p5' ||
    // Legacy pre-dvProfile metadata records without a resolved base layer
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
