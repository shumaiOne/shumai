import { execFileSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, realpath, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { version } from '../package.json'
import { archiveName, packCliBinary, repoRoot, sha256, transcodeTargetNames } from './build-cli'
import { buildWorkflowInstallers } from './build-transcode-installers'

describe.skipIf(process.platform === 'win32')('transcode installer', { timeout: 30000 }, () => {
  let home: string
  let bin: string
  let archive: string
  const command = async (name: string, body: string) => {
    const file = join(bin, name)
    await writeFile(file, '#!/bin/sh\n' + body + '\n')
    await chmod(file, 0o755)
  }
  const install = (flag: string, env: Record<string, string> = {}) =>
    execFileSync('/bin/sh', [join(home, 'installer.sh'), '--version', version, flag], {
      cwd: home,
      env: {
        ...env,
        HOME: home,
        WORKER_ARGS_FILE: join(home, 'worker-args'),
        PATH: bin + ':/usr/bin:/bin',
        SHUMAI_TRANSCODE_RELEASE_BASE_URL: 'file://' + home,
      },
      encoding: 'utf8',
      stdio: 'pipe',
    })
  beforeEach(async () => {
    home = await realpath(await mkdtemp(join(tmpdir(), 'transcode-install-')))
    bin = join(home, 'bin')
    await mkdir(bin)
    const dir = join(home, 'v' + version)
    await mkdir(dir)
    await command('uname', 'case "$1" in -s) echo Darwin ;; -m) echo arm64 ;; esac')
    await command('sysctl', 'echo 1')
    await command(
      'shumai-transcode',
      'if [ "$1" = --version ]; then echo ' +
        version +
        '; else if [ -n "$WORKER_ARGS_FILE" ]; then echo "$@" > "$WORKER_ARGS_FILE"; fi; ffmpeg "$@"; fi',
    )
    const tools = join(home, 'jellyfin')
    await mkdir(tools)
    for (const tool of ['ffmpeg', 'ffprobe']) {
      await writeFile(join(tools, tool), '#!/bin/sh\necho "private $*"\n')
    }
    const bundle = join(home, 'jellyfin.tar.xz')
    execFileSync('tar', ['-cJf', bundle, '-C', tools, 'ffmpeg', 'ffprobe'])
    // Pin the fixture hash in a local installer copy. No production checksum override.
    const sha256Fixture = sha256(await readFile(bundle))
    const installer = await readFile(join(repoRoot, 'scripts/install-transcode.sh'), 'utf8')
    await writeFile(
      join(home, 'installer.sh'),
      installer.replace(
        /(build=macarm64; digest=)[a-f0-9]{64}/,
        (_, prefix: string) => prefix + sha256Fixture,
      ),
    )
    await command(
      'curl',
      `case "$6" in
      https://github.com/jellyfin/jellyfin-ffmpeg/releases/download/*/*_portable_macarm64-gpl.tar.xz) cp "$HOME/jellyfin.tar.xz" "$8" ;;
      file://*) exec /usr/bin/curl "$@" ;;
      *) exit 1 ;;
    esac`,
    )
    await command(
      'brew',
      'echo "$@" > "$HOME/packages"; shift; for pkg in "$@"; do cp "$HOME/bin/sysctl" "$HOME/bin/$pkg"; done',
    )
    for (const tool of ['ffmpeg', 'ffprobe', 'magick', 'dcraw_emu', 'pdftoppm'])
      await command(tool, 'exit 0')
    await command('launchctl', 'echo "$@" >> "$HOME/launch"; exit 0')
    await command(
      'plutil',
      'echo "$@" >> "$HOME/plist"; if [ "$1" = -create ]; then touch "$3"; fi',
    )
    archive = packCliBinary(bin, dir, 'darwin-arm64', version, 'shumai-transcode')
    await writeFile(
      join(dir, 'checksums.txt'),
      sha256(await readFile(archive)) +
        '  ' +
        archiveName('darwin-arm64', version, 'shumai-transcode') +
        '\n',
    )
  })
  afterEach(async () => {
    await rm(home, { recursive: true, force: true })
  })
  it('rejects Intel Macs before downloading', async () => {
    await command('uname', 'case "$1" in -s) echo Darwin ;; -m) echo x86_64 ;; esac')
    await command('sysctl', 'echo 0')
    expect(() => install('--no-service')).toThrow(/requires Apple silicon/)
  })
  it('pins test installers to one run and rejects expired or replaced artifacts', async () => {
    const dir = join(home, 'v' + version)
    for (const target of transcodeTargetNames) {
      if (target !== 'darwin-arm64')
        await writeFile(join(dir, archiveName(target, version, 'shumai-transcode')), target)
    }
    await buildWorkflowInstallers(dir, home, 'owner/repo', '123')
    const windows = await readFile(join(home, 'install-transcode.ps1'), 'utf8')
    expect(windows).toContain("$workflowRun = '123'")
    expect(windows).toContain("$workflowRepo = 'owner/repo'")
    expect(windows).toContain(
      sha256(Buffer.from('windows-arm64')) +
        '  ' +
        archiveName('windows-arm64', version, 'shumai-transcode'),
    )
    const script = await readFile(join(home, 'install-transcode.sh'), 'utf8')
    const fixture = sha256(await readFile(join(home, 'jellyfin.tar.xz')))
    await writeFile(
      join(home, 'installer.sh'),
      script.replace(
        /(build=macarm64; digest=)[a-f0-9]{64}/,
        (_, prefix: string) => prefix + fixture,
      ),
    )
    await command('gh', 'exit 1')
    expect(() => install('--no-service')).toThrow(/Could not download from run 123/)
    await command(
      'gh',
      `echo "$@" > "$HOME/download"
    cp "$HOME/v${version}"/*.tar.gz "$9/"`,
    )
    expect(install('--no-service')).toContain('Installed shumai-transcode')
    expect(await readFile(join(home, 'download'), 'utf8')).toContain(
      'run download 123 --repo owner/repo --name transcode-darwin-arm64 --dir ',
    )
    await writeFile(archive, 'replaced')
    expect(() => install('--no-service')).toThrow(/checksum does not match/)
  })
  it.each([
    ['--daemon', 'private -d'],
    ['--foreground', 'private'],
    ['--install-only', 'Installed only.'],
  ])('selects %s without registering a login service', async (flag, expected) => {
    const output = install(flag)
    expect(output).toContain(expected)
    const args = readFile(join(home, 'worker-args'), 'utf8')
    if (flag === '--install-only') await expect(args).rejects.toMatchObject({ code: 'ENOENT' })
    else expect((await args).trim()).toBe(flag === '--daemon' ? '-d' : '')
    await expect(readFile(join(home, 'launch'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it.each([
    ['darwin', '', 'foreground'],
    ['darwin', '1', 'service'],
    ['linux', '1\n2', 'daemon'],
    ['linux', '4', 'install'],
  ])('selects the interactive mode on %s for %j', async (platform, answer, expected) => {
    const script = await readFile(join(home, 'installer.sh'), 'utf8')
    // Route the controlling terminal to the test's stdin and stderr.
    const menu = script
      .slice(script.indexOf('choose_mode()'), script.indexOf('service_setup()'))
      .replaceAll('</dev/tty', '<&0')
      .replaceAll('>/dev/tty', '>&2')
    const result = execFileSync('/bin/sh', ['-c', menu + '\nchoose_mode; echo "$mode"'], {
      input: answer + '\n',
      env: { platform },
      stdio: 'pipe',
      encoding: 'utf8',
    })
    expect(result.trim()).toBe(expected)
  })

  it('checks dependencies and installs without launchd', async () => {
    const output = install('--no-service')
    expect(output).toContain('Installed shumai-transcode')
    const launcher = join(home, '.local/bin/shumai-transcode')
    expect(
      execFileSync(launcher, ['a b'], {
        env: { PATH: bin + ':/usr/bin:/bin' },
        encoding: 'utf8',
      }).trim(),
    ).toBe('private a b')
    expect(output).toContain('VideoToolbox H.264 hardware encoding works')
    expect(await readFile(join(home, 'packages'), 'utf8')).toContain('install exiftool')
    await expect(readFile(join(home, 'launch'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('persists inline worker settings for login without an environment file', async () => {
    const env = {
      DATABASE_URL: 'postgres://shumai:shumai_password@127.0.0.1:5433/shumai_db?sslmode=disable',
      BETTER_AUTH_SECRET: 'test-secret',
      UNRELATED: 'private',
    }
    install('--service', env)
    const plist = await readFile(join(home, 'plist'), 'utf8')
    expect(plist).toContain('EnvironmentVariables.DATABASE_URL -string ' + env.DATABASE_URL)
    expect(plist).toContain(
      'EnvironmentVariables.BETTER_AUTH_SECRET -string ' + env.BETTER_AUTH_SECRET,
    )
    expect(plist).not.toContain('UNRELATED')
    await expect(readFile(join(home, '.env'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('requires a database URL before registering a service', async () => {
    expect(() => install('--service')).toThrow(/DATABASE_URL/)
    await expect(readFile(join(home, 'launch'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('uses the deployment directory and registers a per-user service', async () => {
    await writeFile(join(home, '.env'), 'DATABASE_URL=postgres://localhost/example')
    install('--service')
    expect(await readFile(join(home, 'plist'), 'utf8')).toContain(
      'WorkingDirectory -string ' + home,
    )
    expect(await readFile(join(home, 'launch'), 'utf8')).toContain('bootstrap gui/')
  })
  it('preserves the working installation when the Jellyfin archive is corrupt', async () => {
    install('--no-service')
    await writeFile(join(home, 'jellyfin.tar.xz'), 'invalid')
    expect(() => install('--no-service')).toThrow(/checksum does not match/)
    expect(
      execFileSync(join(home, '.local/bin/shumai-transcode'), ['probe'], {
        encoding: 'utf8',
      }).trim(),
    ).toBe('private probe')
  })
  it('rejects a corrupt archive before installing dependencies', async () => {
    await writeFile(archive, 'invalid')
    expect(() => install('--no-service')).toThrow(/checksum does not match/)
    await expect(readFile(join(home, 'packages'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
