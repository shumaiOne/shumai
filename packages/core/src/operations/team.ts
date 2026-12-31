import { HTTPException } from 'hono/http-exception'
import { teamService } from '@shumai/core/src/team/team'
import { badRequest } from './errors'
import type { OperationContext } from './context'

export async function resolveTeamId(
  inputTeamId: string | undefined,
  ctx: OperationContext,
): Promise<string> {
  if (inputTeamId) return inputTeamId
  if (ctx.teamId) return ctx.teamId

  const teams = await teamService.getUserTeams({
    userId: ctx.userId,
    pagination: { first: 2 },
  })
  if (teams.data.length === 1) return teams.data[0].id
  if (teams.data.length === 0) {
    throw new HTTPException(403, { message: 'User is not a member of any team' })
  }
  throw badRequest('Multiple teams found for user; specify teamId')
}
