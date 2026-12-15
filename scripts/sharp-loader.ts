import { createRequire } from 'node:module'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

// Bundled into the worker by build-transcode.ts. Publish a complete library
// tree atomically so concurrent workers never load partially written files.
export function loadSharp(files: { path: string; digest: string; source: string }[]) {
  const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
  const root = join(
    homedir(),
    '.shumai',
    'native',
    hash(JSON.stringify(files.map(({ path, digest }) => [path, digest]))),
  )
  const valid = () =>
    files.every(({ path, digest }) => {
      try {
        return hash(readFileSync(join(root, path))) === digest
      } catch {
        return false
      }
    })
  if (!valid()) {
    const stage = root + '-' + randomUUID()
    try {
      for (const file of files) {
        const path = join(stage, file.path)
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
        writeFileSync(path, readFileSync(file.source))
      }
      try {
        renameSync(stage, root)
      } catch (error) {
        if (!valid()) throw error
      }
    } finally {
      rmSync(stage, { recursive: true, force: true })
    }
  }
  const addon = files.find((file) => file.path.endsWith('.node'))
  if (!addon || !valid()) throw new Error('Invalid Sharp cache at ' + root)
  return createRequire(import.meta.url)(join(root, addon.path))
}
