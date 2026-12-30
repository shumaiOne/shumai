import { globalTestSetup, teardown } from './test-global-setup'

const [suite, ...filters] = Bun.argv.slice(2)
const options =
  suite === 'workflow'
    ? ['./packages/e2e/workflow']
    : [
        '--parallel=4',
        '--preload',
        './packages/webui/test-setup.ts',
        '--path-ignore-patterns=**/e2e/**',
      ]

try {
  await globalTestSetup()
  const child = Bun.spawn(
    [process.execPath, '--no-env-file', 'test', '--isolate', ...options, ...filters],
    {
      env: { ...process.env, NODE_ENV: 'test' },
      stdin: 'inherit',
      stdout: 'inherit',
      stderr: 'inherit',
    },
  )
  process.exitCode = await child.exited
} finally {
  await teardown()
}
