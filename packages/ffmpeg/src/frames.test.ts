import { describe, it, expect, beforeEach } from 'vitest'
import { execFile, mockExec, temporaryDirectory } from './test-utils'
import { VideoFrames, extractFrame } from './frames'
import * as path from 'path'
import * as fs from 'fs'

const frames = new VideoFrames(async () => new Set(['zscale', 'tonemap']))
let tempDir: string
beforeEach(() => {
  tempDir = temporaryDirectory()
})

describe('generatePoster', () => {
  it('generatePoster uses explicit streamIndex in mapping', async () => {
    await frames.generatePoster('input.mp4', 'poster.webp', { streamIndex: 3 })
    const executedArgs = execFile.mock.calls[0][1]
    const mapIdx = executedArgs.indexOf('-map')
    expect(mapIdx).toBeGreaterThan(-1)
    expect(executedArgs[mapIdx + 1]).toBe('0:3')
  })

  it('generates poster with fast intra skipping and intelligent filter graph', async () => {
    const inputPath = path.join(tempDir, 'sample.mp4')
    const outputPath = path.join(tempDir, 'poster.webp')
    await frames.generatePoster(inputPath, outputPath)
    const executedArgs = execFile.mock.calls[0][1]
    expect(executedArgs).toContain('-skip_frame')
    expect(executedArgs).toContain('nointra')
    expect(executedArgs).toContain('-frames:v')
    expect(executedArgs).toContain('1')
    expect(executedArgs).toContain('-update')
    expect(executedArgs).toContain('1')
    expect(executedArgs).toContain('-c:v')
    expect(executedArgs).toContain('libwebp')

    const vfIndex = executedArgs.indexOf('-vf')
    expect(vfIndex).toBeGreaterThan(-1)
    const vf = executedArgs[vfIndex + 1]
    expect(vf).toContain('fps=12:start_time=0:eof_action=pass:round=down')
    expect(vf).toContain('thumbnail=12')
    expect(vf).toContain(
      'select=gt(scene\\,0.1)-eq(prev_selected_n\\,n)+isnan(prev_selected_n)+gt(n\\,20)',
    )
    expect(vf).toContain('trim=end_frame=2')
    expect(vf).toContain('reverse')
    expect(vf).toContain('scale=-2:300:force_original_aspect_ratio=decrease')
  })

  it('omits -skip_frame nointra for MPEG-TS files (.ts / .m2ts / .mts)', async () => {
    const inputPath = path.join(tempDir, 'stream.m2ts')
    const outputPath = path.join(tempDir, 'poster.webp')
    await frames.generatePoster(inputPath, outputPath)
    const executedArgs = execFile.mock.calls[0][1]
    expect(executedArgs).not.toContain('-skip_frame')
    expect(executedArgs).not.toContain('nointra')
    expect(executedArgs).toContain('-i')
    expect(executedArgs).toContain(inputPath)
  })

  it('omits -skip_frame nointra for signed remote MPEG-TS URLs with query parameters', async () => {
    const signedUrl =
      'https://storage.example.com/videos/stream.ts?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abcdef123'
    const outputPath = path.join(tempDir, 'poster.webp')
    await frames.generatePoster(signedUrl, outputPath)
    const executedArgs = execFile.mock.calls[0][1]
    expect(executedArgs).not.toContain('-skip_frame')
    expect(executedArgs).not.toContain('nointra')
    expect(executedArgs).toContain('-reconnect')
    expect(executedArgs).toContain('-i')
    expect(executedArgs).toContain(signedUrl)
  })

  it('adds reconnect options for remote input sources', async () => {
    const inputUrl = 'https://example.com/video.mp4'
    const outputPath = path.join(tempDir, 'poster.webp')
    await frames.generatePoster(inputUrl, outputPath)
    const executedArgs = execFile.mock.calls[0][1]
    expect(executedArgs).toContain('-reconnect')
    expect(executedArgs).toContain('1')
    expect(executedArgs).toContain('-reconnect_streamed')
    expect(executedArgs).toContain('-reconnect_delay_max')
  })

  it('applies HDR tone mapping filter when isHdr is true', async () => {
    const inputPath = path.join(tempDir, 'hdr.mp4')
    const outputPath = path.join(tempDir, 'poster.webp')
    await frames.generatePoster(inputPath, outputPath, {
      isHdr: true,
      hdrType: 'pq',
      colorTransfer: 'smpte2084',
    })
    const executedArgs = execFile.mock.calls[0][1]
    const vfIndex = executedArgs.indexOf('-vf')
    expect(vfIndex).toBeGreaterThan(-1)
    const vf = executedArgs[vfIndex + 1]
    expect(vf).toContain('zscale=tin=smpte2084')
    expect(vf).toContain('tonemap=tonemap=hable')
    expect(vf).toContain('scale=-2:300')
  })

  it('rejects with cancellation error if aborted before execution', async () => {
    const controller = new AbortController()
    controller.abort()

    const inputPath = path.join(tempDir, 'aborted.mp4')
    const outputPath = path.join(tempDir, 'poster.webp')

    await expect(
      frames.generatePoster(inputPath, outputPath, { signal: controller.signal }),
    ).rejects.toThrow('Poster generation cancelled')
  })
})

