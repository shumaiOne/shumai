import { beforeEach, afterEach, vi, onTestFinished } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export type Callback = (error: Error | null, output?: { stdout: string; stderr: string }) => void
export type Options = { signal?: AbortSignal; killSignal?: string }
type Exec = (
  command: string,
  args: string[],
  optionsOrCallback: Options | Callback,
  callback?: Callback,
) => void

// Intercept the binary boundary so tests exercise the real argument and process code.
const stub = vi.hoisted(() => vi.fn<Exec>())
vi.mock('child_process', () => ({ execFile: stub }))
export const execFile = stub

export const logger = { info: vi.fn(), debug: vi.fn(), warn: vi.fn() }

export function mockExec(
  handler: (command: string, args: string[], done: Callback, options?: Options) => void,
) {
  execFile.mockImplementation((command, args, third, fourth) => {
    if (typeof third === 'function') return handler(command, args, third)
    if (!fourth) throw new Error('Missing execFile callback')
    handler(command, args, fourth, third)
  })
}

export function respond(stdout = '') {
  mockExec((_command, _args, done) => done(null, { stdout, stderr: '' }))
}

export function temporaryDirectory() {
  const dir = mkdtempSync(join(tmpdir(), 'ffmpeg-test-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

beforeEach(() => {
  vi.clearAllMocks()
  respond()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
