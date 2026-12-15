import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { version } from '../package.json'
import { archiveName, parseCliTarget, sha256 } from './build-cli'

// Run on each native Windows runner. Exercise the released archive and installer
// without downloading system packages or changing the runner's user PATH.
const run = promisify(execFile)
const release = resolve('out/transcode-release')
const target = parseCliTarget('windows-' + process.arch)
const archive = archiveName(target, version, 'shumai-transcode')
const root = await mkdtemp(join(tmpdir(), 'shumai transcode '))
let corrupt = false
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname
    if (path === '/v' + version + '/checksums.txt')
      return new Response(Bun.file(join(release, 'checksums.txt')))
    if (path === '/v' + version + '/' + archive)
      return new Response(corrupt ? 'invalid' : Bun.file(join(release, archive)))
    return new Response(null, { status: 404 })
  },
})
try {
  const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  const powershell = join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const installDir = process.env.NATIVE_INSTALL_DIR || join(root, 'installed')
  const binary = join(installDir, '.shumai-transcode', 'shumai-transcode.exe')
  // Windows treats Path and PATH as the same variable. Ensure the fixture
  // cannot accidentally invoke a real WinGet from the inherited environment.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'),
  )
  const install = () =>
    run(
      powershell,
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        join(release, 'install-transcode.ps1'),
        '-InstallDir',
        installDir,
        '-NoModifyPath',
        '-Mode',
        'InstallOnly',
      ],
      {
        cwd: root,
        timeout: 240000,
        env: {
          ...env,
          PATH: root + ';' + system,
          SHUMAI_TRANSCODE_RELEASE_BASE_URL: server.url.origin,
        },
      },
    )
  for (const tool of ['magick', 'dcraw_emu', 'pdftoppm']) {
    await writeFile(join(root, tool + '.cmd'), '@exit /b 0\r\n')
  }
  await writeFile(
    join(root, 'winget.cmd'),
    '@echo %* > "%~dp0arguments.txt"\r\n@copy /Y "%~dp0magick.cmd" "%~dp0exiftool.cmd" >nul\r\n',
  )
  const result = await install()
  assert.match(result.stdout, /Installed only/)
  assert.match(result.stdout, /Verified Jellyfin FFmpeg and FFprobe/)
  assert.match(
    await readFile(join(root, 'arguments.txt'), 'utf8'),
    /install --id OliverBetz\.ExifTool --exact/,
  )
  const launcher = join(installDir, 'shumai-transcode.cmd')
  await run(
    powershell,
    ['-NoProfile', '-Command', `& '${launcher.replaceAll("'", "''")}' --check; exit $LASTEXITCODE`],
    { cwd: root, timeout: 60000 },
  )
  const original = sha256(await readFile(binary))
  corrupt = true
  await assert.rejects(install(), /checksum does not match/i)
  assert.equal(sha256(await readFile(binary)), original)
} finally {
  server.stop(true)
  await rm(root, { recursive: true, force: true })
}
