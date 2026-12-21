import type { Prisma } from '@shumai/db'

// Project-scoped members need membership or participation in a team task.
export function projectMemberTaskFilter(member: {
  id: string
  teamId: string
  userId: string
}): Prisma.KanbanTaskWhereInput {
  const { userId, teamId } = member
  return {
    teamId,
    OR: [
      { project: { members: { some: { teamMemberId: member.id } } } },
      {
        projectId: null,
        OR: [{ creatorId: userId }, { reporterId: userId }, { assigneeId: userId }],
      },
    ],
  }
}
