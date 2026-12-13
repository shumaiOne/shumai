export * from './db-test-hooks'
export * from './prisma-testing-helper'

type MediaOverrides = Omit<
  Partial<PrismaJson.MediaInfo>,
  'metadata' | 'videoTranscodes' | 'imageTranscodes' | 'thumbnail' | 'videoPreview'
> & {
  thumbnail?: Partial<PrismaJson.ImageTranscode>
  videoPreview?: Partial<PrismaJson.VideoTranscode>
  metadata?: Partial<PrismaJson.Metadata> | null
  videoTranscodes?: Partial<PrismaJson.VideoTranscode>[]
  imageTranscodes?: Partial<PrismaJson.ImageTranscode>[]
}

export function mediaFixture({
  metadata,
  thumbnail,
  videoPreview,
  videoTranscodes = [],
  imageTranscodes = [],
  ...overrides
}: MediaOverrides = {}): PrismaJson.MediaInfo {
  return {
    duration: 0,
    filesize: 0,
    frames: 0,
    finishedAt: '2026-01-01T00:00:00Z',
    original: null,
    metadata: metadata
      ? {
          originalHeight: 0,
          originalWidth: 0,
          hasAudio: false,
          duration: 0,
          bitRate: 0,
          frameRate: 0,
          totalFrames: 0,
          startTimecode: '00:00:00:00',
          format: null,
          ...metadata,
        }
      : null,
    videoTranscodes: videoTranscodes.map((item) => ({ width: 0, height: 0, ...item })),
    imageTranscodes: imageTranscodes.map((item) => ({
      width: 0,
      height: 0,
      quality: 90,
      format: 'webp',
      ...item,
    })),
    ...(thumbnail && {
      thumbnail: { width: 0, height: 0, format: 'webp', quality: 90, ...thumbnail },
    }),
    ...(videoPreview && { videoPreview: { width: 0, height: 0, ...videoPreview } }),
    ...overrides,
  }
}

export function userFixture(
  overrides: Partial<import('@shumai/db').User> = {},
): import('@shumai/db').User {
  return {
    id: 'user1',
    name: 'Test User',
    email: 'user@example.com',
    type: 'human',
    emailVerified: false,
    image: null,
    password: null,
    agentSettings: null,
    guestEmail: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  }
}
