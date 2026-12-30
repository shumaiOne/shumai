import { Hono } from 'hono'
import { brandingService } from '@shumai/core/src/branding/branding'

const route = new Hono()
  .get('/branding', async (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json(await brandingService.get())
  })
  .get('/branding/manifest', async (c) => {
    const { displayName, logoUrl } = await brandingService.get()
    c.header('Cache-Control', 'no-cache')
    return c.json({
      name: displayName,
      // eslint-disable-next-line @typescript-eslint/naming-convention -- Web App Manifest
      short_name: displayName,
      description: displayName,
      scope: '/',
      // eslint-disable-next-line @typescript-eslint/naming-convention -- Web App Manifest
      start_url: '/?source=pwa',
      display: 'standalone',
      icons: [192, 512].map((size) => ({
        src: logoUrl
          ? logoUrl.replace('/logo?', '/icon/' + size + '?')
          : `/branding-default/${size}.png`,
        sizes: `${size}x${size}`,
        type: 'image/png',
      })),
    })
  })
  .get('/branding/icon/:size', async (c) => {
    const { buffer, contentType } = await brandingService.image(c.req.param('size'))
    return c.body(new Uint8Array(buffer), 200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
    })
  })
  .get('/branding/:asset{logo|sign-in-image}', async (c) => {
    const { buffer, contentType } = await brandingService.image(c.req.param('asset'))
    return c.body(new Uint8Array(buffer), 200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
    })
  })
export default route
