import type { ShareLinkInfo } from '@shumai/dtos'

export function getShareUrl(share: ShareLinkInfo): string {
  return share.publicUrl ?? `${window.location.origin}/share/${share.id}`
}
