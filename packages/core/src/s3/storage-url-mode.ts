import { AsyncLocalStorage } from 'node:async_hooks'

const relativeStorageUrls = new AsyncLocalStorage<boolean>()

/**
 * Runs `fn` with local storage URLs signed as paths (`/files/...`), so that the browser resolves
 * them against the address the page or playlist was loaded from. External S3 URLs are unaffected.
 */
export function withRelativeStorageUrls<T>(fn: () => T): T {
  return relativeStorageUrls.run(true, fn)
}

export function usesRelativeStorageUrls(): boolean {
  return relativeStorageUrls.getStore() === true
}
