import { useQuery } from '@tanstack/react-query'
import { client } from '@/ui/api/client'

export function useServerFeatures(enabled = true) {
  return useQuery({
    queryKey: ['signup-info'],
    enabled,
    queryFn: async () => {
      const res = await client.api['signup-info'].$get()
      if (!res.ok) return null
      return await res.json()
    },
    staleTime: 5 * 60 * 1000,
  })
}
