import { describe, expect, it, vi, beforeEach } from 'vitest'
import { Hono, type Context, type Next } from 'hono'
import metadataRoute from './metadata'
import { metadataService } from '@shumai/core/src/metadata/metadata'
import { authzService, Permission, ResourceType } from '@shumai/core/src/authz/authz'

import { auditLogService } from '@shumai/core/src/auditLog/auditLog'

vi.mock('./middleware/auth', () => ({
  authMiddleware: async (
    c: Context<{ Variables: { user: { id: string; name: string } } }>,
    next: Next,
  ) => {
    c.set('user', { id: 'user1', name: 'Test User' })
    await next()
  },
}))

vi.mock('@shumai/core/src/authz/authz')
vi.mock('@shumai/core/src/metadata/metadata')
vi.mock('@shumai/core/src/project/project', () => ({
  projectService: {
    getProjectTeam: vi.fn().mockResolvedValue('t1'),
  },
}))
vi.mock('@shumai/core/src/auditLog/auditLog', () => ({
  auditLogService: {
    logAction: vi.fn().mockResolvedValue({}),
  },
}))

describe('metadata api', () => {
  const app = new Hono<{ Variables: { user: { id: string; name: string } } }>()
    .use('*', async (c, next) => {
      c.set('user', { id: 'user1', name: 'Test User' })
      await next()
    })
    .route('/', metadataRoute)

  beforeEach(() => {
    vi.restoreAllMocks()
    vi.mocked(authzService.hasPermission).mockResolvedValue(undefined)
  })

  it('GET /teams/:teamId/fields', async () => {
    const mockField = {
      id: 'id1',
      teamId: 't1',
      projectId: null,
      key: 'field1',
      scope: 'TEAM' as const,
      config: { name: 'Test Field', type: 'text' as const, autofillSource: 'CONTENT' as const },
      readOnly: false,
      description: 'desc',
    }

    vi.mocked(metadataService.listTeamFields).mockResolvedValue([mockField])

    const res = await app.request('/teams/t1/fields')

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveLength(1)
    expect(json[0].id).toBe('field1')
    expect(json[0].config.name).toBe('Test Field')
    expect(json[0].config.autofillSource).toBe('CONTENT')
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Read,
      type: ResourceType.Team,
      id: 't1',
    })
  })

  it('displays the key for legacy fields with no configuration', async () => {
    vi.mocked(metadataService.listTeamFields).mockResolvedValue([
      {
        id: 'field',
        key: 'legacy',
        scope: 'TEAM',
        config: null,
        teamId: 't1',
        projectId: null,
        readOnly: false,
        description: '',
      },
    ])
    const res = await app.request('/teams/t1/fields')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject([
      { id: 'legacy', config: { name: 'legacy', type: 'text' } },
    ])
  })

  it('POST /teams/:teamId/fields', async () => {
    const mockField = {
      key: 'newfield',
      scope: 'TEAM' as const,
      config: { name: 'New Field', type: 'text' as const, autofillSource: 'CONTENT' as const },
      readOnly: false,
      description: 'desc',
    }

    vi.mocked(metadataService.createTeamField, { partial: true }).mockResolvedValue(mockField)

    const res = await app.request('/teams/t1/fields', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: { name: 'New Field', type: 'text' as const, autofillSource: 'CONTENT' as const },
        description: 'desc',
      }),
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.id).toBe('newfield')
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.Team,
      id: 't1',
    })
    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'metadata_field_create',
      teamId: 't1',
      userId: 'user1',
      itemId: 'newfield',
    })
  })

  it('GET /projects/:projectId/fields', async () => {
    const mockField = {
      id: 'id1',
      teamId: 't1',
      projectId: null,
      key: 'field1',
      scope: 'PROJECT' as const,
      config: { name: 'Project Field', type: 'text' as const, autofillSource: 'NONE' as const },
      readOnly: false,
      description: 'desc',
    }

    vi.mocked(metadataService.listProjectFields).mockResolvedValue([
      { field: mockField, visible: true },
    ])

    const res = await app.request('/projects/p1/fields')

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveLength(1)
    expect(json[0].id).toBe('field1')
    expect(json[0].visible).toBe(true)
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Read,
      type: ResourceType.Project,
      id: 'p1',
    })
  })

  it('PATCH /projects/:projectId/fields/order', async () => {
    vi.mocked(metadataService.updateProjectFieldsOrder).mockResolvedValue(undefined)

    const res = await app.request('/projects/p1/fields/order', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([{ fieldId: 'field1', visible: true }]),
    })

    expect(res.status).toBe(204)
    expect(metadataService.updateProjectFieldsOrder).toHaveBeenCalledWith('user1', 'p1', [
      { fieldId: 'field1', visible: true },
    ])
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.Project,
      id: 'p1',
    })
  })

  it('DELETE /fields/:fieldId', async () => {
    vi.mocked(metadataService.getFieldByKey, { partial: true }).mockResolvedValue({
      key: 'f1',
      teamId: 't1',
    })

    vi.mocked(metadataService.deleteTeamField).mockResolvedValue(undefined)

    const res = await app.request('/fields/f1', {
      method: 'DELETE',
    })

    expect(res.status).toBe(204)
    expect(metadataService.deleteTeamField).toHaveBeenCalledWith('t1', 'f1')
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.MetadataField,
      id: 'f1',
    })
    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'metadata_field_delete',
      teamId: 't1',
      userId: 'user1',
      projectId: undefined,
      itemId: 'f1',
    })
  })

  it('PUT /fields/:fieldId', async () => {
    const mockField = {
      key: 'f1',
      scope: 'TEAM' as const,
      config: { name: 'Updated Field', type: 'text' as const, autofillSource: 'CONTENT' as const },
      readOnly: false,
      description: 'desc',
      teamId: 't1',
    }

    vi.mocked(metadataService.getFieldByKey, { partial: true }).mockResolvedValue(mockField)
    vi.mocked(metadataService.updateTeamField, { partial: true }).mockResolvedValue(mockField)

    const res = await app.request('/fields/f1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: {
          name: 'Updated Field',
          type: 'text' as const,
          autofillSource: 'CONTENT' as const,
        },
        description: 'desc',
      }),
    })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.id).toBe('f1')
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.MetadataField,
      id: 'f1',
    })
    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'metadata_field_update',
      teamId: 't1',
      userId: 'user1',
      projectId: undefined,
      itemId: 'f1',
    })
  })
})
