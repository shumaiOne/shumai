import { zValidator } from '@hono/zod-validator'
import { authzService, Permission, ResourceType } from '@shumai/core/src/authz/authz'
import { transcriptService } from '@shumai/core/src/transcript/transcript'
import type { User } from '@shumai/db'
import { generateTranscriptRequestSchema } from '@shumai/dtos'
import { Hono } from 'hono'

const route = new Hono<{ Variables: { user: User } }>()
  .get('/transcription/languages', async (c) => c.json(await transcriptService.listLanguages()))
  .post(
    '/files/:fileId/transcripts',
    zValidator('json', generateTranscriptRequestSchema),
    async (c) => {
      const assetId = c.req.param('fileId')
      await authzService.hasPermission({
        user: c.get('user'),
        permission: Permission.Edit,
        type: ResourceType.Asset,
        id: assetId,
      })

      const { language } = c.req.valid('json')
      const result = await transcriptService.generate(assetId, language ?? null)
      return c.json(result, result.kind === 'queued' || result.kind === 'busy' ? 202 : 200)
    },
  )
  .get('/files/:fileId/transcription-status', async (c) => {
    const assetId = c.req.param('fileId')
    await authzService.hasPermission({
      user: c.get('user'),
      permission: Permission.Edit,
      type: ResourceType.Asset,
      id: assetId,
    })
    return c.json(await transcriptService.getStatus(assetId))
  })

export default route
