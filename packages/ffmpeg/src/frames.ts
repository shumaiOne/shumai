import * as fs from 'fs'
import * as path from 'path'
import { runFfmpeg } from './process'
import { buildSdrToneMapFilterChain } from './filters'
import type { GeneratePosterOptions, HdrType } from './types'

export class VideoFrames {
  constructor(private readonly getAvailableFilters: () => Promise<Set<string>>) {}
  async generatePoster(
    inputFile: string,
    outputPoster: string,
    options: GeneratePosterOptions = {},
  ): Promise<void> {
    const { isHdr, hdrType, colorTransfer, signal } = options
    if (signal?.aborted) {
      throw new Error('Poster generation cancelled')
    }

    const isRemote = inputFile.startsWith('http://') || inputFile.startsWith('https://')
    let pathname = inputFile
    if (isRemote) {
      try {
        pathname = new URL(inputFile).pathname
      } catch {
        pathname = inputFile.split('?')[0].split('#')[0]
      }
    }
    const ext = path.extname(pathname).toLowerCase()
    const isMpegTs = ext === '.ts' || ext === '.m2ts' || ext === '.mts'

    const filters: string[] = [
      'fps=12:start_time=0:eof_action=pass:round=down',
      'thumbnail=12',
      String.raw`select=gt(scene\,0.1)-eq(prev_selected_n\,n)+isnan(prev_selected_n)+gt(n\,20)`,
      'trim=end_frame=2',
      'reverse',
    ]

    if (isHdr) {
      const availableFilters = await this.getAvailableFilters()
      const tonemap = buildSdrToneMapFilterChain({
        hdrType,
        colorTransfer,
        availableFilters,
      })
      filters.push(tonemap)
    }

    filters.push('scale=-2:300:force_original_aspect_ratio=decrease')

    const vMap = options.streamIndex !== undefined ? `0:${options.streamIndex}` : '0:V:0'

    const args = [
      ...(isRemote
        ? ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5']
        : []),
      ...(isMpegTs ? [] : ['-skip_frame', 'nointra']),
      '-i',
      inputFile,
      '-map',
      vMap,
      '-vf',
      filters.join(','),
      '-fps_mode',
      'vfr',
      '-frames:v',
      '1',
      '-update',
      '1',
      '-c:v',
      'libwebp',
      '-q:v',
      '75',
      outputPoster,
    ]

    await runFfmpeg(['-y', '-loglevel', 'warning', ...args], signal ? { signal } : undefined)
  }

  async generateSpriteSinglePass(
    inputFile: string,
    outputSprite: string,
    duration: number,
    signal?: AbortSignal,
    hdrOptions?: { isHdr?: boolean; hdrType?: HdrType; colorTransfer?: string },
    streamIndex?: number,
  ): Promise<void> {
    const spriteFps = 100 / duration
    let filterComplex: string
    const vPad = streamIndex !== undefined ? `0:${streamIndex}` : '0:V'

    if (hdrOptions?.isHdr) {
      const availableFilters = await this.getAvailableFilters()
      const tonemap = buildSdrToneMapFilterChain({
        hdrType: hdrOptions.hdrType,
        colorTransfer: hdrOptions.colorTransfer,
        availableFilters,
      })
      filterComplex = `[${vPad}]${tonemap},fps=${spriteFps},scale=w=300:h=-2,tile=10x10[sprite_out]`
    } else {
      filterComplex = `[${vPad}]fps=${spriteFps},scale=w=300:h=-2,tile=10x10[sprite_out]`
    }

    const args = [
      '-i',
      inputFile,
      '-filter_complex',
      filterComplex,
      '-map',
      '[sprite_out]',
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-q:v',
      '75',
      outputSprite,
    ]
    await runFfmpeg(['-y', '-loglevel', 'warning', ...args], signal ? { signal } : undefined)
  }

