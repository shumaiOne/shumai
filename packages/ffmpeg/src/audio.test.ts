import { describe, it, expect } from 'vitest'
import { execFile, mockExec } from './test-utils'
import { extractAudio, transcodeAudio } from './audio'

const input = { inputFile: 'input.wav', outputFile: 'output.mp4' }

describe('transcodeAudio', () => {
  it.each([
    { name: 'default threads', threads: undefined, extra: [] },
    { name: 'zero threads', threads: 0, extra: [] },
    { name: 'four threads', threads: 4, extra: ['-threads', '4'] },
  ])('encodes stereo AAC with $name', async ({ threads, extra }) => {
    await transcodeAudio({ ...input, bitrate: '128k', threads })
    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'warning',
        '-i',
        'input.wav',
        '-vn',
        '-map',
        '0:a:0?',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ac',
        '2',
        ...extra,
        'output.mp4',
      ],
      expect.any(Function),
    )
  })

  it('maps a selected stream and forwards cancellation and the default bitrate', async () => {
    const { signal } = new AbortController()
    await transcodeAudio({ ...input, audioStreamIndex: 3, signal })
    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      expect.arrayContaining(['-map', '0:3', '-b:a', '128k']),
      { signal },
      expect.any(Function),
    )
  })
})

it('extracts an MP3 at the requested bitrate without video', async () => {
  await extractAudio('source.mov', 'sound.mp3', '192k')
  expect(execFile.mock.calls[0][1]).toEqual([
    '-y',
    '-loglevel',
    'warning',
    '-i',
    'source.mov',
    '-vn',
    '-acodec',
    'libmp3lame',
    '-b:a',
    '192k',
    'sound.mp3',
  ])
})

it.each([
  { name: 'MP3 extraction', run: () => extractAudio('source.mov', 'sound.mp3', '192k') },
  { name: 'AAC encoding', run: () => transcodeAudio(input) },
])('propagates $name failures', async ({ run }) => {
  const failure = new Error('No audio stream')
  mockExec((_file, _args, done) => done(failure))
  await expect(run()).rejects.toBe(failure)
})
