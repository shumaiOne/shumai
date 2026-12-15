import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { request, type APIRequestContext } from '@playwright/test'
import { assetInfoSchema } from '../packages/dtos/src/asset'
import { apiSignup, E2E_PASSWORD, resolveTeamId, uniqueEmail } from '../apps/web/e2e/helpers/auth'
import { apiCreateProject, uniqueProjectName } from '../apps/web/e2e/helpers/project'
import { apiUploadFile } from '../apps/web/e2e/helpers/files'
import { archiveName, parseCliTarget, repoRoot } from './build-cli'
import { version } from '../package.json'

const windows = process.platform === 'win32'
const target = parseCliTarget((windows ? 'windows' : process.platform) + '-' + process.arch)
const archive = resolve('out/transcode-release', archiveName(target, version, 'shumai-transcode'))
const pgBin = resolve(process.env.NATIVE_PG_BIN || 'out/pg/embedded_postgres/pginstall/bin')
const fixtures = join(repoRoot, 'packages/e2e/fixtures')

function availablePort() {
  const listener = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const port = listener.port
  listener.stop(true)
  return port
}

async function verifyMedia(
  api: APIRequestContext,
  dir: string,
  label: string,
  url: string | undefined,
  codec: 'webp' | 'h264',
  expected?: { width: number; height: number },
) {
  assert.ok(url, 'Missing ' + label + ' URL')
  const response = await api.get(url)
  assert.ok(response.ok(), label + ' download failed: ' + response.status())
  const file = join(dir, label + (codec === 'webp' ? '.webp' : '.mp4'))
  await writeFile(file, await response.body())
  const line = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width,height,duration',
      '-of',
      'csv=p=0',
      file,
    ],
    { encoding: 'utf8' },
  ).trim()
  const [actual, width, height, duration] = line.split(',')
  assert.equal(actual, codec, label)
  assert.ok(Number(width) > 0 && Number(height) > 0, line)
  if (expected) {
    assert.equal(Number(width), expected.width, label)
    assert.equal(Number(height), expected.height, label)
  }
  // The video fixture is one second long. Also decode the complete output.
  if (codec === 'h264') assert.ok(Math.abs(Number(duration) - 1) < 0.15, line)
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-i', file, '-f', 'null', '-'])
  console.log(label, line)
}

async function checkUploads(api: APIRequestContext, dir: string, children: Bun.Subprocess[]) {
  function assertRunning() {
    for (const child of children)
      assert.equal(child.exitCode, null, 'Process ' + child.pid + ' exited early')
  }
  const deadline = Date.now() + 90000
  while (true) {
    assertRunning()
    const ready = await api.get('/api/auth/get-session', { timeout: 2000 }).catch(() => undefined)
    if (ready?.ok()) break
    assert.ok(Date.now() < deadline, 'Web server did not start')
    await Bun.sleep(300)
  }
  await apiSignup(api, uniqueEmail('native'), E2E_PASSWORD)
  const teamId = await resolveTeamId(api)
  const project = await apiCreateProject(api, teamId, uniqueProjectName())
  const projects = await api.get('/api/projects')
  assert.ok(projects.ok())
  const { data } = (await projects.json()) as { data: { id: string; rootFolder: string }[] }
  const parent = data.find((row) => row.id === project.id)?.rootFolder
  assert.ok(parent, 'Missing project root')
  for (const [name, mime] of [
    ['small.png', 'image/png'],
    ['small-480p.mp4', 'video/mp4'],
  ]) {
    const bytes = await readFile(join(fixtures, name))
    const { fileId } = await apiUploadFile(api, teamId, parent, name, mime, bytes)
    const timeout = Date.now() + 120000
    while (true) {
      assertRunning()
      const response = await api.get('/api/files/' + fileId)
      assert.ok(response.ok(), name + ' lookup failed: ' + response.status())
      const asset = assetInfoSchema.parse(await response.json())
      assert.notEqual(asset.status, 'failed', asset.media?.error || name + ' failed')
      if (asset.status === 'processed') {
        if (mime === 'image/png') {
          const proxy = asset.media?.imageTranscodes?.[0]
          assert.ok(proxy, 'Missing image proxy')
          await verifyMedia(api, dir, 'image', proxy.url, 'webp', proxy)
          await verifyMedia(api, dir, 'thumbnail', asset.preview?.thumbnailUrl, 'webp')
        } else {
          const proxy = asset.media?.videoTranscodes?.find(
            (item) => item.codec === 'h264' && item.height === 480,
          )
          assert.ok(proxy, 'Missing H.264 proxy')
          await verifyMedia(api, dir, 'video', proxy.url, 'h264', { width: 854, height: 480 })
          await verifyMedia(api, dir, 'preview', asset.media?.videoPreview?.url, 'h264', {
            width: 320,
            height: 180,
          })
          await verifyMedia(api, dir, 'poster', asset.preview?.thumbnailUrl, 'webp')
          await verifyMedia(api, dir, 'sprite', asset.preview?.spriteUrl, 'webp')
        }
        break
      }
      assert.ok(Date.now() < timeout, name + ' stuck in ' + asset.status)
      await Bun.sleep(500)
    }
  }
}

