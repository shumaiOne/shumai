import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { client } from '@/ui/api/client'
import { Button } from '@/ui/components/ui/button'
import { Input } from '@/ui/components/ui/input'
import { ScrollArea } from '@/ui/components/ui/scroll-area'
import { Switch } from '@/ui/components/ui/switch'
import { m } from '@/ui/paraglide/messages.js'

export function OperationsSettings({ teamId }: { teamId: string }) {
  const [search, setSearch] = useState('')
  const queryClient = useQueryClient()
  const queryKey = ['teams', teamId, 'operations']
  const team = client.api.teams[':teamId']
  const { data, isError } = useQuery({
    queryKey,
    queryFn: async () => {
      const res = await team.operations.$get({ param: { teamId } })
      if (!res.ok) throw new Error(m.failed_load_settings())
      return res.json()
    },
  })
  const update = useMutation({
    mutationFn: async (value: Record<string, boolean> | null) => {
      const res = await team.settings.$patch({
        param: { teamId },
        json: { key: 'operationOverrides', value },
      })
      if (!res.ok) throw new Error(m.failed_update_settings())
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
    onError: () => toast.error(m.failed_update_settings()),
  })

  if (isError)
    return (
      <p className="p-4 md:p-10" role="alert">
        {m.failed_load_settings()}
      </p>
    )
  if (!data) return <p className="p-4 md:p-10">{m.loading()}</p>

  const categories = new Map([
    ['project', m.projects()],
    ['asset', m.assets()],
    ['upload', m.uploads()],
    ['comment', m.comments()],
    ['metadata', m.operation_metadata()],
    ['version', m.versions()],
  ])
  const labels = { agent: m.operation_agent(), mcp: m.operation_mcp(), cli: m.operation_cli() }
  const query = search.trim().toLowerCase()
  const groups = new Map<string, typeof data>()
  for (const op of data) {
    const category = op.category
      ? (categories.get(op.category) ?? op.category)
      : m.operation_other()
    if (
      ![category, op.name, op.title, op.description].some((text) =>
        text.toLowerCase().includes(query),
      )
    )
      continue
    const group = groups.get(category) ?? []
    group.push(op)
    groups.set(category, group)
  }
  const configurable = data.filter((op) => op.surfaces.some((s) => s !== 'cli'))
  return (
    <ScrollArea className="h-full">
      <div className="mx-auto max-w-4xl space-y-5 p-4 md:p-10">
        <header>
          <h2 className="text-2xl font-bold text-foreground">{m.operations()}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{m.operation_scope()}</p>
          <p className="mt-2 text-sm text-muted-foreground">{m.operation_hint()}</p>
        </header>
        <div className="flex flex-wrap items-center gap-3">
          <Input
            type="search"
            className="min-w-40 flex-1"
            aria-label={m.operation_search()}
            placeholder={m.operation_search()}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {m.operation_count({
              enabled: configurable.filter((op) => op.enabled).length,
              total: configurable.length,
            })}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={
              update.isPending || !configurable.some((op) => op.enabled !== op.defaultEnabled)
            }
            onClick={() => update.mutate(null)}
          >
            {m.operation_reset()}
          </Button>
        </div>
        {!groups.size && <p className="text-muted-foreground">{m.operation_empty()}</p>}
        {Array.from(groups, ([category, items]) => (
          <section key={category} className="divide-y rounded-xl border bg-card">
            <h3 className="rounded-t-xl bg-muted/50 px-4 py-3 text-sm font-semibold">{category}</h3>
            {items.map((op) => (
              <div key={op.name} className="flex items-center gap-4 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <details>
                    <summary className="cursor-pointer text-sm font-medium">
                      {op.title}{' '}
                      <code className="ml-1 break-all text-xs font-normal text-muted-foreground">
                        {op.name}
                      </code>
                    </summary>
                    <p className="my-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                      {op.description}
                    </p>
                  </details>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {op.surfaces.map((surface) => (
                      <span
                        key={surface}
                        className="rounded border px-1.5 text-xs text-muted-foreground"
                      >
                        {labels[surface]}
                      </span>
                    ))}
                  </div>
                </div>
                {op.surfaces.some((s) => s !== 'cli') && (
                  <Switch
                    aria-label={op.title}
                    checked={op.enabled}
                    disabled={update.isPending}
                    onCheckedChange={(enabled) => update.mutate({ [op.name]: enabled })}
                  />
                )}
              </div>
            ))}
          </section>
        ))}
      </div>
    </ScrollArea>
  )
}
