import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { version } from '../package.json'
import {
  archiveName,
  assembleNativeRelease,
  cliTargetNames,
  transcodeTargetNames,
  sha256,
} from './build-cli'
import {
  cliReleaseFiles,
  parseChecksums,
  publishCliRelease,
  validateReleaseSource,
} from './publish-cli-release'

describe('CLI release publication', () => {
  let directory: string
  let manifest: string
  let assets: { name: string; digest: string }[]
  let draft: boolean | undefined
  let releasePages: unknown[][] | undefined
  let source = 'release-commit'
  const calls: string[][] = []
  const releaseEntry = (tag: string, isDraft: boolean) => ({
    // GitHub's REST API uses snake_case field names.
    // eslint-disable-next-line @typescript-eslint/naming-convention
    tag_name: tag,
    draft: isDraft,
    assets,
  })
  const run = vi.fn((command: string, args: string[]): string => {
    calls.push([command, ...args])
    if (command === 'git') return args[1] === 'HEAD' ? source : 'release-commit'
    if (args[0] === 'api') {
      if (args.includes('--paginate'))
        return JSON.stringify(
          releasePages ?? [draft === undefined ? [] : [releaseEntry(`v${version}`, draft)]],
        )
      // GitHub's tag endpoint only returns published releases, even with write access.
      if (draft !== false) throw new Error('gh: Not Found (HTTP 404)')
      return JSON.stringify({ draft, assets })
    }
    if (args[1] === 'create') draft = true
    if (args[1] === 'download') return manifest
    if (args.includes('--draft=false')) draft = false
    return ''
  })
  const context = () => ({
    tag: `v${version}`,
    repository: 'shumaiOne/shumai',
    outdir: directory,
    notes: join(directory, 'notes.md'),
  })

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'shumai-publish-test-'))
    for (const target of transcodeTargetNames)
      await writeFile(join(directory, archiveName(target, version, 'shumai-transcode')), target)
    for (const target of cliTargetNames)
      await writeFile(join(directory, archiveName(target)), target)
    await assembleNativeRelease(directory, cliTargetNames, 'all')
    manifest = await readFile(join(directory, 'checksums.txt'), 'utf8')
    assets = await Promise.all(
      cliReleaseFiles().map(async (name) => ({
        name,
        digest: `sha256:${sha256(await readFile(join(directory, name)))}`,
      })),
    )
    await writeFile(join(directory, 'notes.md'), 'Test release notes')
    draft = undefined
    releasePages = undefined
    source = 'release-commit'
    calls.length = 0
    run.mockClear()
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('stages all assets in a draft, can resume staging, and only publishes in the final step', async () => {
    await publishCliRelease('stage', context(), run)
    expect(draft).toBe(true)
    expect(calls.some((call) => call.includes('--verify-tag') && call.includes('--draft'))).toBe(
      true,
    )
    const upload = calls.find((call) => call[2] === 'upload')!
    for (const name of cliReleaseFiles()) expect(upload).toContain(join(directory, name))
    expect(upload).toContain('--clobber')
    await publishCliRelease('stage', context(), run)
    expect(calls.filter((call) => call[2] === 'create')).toHaveLength(1)
    expect(draft).toBe(true)
    await publishCliRelease('publish', context(), run)
    expect(draft).toBe(false)
    expect(calls.at(-1)).toContain('--latest=true')
  })

  it('validates published artifacts without replacing them, even when a rebuild differs', async () => {
    draft = false
    await writeFile(join(directory, archiveName('linux-x64')), 'different archive timestamp')
    await assembleNativeRelease(directory, cliTargetNames, 'all')
    await publishCliRelease('stage', context(), run)
    await publishCliRelease('publish', context(), run)
    expect(
      calls
        .filter((call) => call[0] === 'gh')
        .every((call) => call[1] === 'api' || call[2] === 'download'),
    ).toBe(true)
    expect(calls.some((call) => call.includes('--paginate'))).toBe(false)
  })

  it('finds an existing draft on a later release-list page when the tag endpoint returns 404', async () => {
    draft = true
    releasePages = [[releaseEntry('v0.0.1', true)], [releaseEntry(`v${version}`, true)]]
    await publishCliRelease('publish', context(), run)
    expect(draft).toBe(false)
    expect(calls.some((call) => call.includes('--paginate') && call.includes('--slurp'))).toBe(true)
    expect(calls.some((call) => call[2] === 'create' || call[2] === 'upload')).toBe(false)
  })

  it('does not create a release when the draft-list request fails', async () => {
    run
      .mockImplementationOnce(() => 'release-commit')
      .mockImplementationOnce(() => 'release-commit')
      .mockImplementationOnce(() => {
        throw new Error('gh: Not Found (HTTP 404)')
      })
      .mockImplementationOnce(() => {
        throw new Error('gh: Forbidden (HTTP 403)')
      })
    await expect(publishCliRelease('stage', context(), run)).rejects.toThrow('HTTP 403')
    expect(
      run.mock.calls.filter(([command, args]) => command === 'gh' && args[0] !== 'api'),
    ).toHaveLength(0)
  })

  it('rejects malformed or ambiguous release lists before changing GitHub', async () => {
    releasePages = [[{ name: 'missing tag' }]]
    await expect(publishCliRelease('stage', context(), run)).rejects.toThrow(
      'Invalid GitHub release list entry',
    )
    const release = releaseEntry(`v${version}`, true)
    releasePages = [[release], [release]]
    await expect(publishCliRelease('stage', context(), run)).rejects.toThrow(
      'Multiple GitHub releases',
    )
    expect(calls.every((call) => call[0] === 'git' || call[1] === 'api')).toBe(true)
  })

  it('rejects a source/tag mismatch before making any GitHub changes', async () => {
    source = 'another-commit'
    await expect(publishCliRelease('stage', context(), run)).rejects.toThrow('Source ref')
    expect(calls.every((call) => call[0] === 'git')).toBe(true)
    expect(() => validateReleaseSource('v99.0.0', run)).toThrow('package version')
    expect(() => validateReleaseSource(`v${version}`, run, true)).not.toThrow()
  })

  it('rejects tampered local archives before accessing GitHub', async () => {
    await writeFile(join(directory, archiveName('linux-x64')), 'tampered')
    await expect(publishCliRelease('stage', context(), run)).rejects.toThrow(
      'Local checksum mismatch',
    )
    expect(calls.every((call) => call[0] === 'git')).toBe(true)
  })

  it.each([true, false])(
    'does not publish or modify incomplete releases (draft=%s)',
    async (isDraft) => {
      draft = isDraft
      assets = assets.filter((asset) => asset.name !== 'install.ps1')
      await expect(publishCliRelease('publish', context(), run)).rejects.toThrow(
        'Missing or invalid GitHub release asset',
      )
      expect(calls.some((call) => call.includes('--draft=false') || call[2] === 'upload')).toBe(
        false,
      )
    },
  )

  it('publishes the Intel Mac CLI without requiring an Intel Mac transcoder', () => {
    expect(cliReleaseFiles()).toContain(archiveName('darwin-x64'))
    expect(cliReleaseFiles()).not.toContain(archiveName('darwin-x64', version, 'shumai-transcode'))
    expect(transcodeTargetNames).toHaveLength(5)
  })

  it('pins the Windows transcoder installer and verifies its digest before publication', async () => {
    const installer = join(directory, 'install-transcode.ps1')
    const script = await readFile(installer, 'utf8')
    expect(script).toContain(`$Version = '${version}'`)
    expect(manifest).toContain(`${sha256(script)}  install-transcode.ps1`)
    await writeFile(installer, 'modified')
    await expect(publishCliRelease('stage', context(), run)).rejects.toThrow(
      'Local checksum mismatch: install-transcode.ps1',
    )
    expect(calls.some((call) => call[0] === 'gh')).toBe(false)
  })

  it('rejects mismatched remote digests and duplicate or missing checksum entries', async () => {
    draft = true
    assets[0].digest = `sha256:${'0'.repeat(64)}`
    await expect(publishCliRelease('publish', context(), run)).rejects.toThrow(
      'Missing or invalid GitHub release asset',
    )
    const names = cliReleaseFiles().filter((name) => name !== 'checksums.txt')
    expect(() => parseChecksums(manifest + manifest, names)).toThrow('Duplicate')
    expect(() => parseChecksums(manifest.split('\n').slice(1).join('\n'), names)).toThrow(
      'incomplete',
    )
    expect(() => parseChecksums('bad manifest', names)).toThrow('Invalid')
  })

  it('does not interpret network errors as missing releases or create an unstaged release', async () => {
    run
      .mockImplementationOnce(() => 'release-commit')
      .mockImplementationOnce(() => 'release-commit')
      .mockImplementationOnce(() => {
        throw new Error('Network unavailable')
      })
    await expect(publishCliRelease('stage', context(), run)).rejects.toThrow('Network unavailable')
    expect(calls.some((call) => call[2] === 'create')).toBe(false)
    await expect(publishCliRelease('publish', context(), run)).rejects.toThrow(
      'staged before publishing',
    )
  })
})
