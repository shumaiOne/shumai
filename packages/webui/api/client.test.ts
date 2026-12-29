import { STORAGE_URLS_HEADER } from '@shumai/dtos'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithRelativeStorageUrls } from './client'

describe('fetchWithRelativeStorageUrls', () => {
  const fetchMock = vi.fn<(...args: Parameters<typeof fetch>) => Promise<Response>>(
    async () => new Response(),
  )
  const sentHeaders = () => new Headers(fetchMock.mock.calls[0][1]?.headers)

  beforeEach(() => {
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('asks for relative URLs and keeps the other headers', async () => {
    await fetchWithRelativeStorageUrls('/api/x', { headers: { 'x-share-password': 'secret' } })
    expect(sentHeaders().get(STORAGE_URLS_HEADER)).toBe('relative')
    expect(sentHeaders().get('x-share-password')).toBe('secret')
  })

  it('keeps headers carried by a Request, including an opt-out', async () => {
    const headers = { 'x-share-password': 'secret', [STORAGE_URLS_HEADER]: 'absolute' }
    await fetchWithRelativeStorageUrls(new Request('http://localhost/api/x', { headers }))
    expect(sentHeaders().get(STORAGE_URLS_HEADER)).toBe('absolute')
    expect(sentHeaders().get('x-share-password')).toBe('secret')
  })
})
