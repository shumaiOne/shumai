import { z } from 'zod'
import { UserType, TeamMemberScope } from '@shumai/db/enums'
import { paginationPageInfoSchema, paginationParamsSchema } from './pagination'

export { UserType, TeamMemberScope }

export const teamInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  rootFolder: z.string().optional(),
  updatedAt: z.union([z.string(), z.date()]),
})
export type TeamInfo = z.infer<typeof teamInfoSchema>

export const getUserTeamsRequestSchema = paginationParamsSchema
export type GetUserTeamsRequest = z.infer<typeof getUserTeamsRequestSchema>

export const getUserTeamsResponseSchema = z.object({
  data: z.array(teamInfoSchema),
  pageInfo: paginationPageInfoSchema,
})
export type GetUserTeamsResponse = z.infer<typeof getUserTeamsResponseSchema>

export const joinTeamRequestSchema = z.object({
  teamId: z.string(),
  userId: z.string(),
})
export type JoinTeamRequest = z.infer<typeof joinTeamRequestSchema>

export const getMeResponseSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().optional(),
  role: z.enum(['owner', 'editor', 'reviewer', 'bot', 'unknown']),
  image: z.string().optional(),
  scope: z.nativeEnum(TeamMemberScope).optional(),
  projectRoles: z
    .array(z.object({ projectId: z.string(), role: z.enum(['owner', 'editor', 'reviewer']) }))
    .optional(),
  unreadNotificationCount: z.number().optional(),
})
export type GetMeResponse = z.infer<typeof getMeResponseSchema>

export const updateMeRequestSchema = z.object({
  name: z.string().optional(),
  imageKey: z.string().nullable().optional(),
})
export type UpdateMeRequest = z.infer<typeof updateMeRequestSchema>

export const userInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: z.enum(['owner', 'editor', 'reviewer', 'bot', 'unknown']),
  email: z.string().optional(),
  type: z.nativeEnum(UserType).optional(),
  image: z.string().optional(),
  scope: z.nativeEnum(TeamMemberScope).optional(),
})
export type UserInfo = z.infer<typeof userInfoSchema>

export const listMembersQuerySchema = z.object({
  includeAgents: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
})

export const VideoTranscodeStrategy = {
  // eslint-disable-next-line @typescript-eslint/naming-convention
  best_match: 'best_match',
  multi: 'multi',
  all: 'all',
} as const
export type VideoTranscodeStrategy =
  (typeof VideoTranscodeStrategy)[keyof typeof VideoTranscodeStrategy]

export const VideoResolutionLadder = {
  r480p: '480p',
  r720p: '720p',
  r1080p: '1080p',
  r1440p: '1440p',
  r2160p: '2160p',
} as const
export type VideoResolutionLadder =
  (typeof VideoResolutionLadder)[keyof typeof VideoResolutionLadder]

export const DEFAULT_VIDEO_RESOLUTIONS: VideoResolutionLadder[] = [
  '480p',
  '720p',
  '1080p',
  '1440p',
  '2160p',
]

export const HardwareAcceleration = {
  off: 'off',
  auto: 'auto',
} as const
export type HardwareAcceleration = (typeof HardwareAcceleration)[keyof typeof HardwareAcceleration]

export interface HardwareAccelerationSettings {
  /** Shared value stored by older teams and queued jobs. */
  hardwareAcceleration?: HardwareAcceleration
  h264HardwareAcceleration?: HardwareAcceleration
  hevcHardwareAcceleration?: HardwareAcceleration
}

export function getHardwareAcceleration(
  settings: HardwareAccelerationSettings | undefined,
  codec: 'h264' | 'hevc' = 'h264',
): HardwareAcceleration {
  const value =
    codec === 'hevc' ? settings?.hevcHardwareAcceleration : settings?.h264HardwareAcceleration
  return value ?? settings?.hardwareAcceleration ?? 'off'
}

export const proxyProfileSchema = z.strictObject({
  quality: z.enum(['compact', 'balanced', 'high']),
})
export type ProxyProfile = z.infer<typeof proxyProfileSchema>
export const DEFAULT_PROXY_PROFILE: ProxyProfile = { quality: 'balanced' }

