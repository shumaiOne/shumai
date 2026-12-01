import type { EntryRecord } from '@earendil-works/pi-durable'
import type { AgentSessionLogs } from '@shumai/dtos'
import type { TypedResponse } from 'hono'

/** Pi records are already JSON; retain their public types without recursively remapping SDK schemas. */
export function agentEntriesResponse<T extends EntryRecord[] | AgentSessionLogs>(
  body: T,
): Response & TypedResponse<T, 200, 'json'> {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
  }) as Response & TypedResponse<T, 200, 'json'>
}
