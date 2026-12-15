import { vi } from 'vitest'
// Mock child_process
type ExecCallback = (err: Error | null, result: { stdout: string; stderr: string }) => void
type ExecHandler = (command: string, args: string[], callback: ExecCallback) => void
type ExecWithOptions = (
  command: string,
  args: string[],
  options: { signal?: AbortSignal },
  callback: ExecCallback,
) => void

// The promisified calls use both the plain and options overloads.
const execFileStub = vi.hoisted(() => vi.fn())
vi.mock('child_process', () => ({ execFile: execFileStub }))
export function mockExec(handler: ExecHandler) {
  execFileStub.mockImplementation(handler)
}
export function mockExecWithOptions(handler: ExecWithOptions) {
  execFileStub.mockImplementation(handler)
}
