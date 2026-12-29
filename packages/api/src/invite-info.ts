import { getPublicInviteUrl } from '@shumai/core/src/site-url'
import type { inviteService } from '@shumai/core/src/invite/invite'
import type { InviteInfo } from '@shumai/dtos'

export function mapToInviteInfo(
  inv: Awaited<ReturnType<typeof inviteService.getInvite>>,
): InviteInfo {
  if (inv.role === null) throw new Error('invite code has a missing role')
  const info: InviteInfo = {
    code: inv.code,
    publicUrl: getPublicInviteUrl(inv.code),
    role: inv.role,
    teamId: inv.teamId,
    teamName: inv.team.name,
    inviterName: inv.inviter.name,
    isUsed: inv.used,
  }

  if (inv.project) {
    info.projectId = inv.project.id
    info.projectName = inv.project.name
  }

  return info
}
