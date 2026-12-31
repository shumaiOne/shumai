import { beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { projectService } from '@shumai/core/src/project/project'
import { kanbanService } from '@shumai/core/src/kanban/kanban'
import type { Operation } from '../implement'
import { runOperation } from '../run'
import type { OperationContext } from '../context'
import * as ops from './index'

describe('Kanban operations', () => {
  setupTestDbHooks()
  let owner: OperationContext
  let reviewer: OperationContext
  let outsider: OperationContext
  let teamId: string
  let projectId: string
  let assetId: string
  beforeEach(async () => {
    const user = await prisma.user.create({
      data: { name: 'Owner', email: 'kanban-owner@example.org' },
    })
    const member = await prisma.user.create({
      data: { name: 'Reviewer', email: 'kanban-reviewer@example.org' },
    })
    const other = await prisma.user.create({
      data: { name: 'Outside', email: 'kanban-other@example.org' },
    })
    const team = await prisma.team.create({
      data: {
        name: 'Board',
        members: {
          create: [
            { role: 'owner', userId: user.id },
            { role: 'reviewer', userId: member.id },
          ],
        },
      },
    })
    teamId = team.id
    owner = { userId: user.id, via: 'mcp', teamId }
    reviewer = { userId: member.id, via: 'cli', teamId }
    outsider = { userId: other.id, via: 'agent', teamId }
    const project = await projectService.createProject(user, { teamId, name: 'Launch' })
    projectId = project.id
    assetId = project.rootFolder!
  })
  const audit = async (
    action: string,
    itemId: string,
    user = owner,
    project: string | null = null,
  ) => {
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { action, itemId },
      orderBy: { id: 'desc' },
    })
    expect(row).toMatchObject({ teamId, projectId: project, userId: user.userId, via: user.via })
  }

  it('manages goals as owner and returns viewer-scoped counts', async () => {
    const goal = await runOperation(ops.createKanbanGoalOp, owner, {
      title: 'Release',
      description: 'Soon',
    })
    await audit('kanban_goal_create', goal.id)
    const task = await runOperation(ops.createKanbanTaskOp, owner, {
      title: 'Review',
      goalId: goal.id,
    })
    expect((await runOperation(ops.listKanbanGoalsOp, reviewer, {})).data).toContainEqual(
      expect.objectContaining({ id: goal.id, taskCount: 1 }),
    )
    const input = { goalId: goal.id }
    expect(await runOperation(ops.getKanbanGoalOp, reviewer, input)).toMatchObject({
      title: 'Release',
      taskCount: 1,
    })
    expect(
      await runOperation(ops.updateKanbanGoalOp, owner, {
        ...input,
        clearDescription: true,
        title: 'Released',
      }),
    ).toMatchObject({ title: 'Released', description: null })
    await audit('kanban_goal_update', goal.id)
    await expect(
      runOperation(ops.updateKanbanGoalOp, owner, {
        ...input,
        clearDescription: true,
        description: 'x',
      }),
    ).rejects.toMatchObject({ status: 400 })
    await runOperation(ops.deleteKanbanGoalOp, owner, input)
    await audit('kanban_goal_delete', goal.id)
    expect(
      (await prisma.kanbanTask.findUniqueOrThrow({ where: { id: task.id } })).goalId,
    ).toBeNull()
  })

  it('creates, filters, pages and updates tasks, checks stale moves and preserves scoped audits', async () => {
    const parent = await runOperation(ops.createKanbanTaskOp, owner, { title: 'Cut', projectId })
    const task = await runOperation(ops.createKanbanTaskOp, owner, {
      title: 'Review',
      projectId,
      parentIds: [parent.id],
      assigneeId: reviewer.userId,
      dueDate: '2027-01-02',
      priority: 'HIGH',
    })
    expect(task).toMatchObject({
      status: 'TODO',
      dependencyCount: 1,
      assignee: { id: reviewer.userId },
    })
    await audit('kanban_task_create', task.id, owner, projectId)
    const input = { taskId: task.id }
    expect(await runOperation(ops.getKanbanTaskOp, reviewer, input)).toMatchObject({
      dependencies: [{ id: parent.id }],
    })
    const page = await runOperation(ops.listKanbanTasksOp, reviewer, { projectId, first: 1 })
    expect(page.pageInfo).toMatchObject({
      total: 2,
      hasNextPage: true,
      endCursor: expect.any(String),
    })
    const next = await runOperation(ops.listKanbanTasksOp, reviewer, {
      projectId,
      first: 1,
      after: page.pageInfo.endCursor ?? undefined,
    })
    expect(next.pageInfo).toMatchObject({ hasNextPage: false, endCursor: null })
    expect(next.data[0].id).not.toBe(page.data[0].id)
    const filtered = await runOperation(ops.listKanbanTasksOp, reviewer, {
      priority: 'HIGH',
      assigneeId: reviewer.userId,
    })
    expect(filtered.data.map((t) => t.id)).toEqual([task.id])
    const moved = await runOperation(ops.updateKanbanTaskOp, reviewer, {
      ...input,
      status: 'BLOCKED',
      fromStatus: 'TODO',
      reason: 'Waiting',
      clearFields: ['dueDate', 'parentIds'],
    })
    expect(moved).toMatchObject({
      status: 'BLOCKED',
      dueDate: null,
      dependencyCount: 0,
      latestStatusEvent: { reason: 'Waiting' },
    })
    await audit('kanban_task_update', task.id, reviewer, projectId)
    await expect(
      runOperation(ops.updateKanbanTaskOp, reviewer, {
        ...input,
        status: 'DONE',
        fromStatus: 'TODO',
      }),
    ).rejects.toMatchObject({ status: 409 })
    await expect(
      runOperation(ops.updateKanbanTaskOp, owner, {
        ...input,
        clearFields: ['assigneeId'],
        assigneeId: owner.userId,
      }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(runOperation(ops.deleteKanbanTaskOp, reviewer, input)).rejects.toMatchObject({
      status: 403,
    })
    expect((await kanbanService.getTaskContext(task.id)).status).toBe('BLOCKED')
    expect(
      await prisma.auditLog.count({ where: { itemId: task.id, action: 'kanban_task_update' } }),
    ).toBe(1)
    expect(
      await prisma.auditLog.count({ where: { itemId: task.id, action: 'kanban_task_delete' } }),
    ).toBe(0)
    expect(await prisma.notification.count({ where: { type: 'kanban_task_deleted' } })).toBe(0)
    expect(
      await prisma.notification.findFirstOrThrow({
        where: { kanbanTaskId: task.id, type: 'kanban_task_assigned' },
      }),
    ).toMatchObject({ userId: reviewer.userId })
    await runOperation(ops.deleteKanbanTaskOp, owner, input)
    await audit('kanban_task_delete', task.id, owner, projectId)
    expect(await prisma.notification.count({ where: { type: 'kanban_task_deleted' } })).toBe(0)
    await expect(kanbanService.getTaskContext(task.id)).rejects.toMatchObject({ status: 404 })
  })

  it('enforces authorship, notifies stakeholders and returns comments and events', async () => {
    const task = await runOperation(ops.createKanbanTaskOp, owner, { title: 'Discuss', projectId })
    const input = { taskId: task.id }
    await expect(
      runOperation(ops.addKanbanCommentOp, reviewer, { ...input, body: ' ' }),
    ).rejects.toMatchObject({ status: 400 })
    const comment = await runOperation(ops.addKanbanCommentOp, reviewer, {
      ...input,
      body: 'Ready',
    })
    await audit('kanban_comment_create', comment.id, reviewer, projectId)
    expect((await runOperation(ops.listKanbanCommentsOp, owner, input)).data).toEqual([comment])
    expect((await runOperation(ops.listKanbanEventsOp, owner, input)).data).toContainEqual(
      expect.objectContaining({
        type: 'COMMENTED',
        actor: { id: reviewer.userId, name: 'Reviewer' },
      }),
    )
    expect(
      await prisma.notification.findFirstOrThrow({
        where: { kanbanTaskId: task.id, type: 'kanban_task_comment_created' },
      }),
    ).toMatchObject({ userId: owner.userId })
    const own = await runOperation(ops.addKanbanCommentOp, owner, { ...input, body: 'Approved' })
    await expect(
      runOperation(ops.deleteKanbanCommentOp, reviewer, { ...input, commentId: own.id }),
    ).rejects.toMatchObject({ status: 403 })
    await runOperation(ops.deleteKanbanCommentOp, reviewer, { ...input, commentId: comment.id })
    await audit('kanban_comment_delete', comment.id, reviewer, projectId)
    expect((await runOperation(ops.listKanbanCommentsOp, owner, input)).data).toEqual([own])
  })

  it('keeps linked project assets private when a participant can only read the task', async () => {
    const task = await runOperation(ops.createKanbanTaskOp, owner, {
      title: 'Deliver',
      assigneeId: reviewer.userId,
      assetIds: [assetId],
    })
    await prisma.teamMember.update({
      where: { teamIdUserId: { teamId, userId: reviewer.userId } },
      data: { scope: 'project' },
    })
    const input = { taskId: task.id }
    expect(await runOperation(ops.getKanbanTaskOp, reviewer, input)).toMatchObject({
      assets: [],
      assetCount: 0,
    })
    expect((await runOperation(ops.listKanbanTaskAssetsOp, reviewer, input)).data).toEqual([])
    expect((await runOperation(ops.listKanbanTasksOp, reviewer, {})).data[0].assetCount).toBe(0)
    await expect(
      runOperation(ops.unlinkKanbanTaskAssetOp, reviewer, { ...input, assetId }),
    ).rejects.toMatchObject({ status: 403 })
    await runOperation(ops.updateKanbanTaskOp, reviewer, { ...input, assetIds: [] })
    expect(
      (await runOperation(ops.listKanbanTaskAssetsOp, owner, input)).data.map((a) => a.id),
    ).toEqual([assetId])
  })

  it('links assets in both directions, validates every read before writing, and audits unlinking', async () => {
    const task = await runOperation(ops.createKanbanTaskOp, owner, { title: 'Deliver' })
    const input = { taskId: task.id }
    await expect(
      runOperation(ops.linkKanbanTaskAssetsOp, owner, { ...input, assetIds: [assetId, 'unknown'] }),
    ).rejects.toMatchObject({ status: 404 })
    expect(await prisma.kanbanTaskAsset.count({ where: input })).toBe(0)
    await runOperation(ops.linkKanbanTaskAssetsOp, owner, {
      ...input,
      assetIds: [assetId, assetId],
    })
    await audit('kanban_task_update', task.id)
    const assets = await runOperation(ops.listKanbanTaskAssetsOp, reviewer, input)
    expect(assets.data.map((a) => a.id)).toEqual([assetId])
    const linked = await runOperation(ops.listAssetKanbanTasksOp, reviewer, { assetId })
    expect(linked).toMatchObject({ total: 1, data: [{ id: task.id }] })
    await runOperation(ops.unlinkKanbanTaskAssetOp, owner, { ...input, assetId })
    expect(await prisma.kanbanTaskAsset.count({ where: input })).toBe(0)
    expect(
      await prisma.auditLog.count({ where: { itemId: task.id, action: 'kanban_task_update' } }),
    ).toBe(2)
  })

  it('rejects all unauthorized operations without writes, audits or notifications', async () => {
    const goal = await kanbanService.createGoal(teamId, { title: 'Goal' }, owner.userId, 'owner')
    const task = await kanbanService.createTask(teamId, { title: 'Task' }, owner.userId, 'owner')
    const comment = await kanbanService.addComment(task.id, owner.userId, 'Keep')
    const taskId = task.id
    const goalId = goal.id
    const denied: [Operation, OperationContext, unknown][] = [
      [ops.createKanbanGoalOp, reviewer, { title: 'Denied' }],
      [ops.updateKanbanGoalOp, reviewer, { goalId, title: 'Denied' }],
      [ops.deleteKanbanGoalOp, reviewer, { goalId }],
      [ops.getKanbanGoalOp, outsider, { goalId }],
      [ops.listKanbanGoalsOp, outsider, {}],
      [ops.createKanbanTaskOp, reviewer, { title: 'Denied' }],
      [ops.updateKanbanTaskOp, reviewer, { taskId, title: 'Denied' }],
      [ops.deleteKanbanTaskOp, reviewer, { taskId }],
      [ops.getKanbanTaskOp, outsider, { taskId }],
      [ops.listKanbanTasksOp, outsider, {}],
      [ops.addKanbanCommentOp, outsider, { taskId, body: 'Denied' }],
      [ops.deleteKanbanCommentOp, outsider, { taskId, commentId: comment.id }],
      [ops.listKanbanCommentsOp, outsider, { taskId }],
      [ops.listKanbanEventsOp, outsider, { taskId }],
      [ops.listKanbanTaskAssetsOp, outsider, { taskId }],
      [ops.linkKanbanTaskAssetsOp, reviewer, { taskId, assetIds: [assetId] }],
      [ops.unlinkKanbanTaskAssetOp, reviewer, { taskId, assetId }],
      [ops.listAssetKanbanTasksOp, outsider, { assetId }],
    ]
    for (const [op, ctx, input] of denied) {
      await expect(runOperation(op, ctx, input), op.definition.name).rejects.toMatchObject({
        status: 403,
      })
    }
    expect(
      await prisma.kanbanGoal.findMany({ where: { teamId }, select: { title: true } }),
    ).toEqual([{ title: 'Goal' }])
    expect(
      await prisma.kanbanTask.findMany({ where: { teamId }, select: { title: true } }),
    ).toEqual([{ title: 'Task' }])
    expect(
      await prisma.kanbanTaskComment.findMany({ where: { taskId }, select: { body: true } }),
    ).toEqual([{ body: 'Keep' }])
    expect(await prisma.kanbanTaskAsset.count({ where: { taskId } })).toBe(0)
    expect(
      await prisma.auditLog.count({ where: { teamId, action: { startsWith: 'kanban_' } } }),
    ).toBe(0)
    expect(await prisma.notification.count({ where: { teamId } })).toBe(0)
  })
})