  async extractSpriteTiles(
    inputFile: string,
    tmpDir: string,
    duration: number,
    signal?: AbortSignal,
    hdrOptions?: { isHdr?: boolean; hdrType?: HdrType; colorTransfer?: string },
    streamIndex?: number,
  ): Promise<string[]> {
    if (signal?.aborted) {
      throw new Error('Sprite generation cancelled')
    }

    let tonemapFilterChain = ''
    if (hdrOptions?.isHdr) {
      const availableFilters = await this.getAvailableFilters()
      tonemapFilterChain = buildSdrToneMapFilterChain({
        hdrType: hdrOptions.hdrType,
        colorTransfer: hdrOptions.colorTransfer,
        availableFilters,
      })
    }

    // Extract 100 frames across duration using 4-worker concurrency pool
    const numFrames = 100
    const timestamps = Array.from({ length: numFrames }, (_, i) => {
      const rawTs = (i / (numFrames - 1)) * duration
      return Math.min(rawTs, Math.max(0, duration - 0.1))
    })

    // For sprite tiles: scale to width 300 first, then apply HDR tonemapping if needed
    const vfSprite = tonemapFilterChain ? `scale=300:-2,${tonemapFilterChain}` : 'scale=300:-2'

    const concurrency = 4
    const frameFiles: string[] = new Array(numFrames).fill('')
    let nextIdx = 0

    const worker = async () => {
      while (true) {
        if (signal?.aborted) {
          throw new Error('Sprite generation cancelled')
        }
        const idx = nextIdx++
        if (idx >= timestamps.length) break

        const ts = timestamps[idx]
        const framePath = path.join(tmpDir, `frame_${idx.toString().padStart(3, '0')}.webp`)
        const vMap = streamIndex !== undefined ? `0:${streamIndex}` : '0:V:0'
        const args = [
          '-ss',
          ts.toFixed(3),
          '-i',
          inputFile,
          '-map',
          vMap,
          '-vframes',
          '1',
          '-vf',
          vfSprite,
          '-c:v',
          'libwebp',
          '-q:v',
          '75',
          framePath,
        ]

        try {
          await runFfmpeg(['-y', '-loglevel', 'warning', ...args], signal ? { signal } : undefined)
          if (fs.existsSync(framePath) && fs.statSync(framePath).size > 0) {
            frameFiles[idx] = framePath
          }
        } catch (err) {
          if (signal?.aborted) throw err
          // If frame extraction fails, keep empty for resilient fallback
        }
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()))

    // Resilient fallback: ensure all 100 frames exist by filling any failed frame with adjacent frame
    let lastValid = frameFiles.find((f) => f && fs.existsSync(f))
    if (!lastValid) {
      throw new Error(`Failed to extract any frames from ${inputFile}`)
    }
    for (let i = 0; i < numFrames; i++) {
      if (!frameFiles[i] || !fs.existsSync(frameFiles[i])) {
        const fallbackFile = path.join(tmpDir, `frame_${i.toString().padStart(3, '0')}.webp`)
        fs.copyFileSync(lastValid, fallbackFile)
        frameFiles[i] = fallbackFile
      } else {
        lastValid = frameFiles[i]
      }
    }

    return frameFiles
  }

  async generate3dSprite(
    inputFile: string,
    outputSprite: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (signal?.aborted) {
      throw new Error('Sprite generation cancelled')
    }
    const spriteFps = 100 / 4
    const filterComplex = `[0:v]fps=${spriteFps},scale=w=300:h=-2,tile=10x10[sprite_out]`
    const args = [
      '-i',
      inputFile,
      '-filter_complex',
      filterComplex,
      '-map',
      '[sprite_out]',
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-q:v',
      '75',
      outputSprite,
    ]
    await runFfmpeg(['-y', '-loglevel', 'warning', ...args], signal ? { signal } : undefined)
  }

  async generate3dViews(
    inputFile: string,
    outputViews: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (signal?.aborted) {
      throw new Error('3D views generation cancelled')
    }
    const filterComplex = `[0:v]select='eq(n\\,0)+eq(n\\,6)+eq(n\\,12)+eq(n\\,18)',scale=1440:1440,tile=2x2[views_out]`
    const args = [
      '-i',
      inputFile,
      '-filter_complex',
      filterComplex,
      '-map',
      '[views_out]',
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-q:v',
      '85',
      outputViews,
    ]
    await runFfmpeg(['-y', '-loglevel', 'warning', ...args], signal ? { signal } : undefined)
  }
}

export async function extractFrame(
  inputFile: string,
  outputFile: string,
  t: number,
  frameHeight: number,
  vMap: string,
) {
  const isRemote = inputFile.startsWith('http://') || inputFile.startsWith('https://')

  const args = [
    ...(isRemote
      ? ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5']
      : []),
    '-ss',
    t.toFixed(4),
    '-i',
    inputFile,
    '-map',
    vMap,
    '-vframes',
    '1',
    '-vf',
    `scale=-2:${frameHeight}`,
    '-c:v',
    'libwebp',
    '-q:v',
    '80',
    outputFile,
  ]
  await runFfmpeg(['-y', '-loglevel', 'warning', ...args])
}