describe('generate3dViews', () => {
  it('executes ffmpeg with 2x2 grid filter, libwebp encoder, and q=85', async () => {
    const inputPath = path.join(tempDir, 'turntable.mp4')
    const outputPath = path.join(tempDir, 'views.webp')

    await frames.generate3dViews(inputPath, outputPath)
    const executedArgs = execFile.mock.calls[0][1]
    expect(execFile).toHaveBeenCalledWith('ffmpeg', expect.any(Array), expect.any(Function))
    expect(executedArgs).toEqual([
      '-y',
      '-loglevel',
      'warning',
      '-i',
      inputPath,
      '-filter_complex',
      "[0:v]select='eq(n\\,0)+eq(n\\,6)+eq(n\\,12)+eq(n\\,18)',scale=1440:1440,tile=2x2[views_out]",
      '-map',
      '[views_out]',
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-q:v',
      '85',
      outputPath,
    ])
  })

  it('passes abort signal to execFile when provided', async () => {
    const controller = new AbortController()

    const inputPath = path.join(tempDir, 'turntable.mp4')
    const outputPath = path.join(tempDir, 'views.webp')

    await frames.generate3dViews(inputPath, outputPath, controller.signal)

    expect(execFile.mock.calls[0][2]).toMatchObject({ signal: controller.signal })
  })

  it('rejects with cancellation error if aborted before execution', async () => {
    const controller = new AbortController()
    controller.abort()

    const inputPath = path.join(tempDir, 'aborted.mp4')
    const outputPath = path.join(tempDir, 'views.webp')

    await expect(frames.generate3dViews(inputPath, outputPath, controller.signal)).rejects.toThrow(
      '3D views generation cancelled',
    )
  })
})

describe('generate3dSprite', () => {
  it('generates the 100-tile turntable grid and forwards the signal', async () => {
    const { signal } = new AbortController()
    await frames.generate3dSprite('model.mp4', 'sprite.webp', signal)
    expect(execFile).toHaveBeenCalledWith(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'warning',
        '-i',
        'model.mp4',
        '-filter_complex',
        '[0:v]fps=25,scale=w=300:h=-2,tile=10x10[sprite_out]',
        '-map',
        '[sprite_out]',
        '-frames:v',
        '1',
        '-c:v',
        'libwebp',
        '-q:v',
        '75',
        'sprite.webp',
      ],
      { signal },
      expect.any(Function),
    )
  })

  it('skips FFmpeg for a cancelled job', async () => {
    await expect(
      frames.generate3dSprite('model.mp4', 'sprite.webp', AbortSignal.abort()),
    ).rejects.toThrow('Sprite generation cancelled')
    expect(execFile).not.toHaveBeenCalled()
  })
})

