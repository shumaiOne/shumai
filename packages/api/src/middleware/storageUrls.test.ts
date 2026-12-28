import { usesRelativeStorageUrls } from '@shumai/core/src/s3/storage-url-mode'
import { STORAGE_URLS_HEADER } from '@shumai/dtos'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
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
    expect(res.headers.get('Vary')).toBe(STORAGE_URLS_HEADER)
  })

  it.each(['relative', undefined])('varies cached reads (header: %s)', async (value) => {
    const cachedApp = new Hono()
      .use('*', cors({ origin: ['https://example.com'] }))
      .use('*', storageUrlsMiddleware)
      .get('/json', (c) => c.json({}))
      .get('/raw', () => new Response('ok', { headers: { Vary: 'Accept' } }))
      .get('/error', () => {
        throw new HTTPException(404)
      })
      .post('/json', (c) => c.json({}))
    const vary = async (path: string, method: string) => {
      const headers: Record<string, string> = value ? { [STORAGE_URLS_HEADER]: value } : {}
      const res = await cachedApp.request(path, { method, headers })
      return (res.headers.get('Vary') ?? '').split(', ').sort()
    }

    for (const method of ['GET', 'HEAD']) {
      expect(await vary('/json', method)).toEqual(['Origin', STORAGE_URLS_HEADER])
      expect(await vary('/raw', method)).toEqual(['Accept', 'Origin', STORAGE_URLS_HEADER])
      expect(await vary('/error', method)).toContain(STORAGE_URLS_HEADER)
    }
    expect(await vary('/json', 'POST')).toEqual(['Origin'])
  })
})
