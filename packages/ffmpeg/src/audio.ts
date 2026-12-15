import { runFfmpeg } from './process'

export async function extractAudio(
  inputFile: string,
  outputFile: string,
  bitrate: string,
): Promise<void> {
  const args = ['-i', inputFile, '-vn', '-acodec', 'libmp3lame', '-b:a', bitrate, outputFile]
  await runFfmpeg(['-y', '-loglevel', 'warning', ...args])
}

export async function transcodeAudio(params: {
  inputFile: string
  outputFile: string
  bitrate?: string
  threads?: number
  signal?: AbortSignal
  audioStreamIndex?: number
}): Promise<void> {
  const bitrate = params.bitrate || '128k'
  const aMap = params.audioStreamIndex !== undefined ? `0:${params.audioStreamIndex}` : '0:a:0?'
  const args = [
    '-i',
    params.inputFile,
    '-vn',
    '-map',
    aMap,
    '-c:a',
    'aac',
    '-b:a',
    bitrate,
    '-ac',
    '2',
  ]
  if (params.threads && params.threads > 0) {
    args.push('-threads', params.threads.toString())
  }
  args.push(params.outputFile)
  if (params.signal) {
    await runFfmpeg(['-y', '-loglevel', 'warning', ...args], {
      signal: params.signal,
    })
  } else {
    await runFfmpeg(['-y', '-loglevel', 'warning', ...args])
  }
}
