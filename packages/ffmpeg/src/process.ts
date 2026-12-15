import * as fs from 'fs'
import * as path from 'path'
import { execFile, type ExecFileOptions } from 'child_process'
import { promisify } from 'util'

const execute = promisify(execFile)
type Options = Pick<ExecFileOptions, 'timeout' | 'maxBuffer' | 'signal' | 'killSignal'>

export function runFfmpeg(args: string[], options?: Options) {
  return options ? execute('ffmpeg', args, options) : execute('ffmpeg', args)
}

export function runFfprobe(args: string[], options?: Options) {
  return options ? execute('ffprobe', args, options) : execute('ffprobe', args)
}

/**
 * A GPU-decode attempt whose output stops growing for this long is killed and
 * retried with software decode, since some driver failures hang ffmpeg instead
 * of exiting. Override with SHUMAI_HW_DECODE_STALL_TIMEOUT (seconds).
 */
export function getHwDecodeStallTimeoutMs(): number {
  const seconds = parseFloat(process.env.SHUMAI_HW_DECODE_STALL_TIMEOUT ?? '')
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 120_000
}

function getPathSize(target: string): number {
  try {
    const stat = fs.statSync(target)
    if (!stat.isDirectory()) {
      return stat.size
    }
    return fs
      .readdirSync(target)
      .reduce((total, entry) => total + getPathSize(path.join(target, entry)), 0)
  } catch {
    return 0
  }
}

/**
 * Runs ffmpeg. With `stallWatchPath`, ffmpeg is killed (SIGKILL; hung VAAPI
 * processes have been seen to ignore SIGTERM) if that output file/directory
 * stops growing for {@link getHwDecodeStallTimeoutMs}, and the call rejects
 * with a regular error so the caller can fall back.
 */
export async function runVideoEncode(
  args: string[],
  options: { signal?: AbortSignal; stallWatchPath?: string } = {},
): Promise<void> {
  const ffmpegArgs = ['-y', '-loglevel', 'warning', ...args]

  if (!options.stallWatchPath) {
    if (options.signal) {
      await runFfmpeg(ffmpegArgs, { signal: options.signal, killSignal: 'SIGKILL' })
    } else {
      await runFfmpeg(ffmpegArgs)
    }
    return
  }

  const stallTimeoutMs = getHwDecodeStallTimeoutMs()
  const stall = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, stall.signal]) : stall.signal
  const watchPath = options.stallWatchPath
  let lastSize = -1
  let lastProgressAt = Date.now()
  const timer = setInterval(
    () => {
      const size = getPathSize(watchPath)
      if (size !== lastSize) {
        lastSize = size
        lastProgressAt = Date.now()
      } else if (Date.now() - lastProgressAt >= stallTimeoutMs) {
        stall.abort()
      }
    },
    Math.min(5000, stallTimeoutMs),
  )
  timer.unref?.()

  try {
    await runFfmpeg(ffmpegArgs, { signal, killSignal: 'SIGKILL' })
  } catch (err) {
    if (stall.signal.aborted && !options.signal?.aborted) {
      throw new Error(
        `ffmpeg made no progress for ${Math.round(stallTimeoutMs / 1000)}s and was killed`,
        { cause: err },
      )
    }
    throw err
  } finally {
    clearInterval(timer)
  }
}
