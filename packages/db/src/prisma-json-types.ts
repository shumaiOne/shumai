export {}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace PrismaJson {
    export interface AgentSessionCommitData {
      version: 1
      writes: import('./generated/prisma/internal/prismaNamespace').JsonValue[]
    }

    export type AgentSessionUsage = import('@shumai/dtos').AiUsageMetrics

    export type PiSessionEntryData = { [key: string]: unknown }

    export type ShumaiMessageContext = import('@shumai/dtos').ShumaiMessageContext

    // ----------------------------------------------------------------------
    // User Agent Settings
    // ----------------------------------------------------------------------
    export interface AgentSettings {
      role: string
      provider: string
      model: string
      thinkingLevel: string
      enableWebSearch: boolean
    }

    // ----------------------------------------------------------------------
    // Agent Config
    // ----------------------------------------------------------------------
    export interface AgentConfig {
      provider: string
      model: string
      thinkingLevel?: 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'
      systemPrompt?: string
      appendSystemPrompt?: string[]
      deniedTools?: string[]
      avatarPreset?: string
    }

    // ----------------------------------------------------------------------
    // Team Ai Settings
    // ----------------------------------------------------------------------
    export type AiProvider = 'openai' | 'google' | 'elevenlabs'

    export interface AiProviderSettings {
      apiKey?: string
      baseUrl?: string
      chatModels?: string[]
    }

    // ----------------------------------------------------------------------
    // Team Settings
    // ----------------------------------------------------------------------
    export type VideoTranscodeStrategy = 'best_match' | 'multi' | 'all'
    export type VideoResolutionLadder = '480p' | '720p' | '1080p' | '1440p' | '2160p'
    export type HardwareAcceleration = import('@shumai/dtos').HardwareAcceleration
    type HardwareAccelerationSettings = import('@shumai/dtos').HardwareAccelerationSettings
    export type HdrType = 'pq' | 'hlg' | 'dovi_p5' | 'dovi_p8' | 'sdr'

    // ----------------------------------------------------------------------
    // Collection Filter
    // ----------------------------------------------------------------------
    export type CollectionFilter = import('@shumai/dtos').CollectionFilter

    export type HlsResolutionLadder = '480p' | '720p' | '1080p' | '1440p' | '2160p'

    export interface TranscodeSettings extends HardwareAccelerationSettings {
      videoStrategy: VideoTranscodeStrategy
      videoResolutions?: VideoResolutionLadder[]
      profile?: import('@shumai/dtos').ProxyProfile
      videoProxyMode?: import('@shumai/dtos').VideoProxyMode
      reuseOriginalVideo?: boolean
      threads?: number
      hlsEnabled?: boolean
      hlsResolutions?: HlsResolutionLadder[]
    }

    export interface MediaProviderConfig {
      apiKey?: string
    }

    export interface EnabledMediaModelConfig {
      id: string
      type: 'image' | 'video'
      provider: string
      modelId: string
      name?: string
      createdAt: string
    }

    export interface MediaGenerationSettings {
      providers?: Record<string, MediaProviderConfig>
      enabledModels?: EnabledMediaModelConfig[]
    }

    export interface AppearanceSettings {
      branding?: { displayName?: string; logoKey?: string; signInImageKey?: string }
      hideAgent?: boolean
    }

    export interface EmailNotificationSettings {
      enabled: boolean
      host?: string
      port?: number
      username?: string
      password?: string
      smtps?: boolean
      ignoreCert?: boolean
      from?: string
      replyTo?: string
    }

    export interface TurntableSettings {
      url?: string
      username?: string
      password?: string
    }

    export interface GotenbergSettings {
      url?: string
      username?: string
      password?: string
    }

    export interface Settings {
      operationOverrides?: Record<string, boolean>
      transcode?: TranscodeSettings
      turntable?: TurntableSettings
      gotenberg?: GotenbergSettings
      embeddingServer?: { url?: string }
      mediaGeneration?: MediaGenerationSettings
      appearance?: AppearanceSettings
      emailNotification?: EmailNotificationSettings
      autoArchive?: import('@shumai/dtos').AutoArchiveSettings
    }

    // ----------------------------------------------------------------------
    // Project Metadata Overrides
    // ----------------------------------------------------------------------
    export type MetadataOverrides = Record<string, unknown>

    // ----------------------------------------------------------------------
    // Asset Media Info
    // ----------------------------------------------------------------------
    export interface VideoTranscode {
      key?: string
      url?: string
      width: number
      height: number
      resolution?: string
      hdr?: boolean
      codec?: import('@shumai/dtos').VideoProxyCodec
      codecString?: string
      videoRange?: import('@shumai/dtos').VideoProxyRange
      bitrate?: number
      peakBitrate?: number
      size?: number
      bitDepth?: number
      pixelFormat?: string
      colorPrimaries?: string
      colorTransfer?: string
      colorSpace?: string
      colorRange?: string
      masteringDisplay?: boolean
    }

    export interface ImageTranscode {
      key?: string
      url?: string
      width: number
      height: number
      quality: number
      format: string
      isPreview?: boolean
    }

    export interface SpriteInfo {
      frames: number
      tileX: number
      tileY: number
      key: string
    }

    export interface PosterInfo {
      key: string
    }

    export interface Metadata {
      originalHeight: number
      originalWidth: number
      rotation?: number
      hasAudio: boolean
      duration: number
      bitRate: number
      videoBitRate?: number
      videoBitDepth?: number
      pixelFormat?: string
      frameRate: number
      totalFrames: number
      startTimecode: string
      videoCodec?: string
      audioCodec?: string
      audioChannels?: number
      audioSampleRate?: number
      audioBitDepth?: number
      colorTransfer?: string
      colorPrimaries?: string
      colorSpace?: string
      colorRange?: string
      isHdr?: boolean
      hdrType?: HdrType
      hdr10Metadata?: Hdr10Metadata
      dvProfile?: number
      dvCompatibilityId?: number
      videoStreamIndex?: number
      audioStreamIndex?: number
      format: unknown
    }

    export interface OriginalInfo {
      key: string
      filesizeInBytes: number
      codec: string
    }

    export interface Hdr10Metadata {
      masterDisplay?: string
      maxCll?: string
    }

    export interface PdfTranscode {
      key?: string
      url?: string
    }

    export interface HlsInfo {
      key: string
      url?: string
      resolutions: VideoTranscode[]
      codec?: import('@shumai/dtos').VideoProxyCodec
    }

    export type VideoChunkSprite = import('@shumai/dtos').SpriteLayout & { key: string }

    export interface MediaInfo {
      duration: number
      filesize: number
      frames: number
      proxyType?: 'image' | 'video' | 'audio' | 'pdf' | '3d'
      imageTranscodes: ImageTranscode[]
      videoTranscodes: VideoTranscode[]
      videoPreview?: VideoTranscode
      pdfTranscode?: PdfTranscode
      sprite?: SpriteInfo
      poster?: PosterInfo
      thumbnail?: ImageTranscode
      finishedAt: string
      metadata: Metadata | null
      original: OriginalInfo | null
      isHls?: boolean
      hls?: HlsInfo
      hevcHls?: HlsInfo & { codec: 'hevc' }
      error?: string
    }

    // ----------------------------------------------------------------------
    // Share Link Field Visibility
    // ----------------------------------------------------------------------
    export type ShareLinkFieldVisibility = Record<string, boolean>

    // ----------------------------------------------------------------------
    // Asset Metadata Data
    // ----------------------------------------------------------------------
    export type AssetMetadataData = Record<string, unknown>

    // ----------------------------------------------------------------------
    // Asset Comment Annotation
    // ----------------------------------------------------------------------
    export type Annotation = import('@shumai/dtos').CommentAnnotation
    export type AnnotationType = Annotation['type']
    export type AnnotationList = Annotation[]

    // ----------------------------------------------------------------------
    // Metadata Field Config
    // ----------------------------------------------------------------------
    export type FieldType =
      | 'text'
      | 'longText'
      | 'select'
      | 'selectMulti'
      | 'rating'
      | 'number'
      | 'toggle'
      | 'date'
      | 'user'
      | 'userMulti'

    export interface SelectOption {
      id: string
      displayName: string
      color: string
    }

    export type TextConfig = Record<string, never>
    export type LongTextConfig = Record<string, never>

    export interface SelectConfig {
      options: SelectOption[]
    }

    export interface SelectMultiConfig {
      options: SelectOption[]
    }

    export interface RatingConfig {
      maxValue: number // 2-6
    }

    export interface NumberConfig {
      scale: number // 0-3 decimal places
    }

    export type ToggleConfig = Record<string, never>

    export interface DateConfig {
      displayFormat: string // 'local' | 'friendly' | 'usa' | 'euro' | 'iso'
      displayTimezone: boolean
      includeTime: boolean
      timeFormat: string // 'twelve_hour' | 'twenty_four_hour'
    }

    export type UserConfig = Record<string, never>
    export type UserMultiConfig = Record<string, never>

    export interface FieldConfig {
      name: string
      type: FieldType
      autofillSource?: 'NONE' | 'CONTENT' | 'CREATION_CONTEXT'
      text?: TextConfig
      longText?: LongTextConfig
      select?: SelectConfig
      selectMulti?: SelectMultiConfig
      rating?: RatingConfig
      number?: NumberConfig
      toggle?: ToggleConfig
      date?: DateConfig
      user?: UserConfig
      userMulti?: UserMultiConfig
    }

    // ----------------------------------------------------------------------
    // System Settings Value
    // ----------------------------------------------------------------------
    export type SystemSettingsValue = unknown

    // ----------------------------------------------------------------------
    // Provider Config
    // ----------------------------------------------------------------------
    export type ModelConfig = import('zod').z.infer<
      typeof import('@shumai/dtos').providerModelConfigSchema
    >
    export type ProviderConfig = import('@shumai/dtos').ProviderConfigSerializable

    export interface ScreenshotSpec {
      start: number
      end: number
      count: number
      commentTimestamp?: number | null
      annotations?: AnnotationList | null
    }

    export interface ImageAnnotationSpec {
      annotations?: AnnotationList | null
    }

    export interface PdfPagesSpec {
      start: number
      end: number
      commentTimestamp?: number | null
      annotations?: AnnotationList | null
    }

    export interface VideoChunksSpec {
      parentTaskId?: string
      assetKey?: string
      format?: 'video' | 'frames'
      chunks: Array<{
        startTime: number
        endTime: number
      }>
    }

    export interface WorkflowTaskPayload {
      projectId: string
      transcode?: TaskSpec
      agent?: AgentTaskPayload
      queryEmbeddingForSearch?: {
        text: string
      }
      screenshot?: ScreenshotSpec
      imageAnnotation?: ImageAnnotationSpec
      pdfPages?: PdfPagesSpec
      videoChunks?: VideoChunksSpec
      transcription?: { language: string | null; model: string }
      /** Render that produced this result, if any (set by the read_asset pipeline). */
      assetRead?: AssetReadRequest
      watermark?: WatermarkTaskPayload
      archive?: {
        storageKeyId: string
      }
      recoveryAttempts?: number
    }

    /**
     * Records which reader started a render so the read can be completed later from the task
     * alone (see `get_asset_render`), on any server instance.
     */
    export interface AssetReadRequest {
      reader: 'model3d' | 'image' | 'video' | 'document'
      /** The reader's validated options. */
      options?: Record<string, unknown>
      annotationId?: string
      /** Reader-private values computed while planning (e.g. the resolved 3D angle). */
      context?: Record<string, unknown>
      /** User who requested the read; undefined for system agents (autofill). */
      requestedBy?: string
    }

    export interface WorkflowTaskOutput {
      error?: string
      transcription?: { transcriptId: string; language: string } | { noSpeech: true }
      recoveryAttempts?: number
      [key: string]: unknown
    }

    // ----------------------------------------------------------------------
    // Task Spec & Payload
    // ----------------------------------------------------------------------
    export interface TaskSpec extends HardwareAccelerationSettings {
      videoStrategy?: VideoTranscodeStrategy
      videoResolutions?: VideoResolutionLadder[]
      profile?: import('@shumai/dtos').ProxyProfile
      videoProxyMode?: import('@shumai/dtos').VideoProxyMode
      reuseOriginalVideo?: boolean
      threads?: number
      thumbnail?: boolean
      sprite?: boolean
      poster?: boolean
      hlsEnabled?: boolean
      hlsResolutions?: HlsResolutionLadder[]
    }

    export interface AgentTaskPayload {
      agentId?: string
      userId?: string
      sessionId?: string
      userCommentId?: string
      prompt?: string
      imageUrls?: string[]
      attachedFiles?: string[]
      assetIds?: string[]
      isNewChat?: boolean
      hasAssetChanged?: boolean
      second?: number | null
      annotations?: Record<string, unknown>[]
      context?: import('@shumai/dtos').ShumaiMessageContext
    }

    // ----------------------------------------------------------------------
    // User Metadata Value
    // ----------------------------------------------------------------------
    // This is a generic metadata store that can hold any JSON-serializable value.
    export type UserMetadataValue = unknown

    // ----------------------------------------------------------------------
    // Skill Config
    // ----------------------------------------------------------------------
    export type SkillEnvironmentVariable = import('@shumai/dtos').SkillEnvironmentVariable
    export type SkillConfig = import('@shumai/dtos').SkillConfig

    // ----------------------------------------------------------------------
    // Watermark Config
    // ----------------------------------------------------------------------
    export interface WatermarkBlockText {
      id: string
      type: 'text'
      x: number
      y: number
      opacity: number
      rotation: number
      text: string
      size: number
      color: string
    }

    export interface WatermarkBlockImage {
      id: string
      type: 'image'
      x: number
      y: number
      opacity: number
      rotation: number
      imageAssetKey: string
      imageAssetUrl?: string
      size: number
    }

    export type WatermarkBlock = WatermarkBlockText | WatermarkBlockImage

    export interface WatermarkConfigSpec {
      blocks: WatermarkBlock[]
    }

    export interface WatermarkTaskPayload {
      watermarkConfigId: string
      shareLinkId?: string
    }

    // ----------------------------------------------------------------------
    // MCP Server
    // ----------------------------------------------------------------------
    export type McpTransport = 'streamable_http' | 'sse'

    export interface McpServerAuthConfig {
      type?: 'none' | 'bearer' | 'oauth'
      bearerToken?: string
      headers?: Record<string, string>
      oauth?: {
        grantType?: 'authorization_code' | 'client_credentials'
        clientId?: string
        clientSecret?: string
        scope?: string
        authorizationParams?: Record<string, string>
        redirectUri?: string
        clientName?: string
        clientUri?: string
        skipIssuerMetadataValidation?: boolean
      }
    }

    export interface McpServerConfig {
      excludeTools?: string[]
      requestTimeoutMs?: number
      idleTimeoutMs?: number
      keepAlive?: boolean
      protocolVersion?: 'legacy' | 'auto' | '2026-07-28'
      directTools?: string[]
    }

    export interface McpToolInfo {
      name: string
      title?: string
      description?: string
      inputSchema?: unknown
    }

    export interface McpStoredTokens {
      accessToken: string
      refreshToken?: string
      expiresAt?: number // Unix timestamp in seconds
      scope?: string
      issuer?: string
    }

    export interface McpStoredClientInfo {
      clientId: string
      clientSecret?: string
      clientIdIssuedAt?: number
      clientSecretExpiresAt?: number
      redirectUris?: string[]
      issuer?: string
      configPreRegistered?: boolean
    }

    export type McpPendingAuth =
      (McpAuthorization & { discoverySnapshot?: unknown }) | { discoverySnapshot: unknown }
    export interface McpAuthorization {
      state: string
      authorizationUrl: string
      discovery: Record<string, unknown>
      expiresAt: number // Unix timestamp in seconds
      grantType?: 'authorization_code' | 'client_credentials'
      redirectUri?: string
    }

    // ----------------------------------------------------------------------
    // Quota Types
    // ----------------------------------------------------------------------
    export type QuotaResourceData = Record<string, unknown>
    export type QuotaUserIds = string[]

    // ----------------------------------------------------------------------
    // Kanban Types
    // ----------------------------------------------------------------------
    export type KanbanBlockReasonKind = 'NEEDS_INPUT' | 'CAPABILITY' | 'DEPENDENCY' | 'TRANSIENT'

    export interface KanbanAssetSummary {
      id: string
      type?: string
      name?: string
      description?: string
    }

    export interface KanbanEventPayload {
      summary?: string
      blockReason?: string
      blockKind?: KanbanBlockReasonKind
      assets?: KanbanAssetSummary[]
      reason?: string
      [key: string]: unknown
    }

    export interface KanbanCommentAttachment {
      id: string
      name: string
      key: string
      sizeByte: number
      contentType?: string | null
      proxyType?: 'image' | 'video' | 'audio' | 'pdf' | '3d' | null
    }
    export type KanbanCommentAttachmentList = KanbanCommentAttachment[]

    // ----------------------------------------------------------------------
    // Better Auth OAuth
    // ----------------------------------------------------------------------
    export type OauthMetadata = Record<string, unknown>
    export type OauthCustomClaims = Record<string, unknown>
    export type OauthConfirmation = Record<string, unknown>
  }
}
