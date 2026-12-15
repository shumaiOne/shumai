import { it, expect, vi, afterEach } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFile, mockExec, temporaryDirectory } from './test-utils'
import { getHwDecodeStallTimeoutMs, runFfmpeg, runFfprobe, runVideoEncode } from './process'

afterEach(() => {
  vi.useRealTimers()
})

it.each([
  { value: undefined, ms: 120000 },
  { value: '30', ms: 30000 },
  { value: 'nope', ms: 120000 },
  { value: '0', ms: 120000 },
])('uses $ms ms for stall timeout $value', ({ value, ms }) => {
  vi.stubEnv('SHUMAI_HW_DECODE_STALL_TIMEOUT', value)
  expect(getHwDecodeStallTimeoutMs()).toBe(ms)
})

it.each([
  { name: 'ffmpeg', run: runFfmpeg },
  { name: 'ffprobe', run: runFfprobe },
])('forwards $name options and returns both output streams', async ({ name, run }) => {
  const result = { stdout: 'output', stderr: 'diagnostic' }
  mockExec((_file, _args, done) => done(null, result))
  const args = ['-i', 'path with spaces.mp4']
  const options = { timeout: 3000, maxBuffer: 5000 }
  expect(await run(args, options)).toEqual(result)
  expect(execFile).toHaveBeenCalledWith(name, args, options, expect.any(Function))
})

it('resets the HLS watchdog on segment growth and stops it after success', async () => {
  vi.useFakeTimers()
  vi.stubEnv('SHUMAI_HW_DECODE_STALL_TIMEOUT', '1')
  const dir = temporaryDirectory()
  const segment = join(dir, 'segment.m4s')
  const timers = vi.getTimerCount()
  let finish: () => void
  mockExec((_cmd, _args, done, options) => {
    options?.signal?.addEventListener('abort', () => done(new Error('unexpected stall')))
    finish = () => done(null, { stdout: '', stderr: '' })
  })
  const result = runVideoEncode(['-i', 'input.mp4'], { stallWatchPath: dir })
  vi.advanceTimersByTime(1000)
  writeFileSync(segment, 'data')
  vi.advanceTimersByTime(1000)
  writeFileSync(segment, 'more data')
  vi.advanceTimersByTime(1000)
  finish!()
  await result
  expect(vi.getTimerCount()).toBe(timers)
})

it('preserves caller cancellation and clears the watchdog', async () => {
  vi.useFakeTimers()
  const timers = vi.getTimerCount()
  const controller = new AbortController()
  const error = new DOMException('cancelled', 'AbortError')
  mockExec((_cmd, _args, done, options) =>
    options?.signal?.addEventListener('abort', () => done(error)),
  )
  const result = runVideoEncode(['-i', 'input.mp4'], {
    signal: controller.signal,
    stallWatchPath: temporaryDirectory(),
  })
  controller.abort()
  await expect(result).rejects.toBe(error)
  expect(vi.getTimerCount()).toBe(timers)
})
