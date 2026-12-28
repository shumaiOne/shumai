import { withRelativeStorageUrls } from '@shumai/core/src/s3/storage-url-mode'
import { STORAGE_URLS_HEADER } from '@shumai/dtos'
import { createMiddleware } from 'hono/factory'

/**
 * Lets the Web UI ask for local storage URLs without a host. Every other client keeps receiving
 * absolute URLs built from the configured endpoint.
 */
export const storageUrlsMiddleware = createMiddleware(async (c, next) => {
  if (c.req.header(STORAGE_URLS_HEADER) === 'relative') {
    await withRelativeStorageUrls(next)
  } else {
    await next()
  }

  // Caches must keep the two formats apart, also when the header was not sent. Set afterwards, as
  // headers prepared earlier are dropped when a handler returns its own `Response`.
  if (c.req.method === 'GET' || c.req.method === 'HEAD') {
    c.header('Vary', STORAGE_URLS_HEADER, { append: true })
  }
})
