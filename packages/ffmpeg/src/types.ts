import type { ProxyProfile } from './encoders/profiles'

export type VideoProxyCodec = 'h264' | 'hevc'
export interface Hdr10Metadata {
  masterDisplay?: string
  maxCll?: string
}

export interface MediaLogger {
  debug(fields: Record<string, unknown>, message: string): void
  info(fields: Record<string, unknown>, message: string): void
  warn(fields: Record<string, unknown>, message: string): void
}

export type HdrType = 'pq' | 'hlg' | 'dovi_p5' | 'dovi_p8' | 'sdr'

export interface GeneratePosterOptions {
  isHdr?: boolean
  hdrType?: HdrType
  colorTransfer?: string
  signal?: AbortSignal
  streamIndex?: number
}

export interface MediaMetadata {
  originalWidth: number
  originalHeight: number
  duration: number
  bitRate: number
  videoBitRate?: number
  videoBitDepth?: number
  pixelFormat?: string
  hdr10Metadata?: Hdr10Metadata
  frameRate: number
  totalFrames: number
  startTimecode?: string
  hasAudio: boolean
  videoCodec?: string
  audioCodec?: string
  audioChannels?: number
  audioSampleRate?: number
  audioBitDepth?: number
  mimeType: string
  colorTransfer?: string
  colorPrimaries?: string
  colorSpace?: string
  colorRange?: string
  isHdr?: boolean
  hdrType?: HdrType
  dvProfile?: number
  dvCompatibilityId?: number
  rotation?: number
  videoStreamIndex?: number
  audioStreamIndex?: number
}

export interface Mp4ProxyInfo {
  width: number
  height: number
  codecString: string
  bitrate?: number
  bitDepth?: number
  pixelFormat?: string
  colorPrimaries?: string
  colorTransfer?: string
  colorSpace?: string
  colorRange?: string
}

export interface EncoderTuning {
  detail?: 'grain' | 'dark'
  rateScale?: number
  rateOverrides?: Readonly<Partial<Record<number, number>>>
  cq?: number
  crf?: number
  bufsize?: string
}

export interface VideoEncodingOptions {
  profile?: ProxyProfile
  tuning?: EncoderTuning
  codec?: VideoProxyCodec
  toneMapToSdr?: boolean
  hdr10Metadata?: Hdr10Metadata
  inputFile: string
  width: number
  height: number
  frameRate?: number | string
  disableAudio?: boolean
  overlayFile?: string
  hardwareAcceleration?: 'off' | 'auto'
  videoBitrate?: string
  /** Budget hint for encodes that preserve source timing without an fps filter. */
  sourceFrameRate?: number
  sourceVideoBitrate?: number
  threads?: number
  signal?: AbortSignal
  hdr?: boolean
  sourceIsHdr?: boolean
  sourceHdrType?: HdrType
  sourceColorTransfer?: string
  sourceColorPrimaries?: string
  sourceColorSpace?: string
  /** Source rotation in degrees from MediaMetadata; probed when omitted. */
  sourceRotation?: number
  streamIndex?: number
  audioStreamIndex?: number
}

export interface TranscodeVideoParams extends VideoEncodingOptions {
  outputFile: string
}

export interface TranscodeHlsRenditionParams extends VideoEncodingOptions {
  outputDir: string
  segmentDuration?: number
}

export type VideoOutput = TranscodeVideoParams | TranscodeHlsRenditionParams
export interface EncoderConfig {
  name: string
  presetArgs: string[]
  outputArgs: (context: {
    params: VideoOutput
    hls: boolean
    kbps: number
    target: number
    limits: string[]
    rate: string[]
  }) => string[]
}
