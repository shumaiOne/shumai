import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { version } from '../package.json'
import {
  archiveName,
  repoRoot,
  sha256,
  transcodeTargetNames,
  validateCliVersion,
} from './build-cli'

export async function buildWorkflowInstallers(
  archives: string,
  out: string,
  repo: string,
  run: string,
) {
  validateCliVersion(version)
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^\d+$/.test(run))
    throw new Error('Invalid workflow source')
  const hashes = []
  for (const target of transcodeTargetNames) {
    const name = archiveName(target, version, 'shumai-transcode')
    hashes.push(sha256(await readFile(join(archives, name))) + '  ' + name)
  }
  const manifest = hashes.join('\n')
  await mkdir(out, { recursive: true })
  for (const [file, source] of [
    [
      'install-transcode.sh',
      `workflow_run='${run}'
  workflow_repo='${repo}'
  workflow_hashes='${manifest}'`,
    ],
    [
      'install-transcode.ps1',
      `$workflowRun = '${run}'
    $workflowRepo = '${repo}'
    $workflowHashes = '${manifest}'`,
    ],
  ]) {
    const template = await readFile(join(repoRoot, 'scripts', file), 'utf8')
    if (!template.includes('# WORKFLOW_ARTIFACTS'))
      throw new Error('Missing workflow marker in ' + file)
    await writeFile(
      join(out, file),
      template
        .replaceAll('__SHUMAI_CLI_VERSION__', version)
        .replace('# WORKFLOW_ARTIFACTS', () => source),
    )
  }
}

if (import.meta.main) {
  await buildWorkflowInstallers(
    'out/transcode-release',
    'out/transcode-installers',
    process.env.GITHUB_REPOSITORY ?? '',
    process.env.GITHUB_RUN_ID ?? '',
  )
}
