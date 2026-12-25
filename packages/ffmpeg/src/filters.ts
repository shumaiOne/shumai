import type { HdrType, TranscodeVideoParams } from './types'
import {
  type HardwareDecodeConfig,
  buildQsvDeviceInitArgs,
  resolveHwDecodeInputArgs,
} from './hardware'

export function buildSdrToneMapFilterChain(options: {
  hdrType?: HdrType
  availableFilters?: Set<string>
  colorTransfer?: string
  outputRange?: 'full' | 'limited'
}): string {
  if (options.availableFilters) {
    if (!options.availableFilters.has('zscale') || !options.availableFilters.has('tonemap')) {
      throw new Error('zscale and tonemap filters are required for HDR tone mapping')
    }
  }

  const tin =
    options.hdrType === 'hlg' || options.colorTransfer === 'arib-std-b67'
      ? 'arib-std-b67'
      : 'smpte2084'
  return `setparams=color_primaries=bt2020:color_trc=${tin}:colorspace=bt2020nc,zscale=tin=${tin}:pin=bt2020:min=bt2020nc:t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0:peak=100,zscale=t=bt709:m=bt709:out_range=${options.outputRange ?? 'full'},format=yuv420p`
}

/**
 * Inputs, video filter graph and `-map [vout]`, shared by the MP4 and HLS
 * paths: GPU decode + GPU scale when `hwDecodeConfig` is set, otherwise
 * software decode + scale (+ upload for VAAPI encode).
 */
export function buildVideoInputArgs(
  params: Pick<
    TranscodeVideoParams,
    | 'inputFile'
    | 'overlayFile'
    | 'streamIndex'
    | 'width'
    | 'height'
    | 'toneMapToSdr'
    | 'hdr'
    | 'sourceHdrType'
    | 'sourceColorTransfer'
    | 'codec'
  >,
  options: {
    isVaapi: boolean
    isQsv: boolean
    isHevc: boolean
    driDevice?: string
    hwDecodeConfig?: HardwareDecodeConfig
    frameRate?: number | string
  },
): string[] {
  const { isVaapi, isQsv, isHevc, driDevice, hwDecodeConfig, frameRate } = options
  const args: string[] = []

  if (isVaapi && driDevice) {
    args.push('-init_hw_device', `vaapi=accel:${driDevice}`, '-filter_hw_device', 'accel')
  } else if (isQsv && !hwDecodeConfig) {
    args.push(...buildQsvDeviceInitArgs(driDevice))
  }
  if (hwDecodeConfig) {
    args.push(...resolveHwDecodeInputArgs(hwDecodeConfig, driDevice))
  }

  args.push('-i', params.inputFile)
  const baseScale = hwDecodeConfig
    ? hwDecodeConfig.scaleFilter(params.width, params.height)
    : `scale=w=${params.width}:h=${params.height}:force_original_aspect_ratio=decrease,scale=w='trunc(iw/2)*2':h='trunc(ih/2)*2'`

  const vPad = params.streamIndex !== undefined ? `0:${params.streamIndex}` : '0:V'
  const toneMap = params.toneMapToSdr
    ? ',' +
      buildSdrToneMapFilterChain({
        hdrType: params.sourceHdrType,
        colorTransfer: params.sourceColorTransfer,
        outputRange: 'limited',
      }) +
      ',setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709' +
      ',sidedata=mode=delete:type=MASTERING_DISPLAY_METADATA' +
      ',sidedata=mode=delete:type=CONTENT_LIGHT_LEVEL' +
      ',sidedata=mode=delete:type=DYNAMIC_HDR_PLUS' +
      ',sidedata=mode=delete:type=DOVI_RPU_BUFFER' +
      ',sidedata=mode=delete:type=DOVI_METADATA'
    : ''

  const hdrTag =
    params.hdr && !params.toneMapToSdr && !hwDecodeConfig
      ? `,setparams=color_primaries=bt2020:color_trc=${
          params.sourceHdrType === 'hlg' || params.sourceColorTransfer === 'arib-std-b67'
            ? 'arib-std-b67'
            : 'smpte2084'
        }:colorspace=bt2020nc`
      : ''

  let filterComplex: string
  if (params.overlayFile) {
    args.push('-i', params.overlayFile)
    const overlayFormat = params.codec === 'hevc' ? ':format=yuv420p10' : ''
    filterComplex = `[${vPad}]scale=${params.width}:${params.height}${toneMap}[vscaled];[vscaled][1:v]overlay=0:0${overlayFormat}${hdrTag}`
  } else {
    filterComplex = `[${vPad}]${baseScale}${toneMap}${hdrTag}`
  }

  if (frameRate) {
    filterComplex += `,fps=${frameRate}`
  }
  if (isVaapi && !hwDecodeConfig) {
    filterComplex += isHevc
      ? ',format=p010,hwupload=extra_hw_frames=64'
      : ',format=nv12,hwupload=extra_hw_frames=64'
  }
  filterComplex += '[vout]'

  args.push('-filter_complex', filterComplex, '-map', '[vout]')
  if (hwDecodeConfig) {
    args.push(...hwDecodeConfig.outputArgs)
  }
  return args
}
