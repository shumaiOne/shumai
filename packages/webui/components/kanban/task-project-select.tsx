import { useEffect } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useInView } from 'react-intersection-observer'
import { client } from '@/ui/api/client'
import { m } from '@/ui/paraglide/messages.js'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectItem,
  SelectContent,
} from '@/ui/components/ui/select'
import { useTaskAccess } from './use-task-access'

interface Props {
  teamId: string
  value?: string | null
  name?: string
  onChange: (id: string | null) => void
  mode?: 'scope' | 'filter' | 'delivery'
  disabled?: boolean
}

export function TaskProjectSelect({
  teamId,
  value,
  name,
  onChange,
  mode = 'scope',
  disabled,
}: Props) {
  const { canEdit } = useTaskAccess(teamId)
  const { data, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['teams', teamId, 'kanban', 'projects'],
    initialPageParam: '',
    queryFn: async ({ pageParam }) => {
      const res = await client.api.teams[':teamId'].projects.$get({
        param: { teamId },
        query: { first: '20', after: pageParam || undefined },
      })
      if (!res.ok) throw new Error('Failed to fetch projects')
      return res.json()
    },
    getNextPageParam: (page) => page.pageInfo.cursor,
  })
  const projects = data?.pages.flatMap((page) => page.data) ?? []
  const { ref, inView } = useInView()
  const missing = value && !projects.some((p) => p.id === value)
  const needsName = missing && !name
  useEffect(() => {
    if ((inView || needsName) && hasNextPage && !isFetchingNextPage) void fetchNextPage()
  }, [inView, needsName, hasNextPage, isFetchingNextPage, fetchNextPage])
  const filter = mode === 'filter'
  const delivery = mode === 'delivery'
  const label = delivery
    ? m.select_project()
    : filter
      ? m.kanban_filter_project()
      : m.kanban_task_project()
  return (
    <Select
      disabled={disabled}
      value={value ?? (delivery ? '' : 'none')}
      onValueChange={(id) => onChange(id === 'none' ? null : id)}
    >
      <SelectTrigger
        aria-label={label}
        className={filter ? 'h-8 min-w-0 max-w-44 text-xs' : 'w-full text-xs'}
      >
        <SelectValue placeholder={label}>{missing ? name : undefined}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {!delivery && (filter || canEdit() || !value) && (
          <SelectItem value="none">{filter ? m.all_projects() : m.kanban_team_scope()}</SelectItem>
        )}
        {projects.map((p) => (
          <SelectItem key={p.id} value={p.id} disabled={mode === 'scope' && !canEdit(p.id)}>
            {p.name}
          </SelectItem>
        ))}
        {hasNextPage && <div ref={ref} className="h-1" />}
      </SelectContent>
    </Select>
  )
}
