import '@shumai/db/src/prisma-json-types'

interface MediaAsset {
  status: string
  storageKey: { key: string; isArchived: boolean } | null
  media: PrismaJson.MediaInfo | null
}

export function originalUnavailable(asset: Pick<MediaAsset, 'status' | 'storageKey'>) {
  return (
    Boolean(asset.storageKey?.isArchived) ||
    ['archiving', 'archived', 'restoring'].includes(asset.status)
  )
}

// Leave the stored list intact so restoring the file also restores playback.
export function availableMedia(asset: MediaAsset) {
  const { media, storageKey } = asset
  if (!media?.videoTranscodes?.length || !storageKey || !originalUnavailable(asset)) return media
  const videoTranscodes = media.videoTranscodes.filter((t) => t.key !== storageKey.key)
  return videoTranscodes.length === media.videoTranscodes.length
    ? media
    : { ...media, videoTranscodes }
}
