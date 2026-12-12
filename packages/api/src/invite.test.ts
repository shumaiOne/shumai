import { describe, expect, it, vi, beforeEach } from 'vitest'
import { Hono, type Context, type Next } from 'hono'
import inviteRoute from './invite'
import publicInviteRoute from './public-invite'
import { authzService, Permission, ResourceType } from '@shumai/core/src/authz/authz'
import { inviteService } from '@shumai/core/src/invite/invite'
import { notificationService } from '@shumai/core/src/notification/notification'

import { auditLogService } from '@shumai/core/src/auditLog/auditLog'

vi.mock('@shumai/core/src/invite/invite')
vi.mock('@shumai/core/src/notification/notification')
vi.mock('@shumai/core/src/authz/authz')
vi.mock('@shumai/core/src/auditLog/auditLog', () => ({
  auditLogService: {
    logAction: vi.fn().mockResolvedValue({}),
  },
}))

vi.mock('./middleware/auth', () => ({
  authMiddleware: async (
    c: Context<{ Variables: { user: { id: string; name: string } } }>,
    next: Next,
  ) => {
    c.set('user', { id: 'u1', name: 'Test User' })
    await next()
  },
}))

const getApp = () => {
  const app = new Hono<{ Variables: { user: { id: string; name: string } } }>()
    .route('/', publicInviteRoute)
    .use('*', async (c, next) => {
      c.set('user', { id: 'u1', name: 'Test User' })
      await next()
    })
    .route('/', inviteRoute)
  return app
}

describe('Invite API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(authzService.hasPermission).mockResolvedValue(undefined)
  })

  it('GET /invite/:code', async () => {
    const app = getApp()

    vi.mocked(inviteService.getInvite, { partial: true }).mockResolvedValue({
      code: 'code123',
      teamId: 't1',
      team: { name: 'My Team' },
      inviter: { name: 'Inviter' },
      role: 'editor',
      used: false,
    })

    const res = await app.request('/invite/code123')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      code: 'code123',
      role: 'editor',
      teamId: 't1',
      teamName: 'My Team',
      inviterName: 'Inviter',
      isUsed: false,
    })
  })

  it('POST /teams/:teamId/invite', async () => {
    const app = getApp()

    vi.mocked(inviteService.createTeamInvite, { partial: true }).mockResolvedValue({
      id: 'inv1',
      code: 'test-code',
      role: 'editor',
      teamId: 't1',
      team: { name: 'Team A' },
      inviter: { name: 'Inviter' },
      used: false,
    })

    const res = await app.request('/teams/t1/invite', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer fake',
      },
      body: JSON.stringify({ role: 'editor' }),
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      code: 'test-code',
      role: 'editor',
      teamId: 't1',
      teamName: 'Team A',
      inviterName: 'Inviter',
      isUsed: false,
    })
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.Team,
      id: 't1',
    })
    expect(inviteService.createTeamInvite).toHaveBeenCalledWith({
      teamId: 't1',
      role: 'editor',
      inviterId: 'u1',
    })
    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'invite_create',
      teamId: 't1',
      userId: 'u1',
      itemId: 'inv1',
    })
  })

  it('POST /projects/:projectId/invite', async () => {
    const app = getApp()

    vi.mocked(inviteService.createProjectInvite, { partial: true }).mockResolvedValue({
      id: 'inv2',
      code: 'proj-code',
      role: 'reviewer',
      teamId: 't1',
      team: { name: 'Team A' },
      project: { id: 'p1', name: 'Project A' },
      inviter: { name: 'Inviter' },
      used: false,
    })

    const res = await app.request('/projects/p1/invite', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer fake',
      },
      body: JSON.stringify({ role: 'reviewer' }),
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      code: 'proj-code',
      role: 'reviewer',
      teamId: 't1',
      teamName: 'Team A',
      projectId: 'p1',
      projectName: 'Project A',
      inviterName: 'Inviter',
      isUsed: false,
    })
    expect(authzService.hasPermission).toHaveBeenCalledWith({
      user: expect.anything(),
      permission: Permission.Admin,
      type: ResourceType.Project,
      id: 'p1',
    })
    expect(inviteService.createProjectInvite).toHaveBeenCalledWith({
      projectId: 'p1',
      role: 'reviewer',
      inviterId: 'u1',
    })
    expect(auditLogService.logAction).toHaveBeenCalledWith({
      action: 'invite_create',
      teamId: 't1',
      userId: 'u1',
      projectId: 'p1',
      itemId: 'inv2',
    })
  })

  it('POST /join (Team)', async () => {
    const app = getApp()

    vi.mocked(notificationService.create).mockResolvedValue(undefined)

    vi.mocked(inviteService.getInvite, { partial: true }).mockResolvedValue({
      code: 'code123',
      teamId: 't1',
      team: { name: 'Team A' },
      inviter: { name: 'Inviter' },
      used: false,
    })

    vi.mocked(inviteService.consumeInvite).mockResolvedValue(undefined)

    const res = await app.request('/join', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer fake',
      },
      body: JSON.stringify({ code: 'code123' }),
    })

    expect(res.status).toBe(200)
    expect(inviteService.consumeInvite).toHaveBeenCalledWith('code123', 'u1')
  })
})