const dir = await mkdtemp(join(tmpdir(), 'shumai-native-'))
const database = join(dir, 'db')
const control = join(pgBin, windows ? 'pg_ctl.exe' : 'pg_ctl')
const children: Bun.Subprocess[] = []
let started = false
try {
  const binary =
    process.env.NATIVE_WORKER || join(dir, windows ? 'shumai-transcode.exe' : 'shumai-transcode')
  if (!process.env.NATIVE_WORKER) execFileSync('tar', ['-xf', archive, '-C', dir])
  const password = randomBytes(24).toString('hex')
  const pwfile = join(dir, 'pwfile')
  await writeFile(pwfile, password + '\n', { mode: 0o600 })
  execFileSync(
    join(pgBin, windows ? 'initdb.exe' : 'initdb'),
    [
      '-D',
      database,
      '-U',
      'postgres',
      '--auth=scram-sha-256',
      '--pwfile=' + pwfile,
      '--locale=C',
      '-E',
      'UTF8',
      '--no-sync',
    ],
    { stdio: 'inherit' },
  )
  const pgPort = availablePort()
  execFileSync(
    control,
    [
      '-D',
      database,
      '-l',
      join(dir, 'postgres.log'),
      '-o',
      '-h 127.0.0.1 -p ' + pgPort,
      '-w',
      'start',
    ],
    { stdio: 'inherit' },
  )
  started = true
  const port = availablePort()
  const origin = 'http://127.0.0.1:' + port
  const env = {
    ...process.env,
    DATABASE_URL:
      'postgres://postgres:' + password + '@127.0.0.1:' + pgPort + '/postgres?sslmode=disable',
    LOG_FORMAT: 'json',
    STORAGE_BACKEND: 'local',
    S3_BUCKET: 'native',
    AWS_ENDPOINT_URL_S3: origin,
    AWS_PUBLIC_ENDPOINT_URL_S3: origin,
    SHUMAI_SERVER_PORT: String(port),
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
    ENABLE_EMBEDDING_AGENT: 'false',
    ENABLE_TRANSCRIPTION_AGENT: 'false',
    SHUMAI_E2E: 'true',
  }
  // The portable server includes pgvector but omits ICU. The migration
  // honors an existing natural_sort collation. These tests never sort names.
  execFileSync(
    join(pgBin, windows ? 'psql.exe' : 'psql'),
    [
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-h',
      '127.0.0.1',
      '-p',
      String(pgPort),
      '-U',
      'postgres',
      '-c',
      'CREATE COLLATION natural_sort FROM "C"',
    ],
    { env: { ...env, PGPASSWORD: password } },
  )
  for (const args of [
    ['--bun', 'run', 'prisma', 'migrate', 'deploy'],
    ['packages/workflow-core/src/migrate.ts'],
  ]) {
    execFileSync(process.execPath, args, { env, stdio: 'inherit', cwd: repoRoot })
  }
  // Check that the compiled worker can detach, reach DBOS and drain on its own.
  // Keep daemon PID and log files separate from the user's running worker.
  const daemonEnv = { ...env, HOME: dir, USERPROFILE: dir, NODE_ENV: 'production' }
  const daemonLog = join(dir, '.shumai/logs/shumai-transcode.log')
  const daemonPid = join(dir, '.shumai/pids/shumai-transcode.pid')
  execFileSync(binary, ['-d', '--idle-timeout=1000'], {
    cwd: dir,
    env: daemonEnv,
    stdio: 'inherit',
    timeout: 30000,
  })
  const deadline = Date.now() + 30000
  while (true) {
    const log = await readFile(daemonLog, 'utf8').catch(() => '')
    if (log.includes('Inactive for 1s') && !(await Bun.file(daemonPid).exists())) break
    assert.ok(Date.now() < deadline, 'Daemon failed to start and drain: ' + log.slice(-1500))
    await Bun.sleep(200)
  }
  console.log('PASS', target, 'background daemon startup and idle shutdown')
  // The server owns agent/archive queues only. All transcode jobs must be
  // processed by the extracted worker, with no workspace node_modules nearby.
  const opts = { cwd: dir, stdout: 'inherit', stderr: 'inherit' } as const
  children.push(
    Bun.spawn([process.execPath, join(repoRoot, 'apps/web/src/index.ts')], {
      ...opts,
      env: { ...env, NODE_ENV: 'development', SHUMAI_WORKERS: 'none' },
    }),
  )
  children.push(Bun.spawn([binary], { ...opts, env: { ...env, NODE_ENV: 'production' } }))
  // eslint-disable-next-line @typescript-eslint/naming-convention
  const api = await request.newContext({ baseURL: origin })
  try {
    await checkUploads(api, dir, children)
  } finally {
    await api.dispose()
  }
  console.log('PASS', target, 'native image and video workflows')
} catch (error) {
  console.error((await readFile(join(dir, 'postgres.log'), 'utf8').catch(() => '')).slice(-1800))
  throw error
} finally {
  for (const child of children) child.kill()
  await Promise.all(children.map((child) => child.exited))
  if (started) execFileSync(control, ['-D', database, '-m', 'fast', '-w', 'stop'])
  await rm(dir, { recursive: true, force: true })
}