export const videoProxyModeSchema = z.enum(['h264', 'h264_hevc', 'hevc'])
export type VideoProxyMode = z.infer<typeof videoProxyModeSchema>

export const HlsResolutionLadder = {
  r480p: '480p',
  r720p: '720p',
  r1080p: '1080p',
  r1440p: '1440p',
  r2160p: '2160p',
} as const
export type HlsResolutionLadder = (typeof HlsResolutionLadder)[keyof typeof HlsResolutionLadder]

export const DEFAULT_HLS_RESOLUTIONS: HlsResolutionLadder[] = ['480p', '720p', '1080p']

export const autoArchiveMethodSchema = z.enum(['not_updated', 'after_created'])
export type AutoArchiveMethod = z.infer<typeof autoArchiveMethodSchema>

export const autoArchiveSettingsSchema = z.object({
  enabled: z.boolean(),
  method: autoArchiveMethodSchema,
  days: z.number().int().min(1).max(3650),
  postRestoreGraceDays: z.number().int().min(1).max(3650).default(30),
})
export type AutoArchiveSettings = z.infer<typeof autoArchiveSettingsSchema>

export const DEFAULT_AUTO_ARCHIVE_SETTINGS: AutoArchiveSettings = {
  enabled: false,
  method: 'not_updated',
  days: 30,
  postRestoreGraceDays: 30,
}

export interface ArchiveStorageInfo {
  enabled: boolean
  backend?: 'local' | 's3'
  endpoint?: string
  bucket?: string
  localRoot?: string
}

export const updateTeamSettingsRequestSchema = z.union([
  z.object({
    key: z.literal('operationOverrides'),
    // Partial update, or null to restore every default.
    value: z.record(z.string(), z.boolean()).nullable(),
  }),
  z.object({
    key: z.literal('transcode.videoStrategy'),
    value: z.nativeEnum(VideoTranscodeStrategy),
  }),
  z.object({
    key: z.literal('transcode.videoResolutions'),
    value: z.array(z.nativeEnum(VideoResolutionLadder)),
  }),
  z.object({
    key: z.literal('transcode.hardwareAcceleration'),
    value: z.nativeEnum(HardwareAcceleration),
  }),
  z.object({
    key: z.literal('transcode.h264HardwareAcceleration'),
    value: z.nativeEnum(HardwareAcceleration),
  }),
  z.object({
    key: z.literal('transcode.hevcHardwareAcceleration'),
    value: z.nativeEnum(HardwareAcceleration),
  }),
  z.object({
    key: z.literal('transcode.profile'),
    value: proxyProfileSchema,
  }),
  z.object({
    key: z.literal('transcode.videoProxyMode'),
    value: videoProxyModeSchema,
  }),
  z.object({
    key: z.literal('transcode.reuseOriginalVideo'),
    value: z.boolean(),
  }),
  z.object({
    key: z.literal('transcode.threads'),
    value: z.number().int().min(0).max(32),
  }),
  z.object({
    key: z.literal('transcode.hlsEnabled'),
    value: z.boolean(),
  }),
  z.object({
    key: z.literal('transcode.hlsResolutions'),
    value: z.array(z.nativeEnum(HlsResolutionLadder)),
  }),
  z.object({
    key: z.literal('appearance.hideAgent'),
    value: z.boolean(),
  }),
  z.object({
    key: z.literal('autoArchive'),
    value: autoArchiveSettingsSchema,
  }),
  z.object({
    key: z.literal('autoArchive.enabled'),
    value: z.boolean(),
  }),
  z.object({
    key: z.literal('autoArchive.method'),
    value: autoArchiveMethodSchema,
  }),
  z.object({
    key: z.literal('autoArchive.days'),
    value: z.number().int().min(1).max(3650),
  }),
  z.object({
    key: z.literal('autoArchive.postRestoreGraceDays'),
    value: z.number().int().min(1).max(3650),
  }),
])
export type UpdateTeamSettingsRequest = z.infer<typeof updateTeamSettingsRequestSchema>

export const turntableSettingsResponseSchema = z.object({
  url: z.string().optional(),
  username: z.string().optional(),
  hasPassword: z.boolean(),
  isEnvConfigured: z.boolean(),
})
export type TurntableSettingsResponse = z.infer<typeof turntableSettingsResponseSchema>

