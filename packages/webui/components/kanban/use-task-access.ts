import { useQuery } from '@tanstack/react-query'
import { client } from '@/ui/api/client'

export function useTaskAccess(teamId: string) {
  const { data: me, isLoading } = useQuery({
    queryKey: ['teams', teamId, 'me'],
    queryFn: async () => {
      const res = await client.api.teams[':teamId'].me.$get({ param: { teamId } })
      if (!res.ok) throw new Error('Failed to fetch membership')
      return res.json()
    },
    enabled: !!teamId,
  })
  const teamRole = me?.scope === 'project' ? undefined : me?.role
  const roleFor = (projectId?: string | null) =>
    me?.projectRoles?.find((p) => p.projectId === projectId)?.role ?? teamRole
  const canEdit = (projectId?: string | null) =>
    ['owner', 'editor'].includes(roleFor(projectId) ?? '')
  const firstEditable = me?.projectRoles?.find((p) => canEdit(p.projectId))?.projectId
  return { me, isLoading, teamRole, roleFor, canEdit, firstEditable }
}

export function useTaskMembers(teamId: string, projectId?: string | null) {
  const { data = [] } = useQuery({
    queryKey: ['teams', teamId, 'kanban', 'members', projectId],
    queryFn: async () => {
      const res = projectId
        ? await client.api.projects[':projectId'].members.$get({
            param: { projectId },
            query: { includeAgents: 'false' },
          })
        : await client.api.teams[':teamId'].members.$get({
            param: { teamId },
            query: { includeAgents: 'false' },
          })
      if (!res.ok) throw new Error('Failed to load members')
      return res.json()
    },
    enabled: !!teamId,
  })
  return data
}
