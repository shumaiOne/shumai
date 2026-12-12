import type { AssetInfo } from '@shumai/dtos'
const timestamp = '2026-01-01T00:00:00Z'
type Media = NonNullable<AssetInfo['media']>
type Video = NonNullable<Media['videoTranscodes']>[number]
type AssetOverrides = Omit<Partial<AssetInfo>, 'media'> & {
  media?: Omit<Media, 'videoTranscodes'> & { videoTranscodes?: Partial<Video>[] }
}
export function assetFixture({ media, ...overrides }: AssetOverrides): AssetInfo {
  return {
    id: 'asset',
    name: 'Test file',
    type: 'file',
    status: 'processed',
    fileCount: 0,
    sizeByte: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
    media: media && {
      ...media,
      videoTranscodes: media.videoTranscodes?.map((t) => ({ width: 0, height: 0, ...t })),
    },
  }
}
