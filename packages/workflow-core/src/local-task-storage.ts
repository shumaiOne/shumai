import { AsyncLocalStorage } from 'node:async_hooks'
import type { LocalTaskContext } from './workflow-utils'

// Store AsyncLocalStorage on globalThis to share with workflow-utils.
declare global {
  // eslint-disable-next-line @typescript-eslint/naming-convention -- shared global key
  var __localTaskStorage: AsyncLocalStorage<LocalTaskContext> | undefined
}
const globalObj = globalThis
if (!globalObj.__localTaskStorage) {
  globalObj.__localTaskStorage = new AsyncLocalStorage<LocalTaskContext>()
}

export const localTaskStorage: AsyncLocalStorage<LocalTaskContext> = globalObj.__localTaskStorage
