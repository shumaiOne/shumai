export interface ObjectInfo {
  key: string
  size: number
  lastModified: Date
  contentType: string
  eTag: string
}

/**
 * Request header choosing how local storage URLs are returned: `relative` for paths that resolve
 * against the page address, anything else for absolute URLs.
 */
export const STORAGE_URLS_HEADER = 'X-Shumai-Storage-URLs'
