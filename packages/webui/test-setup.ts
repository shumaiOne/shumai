import { afterAll } from 'vitest'

// Let deferred React and Radix cleanup run before Bun disposes the DOM.
afterAll(async () => {
  if (typeof window !== 'undefined') await Bun.sleep(0)
})
