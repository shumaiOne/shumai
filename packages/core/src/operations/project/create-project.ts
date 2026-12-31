import { resolveTeamId } from '../team'
import { createProject } from '@shumai/operations'
import { AuditAction } from '@shumai/dtos'
import { Permission, ResourceType } from '@shumai/core/src/authz/authz'
import { projectService } from '@shumai/core/src/project/project'
import { asBadRequest } from '../errors'
import { implementOperation } from '../implement'

export const createProjectOp = implementOperation(createProject, {
  authz: async (input, ctx) => {
    const teamId = await resolveTeamId(input.teamId, ctx)
    return [{ permission: Permission.Edit, type: ResourceType.Team, id: teamId }]
  },
  prepare: async (input, ctx) => ({
    teamId: await resolveTeamId(input.teamId, ctx),
  }),
  execute: async (input, ctx, { teamId }) => {
    const project = await asBadRequest(() =>
      projectService.createProject(
        { id: ctx.userId },
        {
          teamId,
          name: input.name,
          coverImageKey: input.coverImageKey,
          enableNotification: input.enableNotification ?? true,
        },
      ),
    )
    return {
      id: project.id,
      name: project.name,
      teamId: project.teamId,
      rootFolderId: project.rootFolder ?? null,
    }
  },
  audit: (_input, output) => [
    {
      action: AuditAction.project_create,
      itemId: output.id,
      teamId: output.teamId,
      projectId: output.id,
    },
  ],
})
