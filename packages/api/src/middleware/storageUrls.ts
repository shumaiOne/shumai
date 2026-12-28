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
    return
  }
  await next()
})