export const updateTurntableSettingsRequestSchema = z.object({
  url: z.string().optional(),
  username: z.string().optional(),
  password: z.string().optional(),
})
export type UpdateTurntableSettingsRequest = z.infer<typeof updateTurntableSettingsRequestSchema>

export const gotenbergSettingsResponseSchema = z.object({
  url: z.string().optional(),
  username: z.string().optional(),
  hasPassword: z.boolean(),
  isEnvConfigured: z.boolean(),
})
export type GotenbergSettingsResponse = z.infer<typeof gotenbergSettingsResponseSchema>

export const updateGotenbergSettingsRequestSchema = z.object({
  url: z.string().optional(),
  username: z.string().optional(),
  password: z.string().optional(),
})
export type UpdateGotenbergSettingsRequest = z.infer<typeof updateGotenbergSettingsRequestSchema>

export const embeddingServerSettingsResponseSchema = z.object({
  url: z.string().optional(),
  isEnvConfigured: z.boolean(),
})
export type EmbeddingServerSettingsResponse = z.infer<typeof embeddingServerSettingsResponseSchema>

export const updateEmbeddingServerSettingsRequestSchema = z.object({
  url: z
    .string()
    .trim()
    .refine((value) => {
      if (!value) return true
      const url = URL.parse(value)
      return (
        url !== null &&
        /^https?:\/\//i.test(value) &&
        !url.username &&
        !url.password &&
        !value.includes('?') &&
        !value.includes('#')
      )
    }, 'Enter an HTTP or HTTPS URL without credentials, a query string, or a fragment.'),
})

export const brandingImageSizes = [16, 32, 96, 180, 192, 512] as const
export const brandingUpdateSchema = z.object({
  displayName: z
    .string()
    .trim()
    .max(64)
    .regex(/^[^\p{Cc}]*$/u)
    .optional(),
  logo: z.union([z.instanceof(File), z.literal('reset')]).optional(),
  signInImage: z.union([z.instanceof(File), z.literal('reset')]).optional(),
})
export type BrandingUpdate = z.infer<typeof brandingUpdateSchema>
export interface PublicBranding {
  displayName: string
  hasCustomName: boolean
  logoUrl?: string
  signInImageUrl?: string
}

export interface TeamAppearanceSettings {
  hideAgent?: boolean
}

export interface TeamSettingsResponse {
  transcode?: HardwareAccelerationSettings & {
    videoStrategy?: VideoTranscodeStrategy
    videoResolutions?: VideoResolutionLadder[]
    profile?: ProxyProfile
    videoProxyMode?: VideoProxyMode
    reuseOriginalVideo?: boolean
    threads?: number
    hlsEnabled?: boolean
    hlsResolutions?: HlsResolutionLadder[]
  }
  turntable?: TurntableSettingsResponse
  gotenberg?: GotenbergSettingsResponse
  embeddingServer?: EmbeddingServerSettingsResponse
  localEmbeddingProviderConfigured?: boolean
  transcriptionAgentManagedByEnv?: boolean
  appearance?: TeamAppearanceSettings
  semanticSearchEnabled?: boolean
  archiveStorage?: ArchiveStorageInfo
  autoArchive?: AutoArchiveSettings
  [key: string]: unknown
}

export const updateTeamMemberRoleRequestSchema = z.object({
  role: z.enum(['editor', 'reviewer']),
})
export type UpdateTeamMemberRoleRequest = z.infer<typeof updateTeamMemberRoleRequestSchema>

// Service Layer Interfaces
export interface ServiceCreateTeamRequest {
  name: string
}

export interface ServiceGetUserTeamsRequest {
  userId: string
  pagination: z.infer<typeof paginationParamsSchema>
}

export interface ServiceJoinTeamRequest {
  teamId: string
  userId: string
}

export interface ServiceGetMeRequest {
  teamId: string
  user: { id: string }
}

export interface ServiceGetTeamMembersRequest {
  teamId: string
  userId: string
  includeAgents?: boolean
}

export interface ServiceUpdateTeamMemberRoleRequest {
  teamId: string
  userId: string
  role: 'editor' | 'reviewer'
}
