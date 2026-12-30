import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { PublicBranding } from '@shumai/dtos'
import { client } from '@/ui/api/client'
import { ShumaiLogo } from './ui/icons'

const defaults: PublicBranding = { displayName: 'Shumai', hasCustomName: false }
const BrandingContext = createContext<Pick<UseQueryResult<PublicBranding>, 'data' | 'isPending'>>({
  data: undefined,
  isPending: false,
})
export const useBrandingState = () => useContext(BrandingContext)
export const useBranding = () => useBrandingState().data ?? defaults
export const brandingQueryKey = ['branding'] as const

export function BrandingProvider({ children }: { children: ReactNode }) {
  const branding = useQuery({
    queryKey: brandingQueryKey,
    queryFn: async ({ signal }): Promise<PublicBranding> => {
      const response = await client.api.branding.$get(
        {},
        { init: { signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]) } },
      )
      if (!response.ok) throw new Error(response.statusText)
      return response.json()
    },
    staleTime: 60000,
    notifyOnChangeProps: ['data', 'isPending'],
    retry: false,
    networkMode: 'always',
  })
  const data = branding.data ?? defaults
  useEffect(() => {
    if (!location.pathname.startsWith('/print/')) document.title = data.displayName
    const restore: Array<() => void> = []
    function replace(element: Element, attr: string, value: string) {
      const old = element.getAttribute(attr)
      if (!old) return
      restore.push(() => element.setAttribute(attr, old))
      element.setAttribute(attr, value)
    }
    if (data.logoUrl || data.hasCustomName) {
      const manifest = document.querySelector('link[rel="manifest"]')
      if (manifest) replace(manifest, 'href', '/api/branding/manifest')
    }
    const logoUrl = data.logoUrl
    if (logoUrl) {
      const icon = (size: number) => logoUrl.replace('/logo?', '/icon/' + size + '?')
      for (const link of document.querySelectorAll(
        'link[rel~="icon"],link[rel="apple-touch-icon"]',
      )) {
        const size = Number(link.getAttribute('sizes')?.split('x')[0])
        replace(
          link,
          'href',
          icon(link.getAttribute('rel') === 'apple-touch-icon' ? 180 : size || 32),
        )
        replace(link, 'type', 'image/png')
      }
      const tile = document.querySelector('meta[name="msapplication-TileImage"]')
      if (tile) replace(tile, 'content', icon(192))
      const config = document.querySelector('meta[name="msapplication-config"]')
      if (config) replace(config, 'content', 'none')
    }
    return () => restore.forEach((fn) => fn())
  }, [data])
  return <BrandingContext.Provider value={branding}>{children}</BrandingContext.Provider>
}

export function BrandLogo({ className }: { className?: string }) {
  const { logoUrl, displayName } = useBranding()
  const [failed, setFailed] = useState<string>()
  return logoUrl && failed !== logoUrl ? (
    <img alt={displayName} src={logoUrl} className={className} onError={() => setFailed(logoUrl)} />
  ) : (
    <ShumaiLogo className={className} role="img" aria-label={displayName} />
  )
}
