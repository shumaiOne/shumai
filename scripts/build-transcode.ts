import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { version } from '../package.json'
import {
  assembleNativeRelease,
  archiveName,
  packCliBinary,
  parseCliTarget,
  transcodeTargetNames,
  repoRoot,
  sha256,
} from './build-cli'

// Sharp resolves its addon dynamically. Preserve the layout referenced by its
// rpaths (Windows ships DLLs alongside the addon in the same package).
async function transcodePlugin(): Promise<Bun.BunPlugin> {
  const host = process.platform + '-' + process.arch
  const sharp = await realpath(join(repoRoot, 'packages/core/node_modules/sharp'))
  const img = resolve(sharp, '../@img')
  const packages = ['sharp-' + host]
  if (process.platform !== 'win32') packages.push('sharp-libvips-' + host)
  const files = []
  for (const pkg of packages) {
    for (const name of await readdir(join(img, pkg, 'lib'))) {
      if (!/\.(node|dll|dylib|so(\.\d+)*)$/.test(name)) continue
      const path = pkg + '/lib/' + name
      const source = await realpath(join(img, path))
      files.push({ path, source, digest: sha256(await readFile(source)) })
    }
  }
  if (!files.some((f) => f.path.endsWith('.node')) || files.length < 2)
    throw new Error('Missing Sharp native libraries for ' + host)
  const imports = files
    .map(
      ({ source }, i) =>
        'import file' + i + ' from ' + JSON.stringify(source) + ' with {type:"file"}',
    )
    .join('\n')
  const entries = files.map(
    ({ path, digest }, i) =>
      '{path:' +
      JSON.stringify(path) +
      ',digest:' +
      JSON.stringify(digest) +
      ',source:file' +
      i +
      '}',
  )
  const loader =
    'import {loadSharp} from ' + JSON.stringify(join(repoRoot, 'scripts/sharp-loader.ts'))
  return {
    name: 'transcode-assets',
    setup(build) {
      build.onLoad({ filter: /[/\\]sharp[/\\]dist[/\\]sharp\.mjs$/ }, () => ({
        contents:
          imports + '\n' + loader + '\nexport default loadSharp([' + entries.join(',') + '])',
        loader: 'ts',
      }))
      // PDFKit uses createRequire, which bypasses Bun's static imports.
      build.onLoad({ filter: /pdfkit\.node\.mjs$/ }, async ({ path }) => ({
        contents: (await readFile(path, 'utf8')).replaceAll(
          /require\$1\('#standard-fonts\/(\w+)'\)/g,
          "require('./standard-fonts/$1.cjs')",
        ),
        loader: 'js',
      }))
    },
  }
}
if (import.meta.main) {
  const host = (process.platform === 'win32' ? 'windows' : process.platform) + '-' + process.arch
  const { values } = parseArgs({
    options: {
      target: { type: 'string', default: host },
      out: { type: 'string', default: 'out/transcode-release' },
    },
  })
  const target = parseCliTarget(values.target)
  if (!transcodeTargetNames.includes(target))
    throw new Error('Unsupported transcoder target: ' + target)
  if (target !== host) throw new Error('Build on a native runner for ' + target)
  const out = resolve(values.out)
  await mkdir(out, { recursive: true })
  const stage = await mkdtemp(join(out, '.worker-'))
  try {
    const binary = join(
      stage,
      process.platform === 'win32' ? 'shumai-transcode.exe' : 'shumai-transcode',
    )
    const result = await Bun.build({
      entrypoints: [join(repoRoot, 'apps/transcode/src/index.ts')],
      target: 'bun',
      plugins: [await transcodePlugin()],
      // Optional DBOS telemetry integrations are disabled in Shumai.
      external: ['winston*', '@opentelemetry/*'],
      compile: {
        outfile: binary,
        autoloadBunfig: false,
        autoloadPackageJson: false,
        autoloadTsconfig: false,
      },
      define: { 'process.env.NODE_ENV': '"production"' },
    })
    if (!result.success) throw new AggregateError(result.logs, 'Worker compilation failed')
    await chmod(binary, 0o755)
    await rm(join(out, archiveName(target, version, 'shumai-transcode')), { force: true })
    packCliBinary(stage, out, target, version, 'shumai-transcode')
    await assembleNativeRelease(out, [target], 'transcode')
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
