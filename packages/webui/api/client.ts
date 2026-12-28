import { hc } from 'hono/client'
import type { AppType } from '@shumai/api'
import { STORAGE_URLS_HEADER } from '@shumai/dtos'
import { useAuthStore } from '@/ui/stores/auth'

/**
 * Asks for local storage URLs that load from the address this page was opened on. A call can opt
 * out by setting the header itself.
 */
export const fetchWithRelativeStorageUrls = (input: RequestInfo | URL, init?: RequestInit) => {
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  )
  if (!headers.has(STORAGE_URLS_HEADER)) headers.set(STORAGE_URLS_HEADER, 'relative')
  return fetch(input, { ...init, headers })
}

const customFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const response = await fetchWithRelativeStorageUrls(input, init)

  if (response.status === 401) {
    const url = input.toString()
    // Don't redirect if we are already on login page, it's an auth request, or we are on a public share page
    if (
      !window.location.pathname.includes('/login') &&
      !window.location.pathname.includes('/signup') &&
      !window.location.pathname.includes('/reset-password') &&
      !window.location.pathname.startsWith('/share/') &&
      !url.includes('/api/auth') &&
      !url.includes('/api/authn')
    ) {
      useAuthStore.getState().clearAuth()
      window.location.href = '/login'
    }
  }

  return response
}

export const client = hc<AppType>('/', {
  fetch: customFetch,
  init: {
    credentials: 'include',
  },
})
