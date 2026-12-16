import * as fs from 'fs'
import * as path from 'path'
import type {
  TranscodeVideoParams,
  TranscodeHlsRenditionParams,
  VideoOutput,
  EncoderConfig,
  MediaLogger,
} from './types'
import {
  HardwareCapabilities,
  isHevcEncoder,
  isSoftwareEncoder,
  isVaapiEncoder,
  isQsvEncoder,
  HW_DECODE_CONFIGS,
  isHwDecodeEnabled,
} from './hardware'
import { buildEncoderArgs, H264_ENCODER_CONFIGS, HEVC_ENCODER_CONFIGS } from './encoders'
import { MediaProbe, normalizeRotation } from './probe'
import { buildVideoInputArgs } from './filters'
import { runVideoEncode } from './process'
import type { BitrateBudget } from './bitrate'

const rec709OutputArgs = [
  '-color_primaries',
  'bt709',
  '-color_trc',
  'bt709',
  '-colorspace',
  'bt709',
  '-color_range',
  'tv',
]

function frameRate(value: number | string | undefined) {
  if (typeof value === 'number') return value
  if (!value) return 0
  const parts = value.split('/')
  return parts.length === 2 ? parseFloat(parts[0]) / parseFloat(parts[1]) : parseFloat(value)
}

export class VideoTranscoder extends HardwareCapabilities {
  private readonly probe = new MediaProbe(this.logger)
  getVideoRotation = this.probe.getVideoRotation.bind(this.probe)
  getVideoInfo = this.probe.getVideoInfo.bind(this.probe)
  inspectMp4Proxy = this.probe.inspectMp4Proxy.bind(this.probe)
  getAudioInfo = this.probe.getAudioInfo.bind(this.probe)
  constructor(
    logger: MediaLogger,
    private readonly budget: BitrateBudget,
  ) {
    super(logger)
  }

  private isAbortError(err: unknown, signal?: AbortSignal): boolean {
    if (signal?.aborted) return true
    if (err && typeof err === 'object') {
      const r = err as Record<string, unknown>
      if (r.name === 'AbortError' || r.code === 'ABORT_ERR') return true
      const msg = typeof r.message === 'string' ? r.message.toLowerCase() : ''
      if (msg.includes('abort')) return true
    }
    return false
  }

  transcodeVideo(params: TranscodeVideoParams) {
    return this.transcode(params)
  }

  transcodeHlsRendition(params: TranscodeHlsRenditionParams) {
    return this.transcode(params)
  }

  private async transcode(params: VideoOutput) {
    const isHevc = params.codec === 'hevc'
    const encoder = isHevc
      ? await this.selectHevcEncoder(params.hardwareAcceleration)
      : await this.selectH264Encoder(params.hardwareAcceleration)
    const softwareFallback = isHevc ? HEVC_ENCODER_CONFIGS.libx265 : H264_ENCODER_CONFIGS.libx264

    const hls = 'outputDir' in params
    const output = hls ? { outputDir: params.outputDir } : { outputFile: params.outputFile }
    const attempts = []
    if (await this.canUseHwDecode(params, encoder)) attempts.push({ encoder, hwDecode: true })
    attempts.push({ encoder, hwDecode: false })
    if (!isSoftwareEncoder(encoder.name))
      attempts.push({ encoder: softwareFallback, hwDecode: false })
    for (const attempt of attempts) {
      try {
        await this.encode(params, attempt.encoder, attempt.hwDecode)
        return
      } catch (err) {
        if (this.isAbortError(err, params.signal) || isSoftwareEncoder(attempt.encoder.name))
          throw err
        this.logger.warn(
          {
            err,
            encoder: encoder.name,
            inputFile: params.inputFile,
            ...output,
            width: params.width,
            height: params.height,
          },
          attempt.hwDecode
            ? `Hardware decode failed${hls ? ' for HLS' : ''}; retrying with software decode and hardware encode`
            : `Hardware ${hls ? 'HLS' : 'video'} transcoding failed; falling back to software transcode (${softwareFallback.name})`,
        )
        if (hls) this.removeDirIfExists(params.outputDir)
        else this.removeFileIfExists(params.outputFile)
      }
    }
  }

  /**
   * GPU decode + scale is attempted only for plain proxies: watermark overlays,
   * HDR sources and rotated sources keep the software decode path. (ffmpeg
   * cannot auto-insert its rotation filter on GPU frames, so a rotated phone
   * clip would otherwise come out sideways rather than fail.) Sources the GPU
   * cannot decode (e.g. HEVC/10-bit on older Intel iGPUs) fail fast and are
   * retried with software decode by the caller.
   */
  private async canUseHwDecode(
    params: Pick<
      TranscodeVideoParams,
      | 'inputFile'
      | 'streamIndex'
      | 'overlayFile'
      | 'sourceIsHdr'
      | 'sourceHdrType'
      | 'sourceRotation'
      | 'toneMapToSdr'
    >,
    encoder: EncoderConfig,
  ): Promise<boolean> {
    if (!HW_DECODE_CONFIGS[encoder.name] || !isHwDecodeEnabled()) {
      return false
    }
    if (params.overlayFile || params.toneMapToSdr) {
      return false
    }
    const isSourceHdr =
      params.sourceIsHdr ||
      params.sourceHdrType === 'pq' ||
      params.sourceHdrType === 'hlg' ||
      params.sourceHdrType === 'dovi_p5'
    if (isSourceHdr) {
      return false
    }
    if (isVaapiEncoder(encoder.name) && !this.getDriDevice()) {
      return false
    }
    if (isQsvEncoder(encoder.name) && process.platform === 'linux' && !this.getDriDevice()) {
      return false
    }
    const rotation =
      params.sourceRotation !== undefined
        ? normalizeRotation(params.sourceRotation)
        : await this.getVideoRotation(params.inputFile, params.streamIndex)
    return rotation === 0
  }