it.each([
  { name: 'poster', run: () => frames.generatePoster('in.mov', 'out.webp') },
  { name: '3D sprite', run: () => frames.generate3dSprite('in.mov', 'out.webp') },
  { name: '3D views', run: () => frames.generate3dViews('in.mov', 'out.webp') },
  {
    name: 'single-pass sprite',
    run: () => frames.generateSpriteSinglePass('in.mov', 'out.webp', 20),
  },
  { name: 'frame', run: () => extractFrame('in.mov', 'out.webp', 1, 180, '0:1') },
])('propagates FFmpeg errors for $name', async ({ run }) => {
  const failure = new Error('decode failed')
  mockExec((_file, _args, done) => done(failure))
  await expect(run()).rejects.toBe(failure)
})

it('maps the specified HDR stream before sampling a single-pass sprite', async () => {
  await frames.generateSpriteSinglePass(
    'video.mp4',
    'grid.webp',
    20,
    undefined,
    { isHdr: true, hdrType: 'hlg' },
    3,
  )
  const args = execFile.mock.calls[0][1]
  const filter = args[args.indexOf('-filter_complex') + 1]
  expect(filter).toMatch(
    /^\[0:3\].*arib-std-b67.*tonemap=hable.*fps=5,scale=w=300:h=-2,tile=10x10\[sprite_out\]$/,
  )
})

it('fills leading and interior tile gaps using the nearest available preceding tile or the first good tile', async () => {
  mockExec((_file, args, done) => {
    const file = args.at(-1)!
    if (file.endsWith('000.webp') || file.endsWith('002.webp'))
      return done(new Error('missing frame'))
    fs.writeFileSync(file, path.basename(file))
    done(null, { stdout: '', stderr: '' })
  })
  const tiles = await frames.extractSpriteTiles('long.mp4', tempDir, 90, undefined, undefined, 2)
  expect(tiles).toHaveLength(100)
  expect(tiles.slice(0, 4).map((file) => fs.readFileSync(file, 'utf8'))).toEqual([
    'frame_001.webp',
    'frame_001.webp',
    'frame_001.webp',
    'frame_003.webp',
  ])
  expect(execFile.mock.calls[0][1]).toEqual(expect.arrayContaining(['-map', '0:2', '-ss', '0.000']))
  expect(execFile.mock.calls.at(-1)?.[1]).toContain('89.900')
})

it('rejects when all tiles fail', async () => {
  mockExec((_file, _args, done) => done(new Error('decode failed')))
  await expect(frames.extractSpriteTiles('bad.mp4', tempDir, 90)).rejects.toThrow(
    'Failed to extract any frames from bad.mp4',
  )
})

it('stops scheduling tiles on cancellation instead of filling the gaps', async () => {
  const controller = new AbortController()
  mockExec((_file, _args, done) => {
    controller.abort()
    done(new Error('Sprite generation cancelled'))
  })
  await expect(frames.extractSpriteTiles('in.mov', tempDir, 90, controller.signal)).rejects.toThrow(
    'Sprite generation cancelled',
  )
  expect(execFile).toHaveBeenCalledTimes(1)
})

it.each([
  { url: 'https://example.com/clip.mp4', remote: true },
  { url: 'clip.mp4', remote: false },
])('extracts a single frame from $url', async ({ url, remote }) => {
  await extractFrame(url, 'frame.webp', 1.23456, 180, '0:2')
  const args = execFile.mock.calls[0][1]
  expect(args.includes('-reconnect')).toBe(remote)
  expect(args.slice(args.indexOf('-ss'))).toEqual([
    '-ss',
    '1.2346',
    '-i',
    url,
    '-map',
    '0:2',
    '-vframes',
    '1',
    '-vf',
    'scale=-2:180',
    '-c:v',
    'libwebp',
    '-q:v',
    '80',
    'frame.webp',
  ])
})
