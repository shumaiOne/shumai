import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { uploadService, UploadSizeError } from '@shumai/core/src/upload/upload'
import {
  abortUploadRequestSchema,
  confirmFileUploadRequestSchema,
  createUploadTaskRequestSchema,
  localUploadQuerySchema,
  s3SignRequestSchema,
} from '@shumai/dtos'
import { paginationParamsSchema, AuditAction } from '@shumai/dtos'
import { authzService, Permission, ResourceType } from '@shumai/core/src/authz/authz'
import { notificationService } from '@shumai/core/src/notification/notification'
import { auditLogService } from '@shumai/core/src/auditLog/auditLog'
import { assetService } from '@shumai/core/src/asset/asset'
import { NotificationType } from '@shumai/db'
import { getStorageBackend, s3Service, verifyLocalUrlSignature } from '@shumai/core/src/s3/s3'
import type { Prisma } from '@shumai/db'

type User = Prisma.UserGetPayload<Record<string, never>>

export const localUploadRoute = new Hono().put(
  '/upload/local',
  zValidator('query', localUploadQuerySchema),
  async (c) => {
    if (getStorageBackend() !== 'local') {
      return c.text('Not found', 404)
    }

    const { bucket, key, Signature, Expires } = c.req.valid('query')

    if (!verifyLocalUrlSignature(bucket, key, Signature, Expires)) {
      return c.text('Invalid or expired signature', 403)
    }

    const contentType = c.req.header('Content-Type')
    let finalContentType = contentType
    const contentLength = parseInt(c.req.header('Content-Length') || '0', 10)

    if (contentType?.includes('multipart/form-data')) {
      const body = await c.req.parseBody()
      const file = body['file'] as File
      if (!file) {
        return c.text('No file uploaded', 400)
      }
      finalContentType = file.type || 'application/octet-stream'
      const payload =
        typeof file.stream === 'function' ? file.stream() : Buffer.from(await file.arrayBuffer())
      await s3Service.putObject(bucket, key, payload, file.size, finalContentType)
    } else {
      const body = c.req.raw.body ?? (await c.req.arrayBuffer())
      await s3Service.putObject(bucket, key, body, contentLength, finalContentType)
    }

    return c.json({ success: true })
  },
)

const route = new Hono<{ Variables: { user: User } }>()
  .get('/teams/:teamId/upload/tasks', zValidator('query', paginationParamsSchema), async (c) => {
    const teamId = c.req.param('teamId')
    const user = c.get('user')
    const params = c.req.valid('query')

    await authzService.hasPermission({
      user,
      permission: Permission.Read,
      type: ResourceType.Team,
      id: teamId,
    })

    const tasks = await uploadService.listUploadTasks(user.id, params)
    return c.json(tasks)
  })
  .post(
    '/teams/:teamId/upload/tasks',
    zValidator('json', createUploadTaskRequestSchema),
    async (c) => {
      const user = c.get('user')
      const req = c.req.valid('json')

      await authzService.hasPermission({
        user,
        permission: Permission.Edit,
        type: ResourceType.Asset,
        id: req.parentId,
      })

      try {
        return c.json(await uploadService.createUploadTask(user.id, req), 200)
      } catch (error) {
        if (error instanceof UploadSizeError) {
          return c.json(
            { code: 'FILE_TOO_LARGE' as const, maxSize: error.maxSize, files: error.files },
            413,
          )
        }
        throw error
      }
    },
  )
  .patch(
    '/teams/:teamId/upload/tasks/:taskId',
    zValidator('json', confirmFileUploadRequestSchema),
    async (c) => {
      const teamId = c.req.param('teamId')
      const taskId = c.req.param('taskId')
      const user = c.get('user')
      const req = c.req.valid('json')

      await authzService.hasPermission({
        user,
        permission: Permission.Edit,
        type: ResourceType.Asset,
        id: req.fileId,
      })

      await uploadService.confirmFileUpload(user.id, taskId, req)

      if (!req.errorMessage) {
        const context = await assetService.getAssetContext(req.fileId)

        await notificationService.create({
          type: NotificationType.successful_file_uploaded,
          teamId: teamId,
          projectId: context.projectId,
          creatorId: user.id,
          assetId: req.fileId,
          taskId: taskId,
        })

        await auditLogService.logAction({
          action: AuditAction.file_create,
          teamId: teamId,
          userId: user.id,
          projectId: context.projectId,
          itemId: req.fileId,
        })
      }

      return c.json({ success: true })
    },
  )
  .post('/teams/:teamId/upload/sign', zValidator('json', s3SignRequestSchema), async (c) => {
    const teamId = c.req.param('teamId')
    const user = c.get('user')
    const req = c.req.valid('json')

    await authzService.hasPermission({
      user,
      permission: Permission.Edit,
      type: ResourceType.Asset,
      id: req.fileId,
    })

    const resp = await uploadService.signS3Upload(teamId, user.id, req)
    return c.json(resp)
  })
  .post(
    '/teams/:teamId/upload/tasks/:taskId/abort',
    zValidator('json', abortUploadRequestSchema),
    async (c) => {
      const teamId = c.req.param('teamId')
      const taskId = c.req.param('taskId')
      const user = c.get('user')
      const req = c.req.valid('json')

      await authzService.hasPermission({
        user,
        permission: Permission.Edit,
        type: ResourceType.Asset,
        id: req.fileId,
      })

      const resp = await uploadService.abortUpload(teamId, user.id, taskId, req)
      return c.json(resp)
    },
  )
  .post('/teams/:teamId/upload/tasks/:taskId/cancel', async (c) => {
    const teamId = c.req.param('teamId')
    const taskId = c.req.param('taskId')
    const user = c.get('user')

    await authzService.hasPermission({
      user,
      permission: Permission.Edit,
      type: ResourceType.Team,
      id: teamId,
    })

    const resp = await uploadService.cancelUploadTask(teamId, user.id, taskId)
    return c.json(resp)
  })

export default route
