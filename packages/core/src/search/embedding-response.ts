import { z } from 'zod'
export const embeddingResponse = z.object({
  model: z.string().optional(),
  data: z.array(z.object({ embedding: z.array(z.number()).min(1) })).min(1),
  // eslint-disable-next-line @typescript-eslint/naming-convention -- OpenAI response field
  usage: z.object({ prompt_tokens: z.number().optional() }).optional(),
})
