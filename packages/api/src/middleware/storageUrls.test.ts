import { usesRelativeStorageUrls } from '@shumai/core/src/s3/storage-url-mode'
import { STORAGE_URLS_HEADER } from '@shumai/dtos'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { storageUrlsMiddleware } from './storageUrls'

describe('storageUrlsMiddleware', () => {
  const app = new Hono()
    .use('*', storageUrlsMiddleware)
    .get('/test', (c) => c.text(usesRelativeStorageUrls() ? 'relative' : 'absolute'))

  it.each([
    { name: 'the Web UI header', value: 'relative', mode: 'relative' },
    { name: 'no header', value: undefined, mode: 'absolute' },
    { name: 'an opt-out', value: 'absolute', mode: 'absolute' },
    { name: 'an unknown value', value: 'x', mode: 'absolute' },
  ])('uses $mode storage URLs with $name', async ({ value, mode }) => {
    const headers = new Headers()
    if (value) headers.set(STORAGE_URLS_HEADER, value)
    const res = await app.request('/test', { headers })
    expect(await res.text()).toBe(mode)
  })
})