  private removeFileIfExists(filePath: string): void {
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath)
      } catch {
        // ignore unlink errors
      }
    }
  }

  private removeDirIfExists(dirPath: string): void {
    if (fs.existsSync(dirPath)) {
      try {
        fs.rmSync(dirPath, { recursive: true, force: true })
      } catch {
        // ignore unlink errors
      }
    }
  }

  private async encode(params: VideoOutput, encoder: EncoderConfig, decode: boolean) {
    const hls = 'outputDir' in params
    if (hls) fs.mkdirSync(params.outputDir, { recursive: true })
    const isSourceHdr =
      params.sourceIsHdr ||
      params.sourceHdrType === 'pq' ||
      params.sourceHdrType === 'hlg' ||
      params.sourceHdrType === 'dovi_p5'
    const isHdrOutput = Boolean(params.hdr)

    const isHevc = isHevcEncoder(encoder.name)
    const isVaapi = isVaapiEncoder(encoder.name)
    const isQsv = isQsvEncoder(encoder.name)
    const driDevice = this.getDriDevice() ?? (isVaapi ? '/dev/dri/renderD128' : undefined)
    const hwDecodeConfig = decode ? HW_DECODE_CONFIGS[encoder.name] : undefined
    const hwDecode = Boolean(hwDecodeConfig)

    const segmentDuration = hls ? params.segmentDuration || 4 : 1
    const fps = frameRate(params.frameRate)
    const calculatedFps = Number.isFinite(fps) && fps > 0 ? fps : hls ? 30 : 0
    const gopSize = Math.max(1, Math.round(calculatedFps * segmentDuration))
    const outputRate = hls ? calculatedFps : params.frameRate
    if (hls) {
      this.logger.info(
        {
          encoder: encoder.name,
          hardwareAcceleration: params.hardwareAcceleration ?? 'off',
          inputFile: params.inputFile,
          outputDir: params.outputDir,
          width: params.width,
          height: params.height,
          segmentDuration,
          gopSize,
          hwDecode,
        },
        'Starting HLS rendition transcoding',
      )
    } else {
      this.logger.info(
        {
          encoder: encoder.name,
          hardwareAcceleration: params.hardwareAcceleration ?? 'off',
          inputFile: params.inputFile,
          outputFile: params.outputFile,
          vaapiDevice: isVaapi ? driDevice : undefined,
          driDevice,
          hwDecode,
        },
        'Starting video transcoding',
      )
    }
    const args = buildVideoInputArgs(params, {
      isVaapi,
      isQsv,
      isHevc,
      driDevice,
      hwDecodeConfig,
      frameRate: outputRate,
    })

    if (!hls && calculatedFps)
      args.push(
        '-r',
        String(calculatedFps),
        '-g',
        String(gopSize),
        '-force_key_frames',
        'expr:gte(t,n_forced*1)',
      )
    if (!params.disableAudio) {
      const aMap = params.audioStreamIndex !== undefined ? `0:${params.audioStreamIndex}` : '0:a:0?'
      args.push('-map', aMap)
    }

    args.push(...buildEncoderArgs(encoder, params, this.budget, outputRate))
    if (encoder.name !== 'libx265' && !hwDecode && !isVaapi) {
      args.push('-pix_fmt', isHevc ? 'p010le' : 'yuv420p')
    }

    if (isHevc) {
      args.push('-tag:v', 'hvc1')
    }

    if (params.toneMapToSdr) {
      args.push(...rec709OutputArgs)
    } else if (isSourceHdr && isHdrOutput) {
      const isHlg = params.sourceHdrType === 'hlg' || params.sourceColorTransfer === 'arib-std-b67'
      const trc = isHlg ? 'arib-std-b67' : 'smpte2084'
      args.push('-color_primaries', 'bt2020', '-color_trc', trc, '-colorspace', 'bt2020nc')
      if (encoder.name === 'libx264') {
        args.push('-x264-params', `colorprim=bt2020:transfer=${trc}:colormatrix=bt2020nc`)
      }
    }
    if (hls) {
      args.push(
        '-r',
        calculatedFps.toString(),
        '-g',
        gopSize.toString(),
        '-keyint_min',
        gopSize.toString(),
        '-sc_threshold',
        '0',
        '-flags',
        '+cgop',
        '-force_key_frames',
        `expr:gte(t,n_forced*${segmentDuration})`,
      )
    }
    if (!params.disableAudio) {
      args.push('-c:a', 'aac', '-b:a', '128k')
    }

    if (params.threads && params.threads > 0) {
      args.push('-threads', params.threads.toString())
    }

    if (hls) {
      const initFilename = 'init.mp4'
      const segmentPattern = path.join(params.outputDir, 'segment_%03d.m4s')
      const playlistFile = path.join(params.outputDir, 'index.m3u8')

      args.push(
        '-f',
        'hls',
        '-hls_time',
        segmentDuration.toString(),
        '-hls_playlist_type',
        'vod',
        '-hls_segment_type',
        'fmp4',
        '-hls_fmp4_init_filename',
        initFilename,
        '-hls_segment_filename',
        segmentPattern,
        '-max_muxing_queue_size',
        '1024',
        playlistFile,
      )
    } else {
      args.push('-movflags', '+faststart', '-max_muxing_queue_size', '1024', params.outputFile)
    }
    await this.executeEncode(args, {
      signal: params.signal,
      stallWatchPath: hwDecode ? (hls ? params.outputDir : params.outputFile) : undefined,
    })
  }

  protected executeEncode(args: string[], options: Parameters<typeof runVideoEncode>[1]) {
    return runVideoEncode(args, options)
  }
}
