import { mediaFixture } from '@shumai/db/test'
import { describe, it, expect } from 'vitest'
import { prisma } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { KanbanTaskStatus, KanbanTaskPriority, KanbanTaskEventType } from '@shumai/db/enums'
import { UNASSIGNED_GOAL_ID } from '@shumai/dtos'
import { kanbanService } from './kanban'

describe('KanbanService', () => {
  setupTestDbHooks()

  async function setupTeamAndUsers() {
    const owner = await prisma.user.create({
      data: { name: 'Team Owner', email: 'owner@example.com' },
    })
    const editor = await prisma.user.create({
      data: { name: 'Team Editor', email: 'editor@example.com' },
    })
    const reviewer = await prisma.user.create({
      data: { name: 'Team Reviewer', email: 'reviewer@example.com' },
    })

    const team = await prisma.team.create({
      data: {
        name: 'Kanban Core Team',
        settings: {
          transcode: { videoStrategy: 'best_match' },
        },
      },
    })

    await prisma.teamMember.createMany({
      data: [
        { teamId: team.id, userId: owner.id, role: 'owner', scope: 'team' },
        { teamId: team.id, userId: editor.id, role: 'editor', scope: 'team' },
        { teamId: team.id, userId: reviewer.id, role: 'reviewer', scope: 'team' },
      ],
    })

    return { team, owner, editor, reviewer }
  }

  // --------------------------------------------------------------------------
  // Goals
  // --------------------------------------------------------------------------
  describe('Goals', () => {
    it('creates, lists, updates, and deletes goals including unassigned record', async () => {
      const { team, owner, editor } = await setupTeamAndUsers()

      // When no custom goals exist, listGoals returns only the unassigned goal record with taskCount 0
      const initialGoals = await kanbanService.listGoals(team.id)
      expect(initialGoals.length).toBe(1)
      expect(initialGoals[0].id).toBe(UNASSIGNED_GOAL_ID)
      expect(initialGoals[0].taskCount).toBe(0)

      // Create an unassigned task (no goalId)
      const unassignedTask = await kanbanService.createTask(
        team.id,
        { title: 'Unassigned Task' },
        editor.id,
        'editor',
      )

      const goalsWithUnassignedTask = await kanbanService.listGoals(team.id)
      expect(goalsWithUnassignedTask.length).toBe(1)
      expect(goalsWithUnassignedTask[0].id).toBe(UNASSIGNED_GOAL_ID)
      expect(goalsWithUnassignedTask[0].taskCount).toBe(1)

      const goal = await kanbanService.createGoal(
        team.id,
        {
          title: 'Q3 Launch Release',
          description: 'Ship all core kanban features',
        },
        owner.id,
        'owner',
      )

      expect(goal).toBeDefined()
      expect(goal.title).toBe('Q3 Launch Release')
      expect(goal.taskCount).toBe(0)

      // Create a task under this goal
      const assignedTask = await kanbanService.createTask(
        team.id,
        {
          title: 'Design Wireframes',
          goalId: goal.id,
        },
        editor.id,
        'editor',
      )

      // Get goals: should return [unassignedGoal, customGoal]
      const listedGoals = await kanbanService.listGoals(team.id)
      expect(listedGoals.length).toBe(2)
      expect(listedGoals[0].id).toBe(UNASSIGNED_GOAL_ID)
      expect(listedGoals[0].taskCount).toBe(1)
      expect(listedGoals[1].id).toBe(goal.id)
      expect(listedGoals[1].taskCount).toBe(1)

      // Filtering tasks with goalId = UNASSIGNED_GOAL_ID
      const unassignedTasksList = await kanbanService.listTasks(team.id, {
        goalId: UNASSIGNED_GOAL_ID,
      })
      expect(unassignedTasksList.data.length).toBe(1)
      expect(unassignedTasksList.data[0].id).toBe(unassignedTask.id)

      // Filtering tasks with custom goalId
      const assignedTasksList = await kanbanService.listTasks(team.id, {
        goalId: goal.id,
      })
      expect(assignedTasksList.data.length).toBe(1)
      expect(assignedTasksList.data[0].id).toBe(assignedTask.id)

      // Update goal
      const updated = await kanbanService.updateGoal(
        goal.id,
        { title: 'Q3 Launch Release Updated' },
        'owner',
      )
      expect(updated.title).toBe('Q3 Launch Release Updated')

      // Should reject updating unassigned goal
      await expect(
        kanbanService.updateGoal(UNASSIGNED_GOAL_ID, { title: 'Illegal' }, 'owner'),
      ).rejects.toThrow('Cannot edit or delete the unassigned goal')

      // Should reject deleting unassigned goal
      await expect(kanbanService.deleteGoal(UNASSIGNED_GOAL_ID, 'owner')).rejects.toThrow(
        'Cannot edit or delete the unassigned goal',
      )

      // Delete custom goal
      await kanbanService.deleteGoal(goal.id, 'owner')
      const afterDelete = await kanbanService.listGoals(team.id)
      // Only unassigned record remains, now with 2 unassigned tasks (since assignedTask's goal was set to null on delete)
      expect(afterDelete.length).toBe(1)
      expect(afterDelete[0].id).toBe(UNASSIGNED_GOAL_ID)
      expect(afterDelete[0].taskCount).toBe(2)
    })
  })

  // --------------------------------------------------------------------------
  // Tasks CRUD & Status
  // --------------------------------------------------------------------------
  describe('Tasks CRUD & Permissions', () => {
    it('allows owners and editors to create tasks and starts in TODO', async () => {
      const { team, owner, editor } = await setupTeamAndUsers()

      // Owner can create Agent Task
      const agentTask = await kanbanService.createTask(
        team.id,
        {
          title: 'AI Task 1',
          isAgentTask: true,
        },
        owner.id,
        'owner',
      )
      expect(agentTask.isAgentTask).toBe(true)
      expect(agentTask.status).toBe(KanbanTaskStatus.TODO)

      // Editor can create Agent Task
      const editorAgentTask = await kanbanService.createTask(
        team.id,
        {
          title: 'Editor AI Task',
          isAgentTask: true,
        },
        editor.id,
        'editor',
      )
      expect(editorAgentTask.isAgentTask).toBe(true)
      expect(editorAgentTask.status).toBe(KanbanTaskStatus.TODO)

      // Editor can create Standard Task
      const manualTask = await kanbanService.createTask(
        team.id,
        {
          title: 'Manual Task 1',
          isAgentTask: false,
        },
        editor.id,
        'editor',
      )
      expect(manualTask.isAgentTask).toBe(false)
      expect(manualTask.status).toBe(KanbanTaskStatus.TODO)
    })
  })

  // --------------------------------------------------------------------------
  // DAG Cycles & Dependencies
  // --------------------------------------------------------------------------
  describe('DAG Cycle Detection', () => {
    it('prevents self dependency and circular dependency chains', async () => {
      const { team, editor } = await setupTeamAndUsers()

      const taskA = await kanbanService.createTask(team.id, { title: 'A' }, editor.id, 'editor')
      const taskB = await kanbanService.createTask(team.id, { title: 'B' }, editor.id, 'editor')
      const taskC = await kanbanService.createTask(team.id, { title: 'C' }, editor.id, 'editor')

      // Self dependency
      await expect(kanbanService.setDependencies(taskA.id, [taskA.id], editor.id)).rejects.toThrow()

      // Chain: A -> B -> C (B depends on A, C depends on B)
      await kanbanService.setDependencies(taskB.id, [taskA.id], editor.id)
      await kanbanService.setDependencies(taskC.id, [taskB.id], editor.id)

      // Attempt cycle: A depends on C (would create A -> B -> C -> A)
      await expect(kanbanService.setDependencies(taskA.id, [taskC.id], editor.id)).rejects.toThrow(
        /Circular dependency detected/,
      )

      // Remove dependency of C on B
      await kanbanService.setDependencies(taskC.id, [], editor.id)

      // Now A can depend on C since chain is broken
      await kanbanService.setDependencies(taskA.id, [taskC.id], editor.id)
    })

    it('syncs parent dependencies via setDependencies and updateTask', async () => {
      const { team, editor } = await setupTeamAndUsers()

      const task1 = await kanbanService.createTask(
        team.id,
        { title: 'Parent 1' },
        editor.id,
        'editor',
      )
      const task2 = await kanbanService.createTask(
        team.id,
        { title: 'Parent 2' },
        editor.id,
        'editor',
      )
      const task3 = await kanbanService.createTask(
        team.id,
        { title: 'Parent 3' },
        editor.id,
        'editor',
      )
      const child = await kanbanService.createTask(team.id, { title: 'Child' }, editor.id, 'editor')

      // Set initial parents [task1, task2]
      await kanbanService.setDependencies(child.id, [task1.id, task2.id], editor.id)
      let detail = await kanbanService.getTask(child.id)
      expect(detail.dependencies.map((d) => d.id).sort()).toEqual([task1.id, task2.id].sort())

      // Update parents to [task2, task3] via updateTask (removes task1, adds task3)
      await kanbanService.updateTask(
        child.id,
        { parentIds: [task2.id, task3.id] },
        editor.id,
        'editor',
      )
      detail = await kanbanService.getTask(child.id)
      expect(detail.dependencies.map((d) => d.id).sort()).toEqual([task2.id, task3.id].sort())

      // Clear parents
      await kanbanService.updateTask(child.id, { parentIds: [] }, editor.id, 'editor')
      detail = await kanbanService.getTask(child.id)
      expect(detail.dependencies.length).toBe(0)
    })
  })

  // --------------------------------------------------------------------------
  // Task Listing with Status Event
  // --------------------------------------------------------------------------
  describe('Task Listing and Status Event Details', () => {
    it('attaches latestStatusEvent and filters by isAgentTask, status, goal', async () => {
      const { team, owner, editor } = await setupTeamAndUsers()

      const goal = await kanbanService.createGoal(team.id, { title: 'Q3 Goal' }, owner.id, 'owner')

      const task1 = await kanbanService.createTask(
        team.id,
        {
          title: 'Manual 1',
          isAgentTask: false,
          goalId: goal.id,
          priority: KanbanTaskPriority.HIGH,
        },
        editor.id,
        'editor',
      )
      const task2 = await kanbanService.createTask(
        team.id,
        { title: 'Agent 1', isAgentTask: true },
        owner.id,
        'owner',
      )

      // Filter by isAgentTask: false
      const manualList = await kanbanService.listTasks(team.id, { isAgentTask: false })
      expect(manualList.data.length).toBe(1)
      expect(manualList.data[0].id).toBe(task1.id)
      expect(manualList.data[0].latestStatusEvent).toBeDefined()

      // Filter by goalId
      const goalList = await kanbanService.listTasks(team.id, { goalId: goal.id })
      expect(goalList.data.length).toBe(1)
      expect(goalList.data[0].id).toBe(task1.id)

      // Filter by isAgentTask: true
      const agentList = await kanbanService.listTasks(team.id, { isAgentTask: true })
      expect(agentList.data.length).toBe(1)
      expect(agentList.data[0].id).toBe(task2.id)
    })

    it('deletes tasks properly with permissions', async () => {
      const { team, owner, editor, reviewer } = await setupTeamAndUsers()

      const otherEditor = await prisma.user.create({
        data: { name: 'Other Editor', email: 'other-editor-del@example.com' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: otherEditor.id, role: 'editor', scope: 'team' },
      })

      const task = await kanbanService.createTask(
        team.id,
        {
          title: 'Task to Delete',
          isAgentTask: false,
          reporterId: reviewer.id,
          assigneeId: otherEditor.id,
        },
        editor.id,
        'editor',
      )

      // Other editor (who is assignee, not creator/reporter/owner) cannot delete
      await expect(kanbanService.deleteTask(task.id, otherEditor.id, 'editor')).rejects.toThrow(
        /Only team owners, task creators, or reporters can delete tasks/,
      )

      // Reporter (reviewer) CAN delete
      const deletedByReporter = await kanbanService.deleteTask(task.id, reviewer.id, 'reviewer')
      expect(deletedByReporter.id).toBe(task.id)

      // Confirm deleted from db
      const fromDb = await prisma.kanbanTask.findUnique({ where: { id: task.id } })
      expect(fromDb).toBeNull()

      // Creator (editor) can delete their own task
      const task2 = await kanbanService.createTask(
        team.id,
        { title: 'Task 2 to Delete' },
        editor.id,
        'editor',
      )
      const deletedByCreator = await kanbanService.deleteTask(task2.id, editor.id, 'editor')
      expect(deletedByCreator.id).toBe(task2.id)

      // Owner can delete any task
      const task3 = await kanbanService.createTask(
        team.id,
        { title: 'Task 3 to Delete' },
        editor.id,
        'editor',
      )
      const deletedByOwner = await kanbanService.deleteTask(task3.id, owner.id, 'owner')
      expect(deletedByOwner.id).toBe(task3.id)
    })

    it('defaults reporterId to creatorId when not explicitly provided', async () => {
      const { team, editor } = await setupTeamAndUsers()

      const task = await kanbanService.createTask(
        team.id,
        { title: 'Task without explicit reporter' },
        editor.id,
        'editor',
      )

      expect(task.reporter).toBeDefined()
      expect(task.reporter?.id).toBe(editor.id)
    })
  })

  // --------------------------------------------------------------------------
  // Unified Status Transitions & Permissions
  // --------------------------------------------------------------------------
  describe('Unified Status Transitions & Task Status Permissions', () => {
    it('allows tasks to transition between any states via updateTask', async () => {
      const { team, editor } = await setupTeamAndUsers()

      const task = await kanbanService.createTask(
        team.id,
        { title: 'Flexible Human Task', isAgentTask: false },
        editor.id,
        'editor',
      )
      expect(task.status).toBe(KanbanTaskStatus.TODO)

      // Direct transition: TODO -> IN_PROGRESS
      const inProgress = await kanbanService.updateTask(
        task.id,
        { status: KanbanTaskStatus.IN_PROGRESS },
        editor.id,
      )
      expect(inProgress.status).toBe(KanbanTaskStatus.IN_PROGRESS)
      expect(inProgress.startedAt).toBeDefined()

      // Direct transition: IN_PROGRESS -> BLOCKED
      const blocked = await kanbanService.updateTask(
        task.id,
        { status: KanbanTaskStatus.BLOCKED, reason: 'Waiting for design' },
        editor.id,
      )
      expect(blocked.status).toBe(KanbanTaskStatus.BLOCKED)

      // Direct transition: BLOCKED -> DONE
      const done = await kanbanService.updateTask(
        task.id,
        { status: KanbanTaskStatus.DONE },
        editor.id,
      )
      expect(done.status).toBe(KanbanTaskStatus.DONE)
      expect(done.completedAt).toBeDefined()

      // Direct transition: DONE -> IN_PROGRESS (re-open directly into progress)
      const reopened = await kanbanService.updateTask(
        task.id,
        { status: KanbanTaskStatus.IN_PROGRESS },
        editor.id,
      )
      expect(reopened.status).toBe(KanbanTaskStatus.IN_PROGRESS)
      expect(reopened.completedAt).toBeNull()

      // Direct transition: IN_PROGRESS -> IN_REVIEW
      const inReview = await kanbanService.updateTask(
        task.id,
        { status: KanbanTaskStatus.IN_REVIEW },
        editor.id,
      )
      expect(inReview.status).toBe(KanbanTaskStatus.IN_REVIEW)

      // Direct transition: IN_REVIEW -> TODO
      const todo = await kanbanService.updateTask(
        task.id,
        { status: KanbanTaskStatus.TODO },
        editor.id,
      )
      expect(todo.status).toBe(KanbanTaskStatus.TODO)
    })

    it('enforces status change permissions (owner, editor, reporter, or assignee can change status; unassigned reviewer rejected)', async () => {
      const { team, owner, editor, reviewer } = await setupTeamAndUsers()

      // Create another editor in team who is NOT reporter and NOT assignee
      const otherEditor = await prisma.user.create({
        data: { name: 'Other Editor', email: 'other-editor@example.com' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: otherEditor.id, role: 'editor', scope: 'team' },
      })

      // Create an unassigned reviewer
      const unassignedReviewer = await prisma.user.create({
        data: { name: 'Unassigned Reviewer', email: 'unassigned-reviewer@example.com' },
      })
      await prisma.teamMember.create({
        data: { teamId: team.id, userId: unassignedReviewer.id, role: 'reviewer', scope: 'team' },
      })

      // Create a task: reporter is editor, assignee is reviewer
      const task = await kanbanService.createTask(
        team.id,
        {
          title: 'Guarded Task',
          reporterId: editor.id,
          assigneeId: reviewer.id,
        },
        editor.id,
        'editor',
      )

      // Other editor CAN change status (editors now have permission)
      const editorUpdated = await kanbanService.updateTask(
        task.id,
        { status: KanbanTaskStatus.IN_PROGRESS },
        otherEditor.id,
        'editor',
      )
      expect(editorUpdated.status).toBe(KanbanTaskStatus.IN_PROGRESS)

      // Other editor CAN update non-status fields (e.g. description)
      const descUpdated = await kanbanService.updateTask(
        task.id,
        { description: 'Updated by other editor' },
        otherEditor.id,
        'editor',
      )
      expect(descUpdated.description).toBe('Updated by other editor')

      // Unassigned reviewer tries to change status -> rejected with 403
      await expect(
        kanbanService.updateTask(
          task.id,
          { status: KanbanTaskStatus.BLOCKED },
          unassignedReviewer.id,
          'reviewer',
        ),
      ).rejects.toThrow(
        /Only team owners, editors, task reporters, or assignees can change task status/,
      )

      // Unassigned reviewer tries to update non-status field -> rejected with 403
      await expect(
        kanbanService.updateTask(
          task.id,
          { description: 'Hacked by reviewer' },
          unassignedReviewer.id,
          'reviewer',
        ),
      ).rejects.toThrow(/Permission denied/)

      // Reporter (editor) CAN change status -> succeeds
      const reporterUpdated = await kanbanService.updateTask(
        task.id,
        { status: KanbanTaskStatus.IN_REVIEW },
        editor.id,
        'editor',
      )
      expect(reporterUpdated.status).toBe(KanbanTaskStatus.IN_REVIEW)

      // Assignee (reviewer) CAN change status -> succeeds
      const assigneeUpdated = await kanbanService.updateTask(
        task.id,
        { status: KanbanTaskStatus.DONE },
        reviewer.id,
        'reviewer',
      )
      expect(assigneeUpdated.status).toBe(KanbanTaskStatus.DONE)

      // Owner CAN change status -> succeeds
      const ownerUpdated = await kanbanService.updateTask(
        task.id,
        { status: KanbanTaskStatus.TODO },
        owner.id,
        'owner',
      )
      expect(ownerUpdated.status).toBe(KanbanTaskStatus.TODO)
    })

    it('handles status CAS (Compare-And-Swap) with fromStatus validation', async () => {
      const { team, owner } = await setupTeamAndUsers()

      const task = await kanbanService.createTask(
        team.id,
        { title: 'CAS Task', isAgentTask: false },
        owner.id,
        'owner',
      )
      expect(task.status).toBe(KanbanTaskStatus.TODO)

      // 1. Matching fromStatus succeeds
      const inProgress = await kanbanService.updateTask(
        task.id,
        { fromStatus: KanbanTaskStatus.TODO, status: KanbanTaskStatus.IN_PROGRESS },
        owner.id,
        'owner',
      )
      expect(inProgress.status).toBe(KanbanTaskStatus.IN_PROGRESS)

      // 2. Mismatched fromStatus throws 409 Conflict
      await expect(
        kanbanService.updateTask(
          task.id,
          { fromStatus: KanbanTaskStatus.TODO, status: KanbanTaskStatus.DONE },
          owner.id,
          'owner',
        ),
      ).rejects.toThrow(/Task status has been modified by another user/)

      // 3. Status is still IN_PROGRESS
      const current = await kanbanService.getTask(task.id)
      expect(current.status).toBe(KanbanTaskStatus.IN_PROGRESS)
    })

    it('prevents race conditions when two users update status concurrently', async () => {
      const { team, owner, editor } = await setupTeamAndUsers()

      const task = await kanbanService.createTask(
        team.id,
        {
          title: 'Race Condition Task',
          reporterId: editor.id,
        },
        owner.id,
        'owner',
      )
      expect(task.status).toBe(KanbanTaskStatus.TODO)

      // User 1 drags to IN_PROGRESS (from TODO)
      const u1Promise = kanbanService.updateTask(
        task.id,
        { fromStatus: KanbanTaskStatus.TODO, status: KanbanTaskStatus.IN_PROGRESS },
        owner.id,
        'owner',
      )

      // User 2 drags to DONE (from TODO)
      const u2Promise = kanbanService.updateTask(
        task.id,
        { fromStatus: KanbanTaskStatus.TODO, status: KanbanTaskStatus.DONE },
        editor.id,
        'editor',
      )

      const results = await Promise.allSettled([u1Promise, u2Promise])
      const fulfilled = results.filter((r) => r.status === 'fulfilled')
      const rejected = results.filter((r) => r.status === 'rejected')

      // Exactly one should succeed, and one should fail with 409 Conflict
      expect(fulfilled).toHaveLength(1)
      expect(rejected).toHaveLength(1)
      expect((rejected[0] as PromiseRejectedResult).reason.message).toMatch(
        /Task status has been modified by another user/,
      )

      // Verify the task event log is consistent
      const detail = await kanbanService.getTask(task.id)
      const statusEvents = detail.events.filter(
        (e) => e.type === 'STATUS_CHANGED' && e.toStatus !== null,
      )
      // Only the winning transition was recorded
      expect(statusEvents.length).toBe(1)
      expect(statusEvents[0].fromStatus).toBe(KanbanTaskStatus.TODO)
    })
  })

  // --------------------------------------------------------------------------
  // Comments and Attachments
  // --------------------------------------------------------------------------
  describe('Comments and Attachments', () => {
    it('creates attachments, adds comment with attachments, and deletes comment', async () => {
      const { team, owner, editor, reviewer } = await setupTeamAndUsers()

      const task = await kanbanService.createTask(
        team.id,
        { title: 'Task with Attachments' },
        editor.id,
        'editor',
      )

      // Create attachment
      const att = await kanbanService.createAttachment(team.id, editor.id, {
        fileName: 'design.png',
        size: 1024,
        contentType: 'image/png',
      })
      expect(att.id).toBeDefined()
      expect(att.uploadUrl).toBeDefined()
      expect(att.proxyType).toBe('image')

      // Add comment with attachment
      const comment = await kanbanService.addComment(task.id, editor.id, 'Here is the design', [
        {
          id: att.id,
          name: att.name,
          key: att.key,
          sizeByte: att.sizeByte,
          contentType: att.contentType,
          proxyType: att.proxyType,
        },
      ])
      expect(comment.id).toBeDefined()
      expect(comment.attachments.length).toBe(1)
      expect(comment.attachments[0].name).toBe('design.png')
      expect(comment.attachments[0].url).toBeDefined()

      // List comments
      const list = await kanbanService.listComments(task.id)
      expect(list.length).toBe(1)
      expect(list[0].attachments.length).toBe(1)

      // Non-author reviewer cannot delete comment
      await expect(
        kanbanService.deleteComment(task.id, comment.id, reviewer.id, 'reviewer'),
      ).rejects.toThrow(/Not authorized/)

      // Team owner can delete comment
      await kanbanService.deleteComment(task.id, comment.id, owner.id, 'owner')
      const afterDelete = await kanbanService.listComments(task.id)
      expect(afterDelete.length).toBe(0)
    })
  })

  describe('Comment attachment keys', () => {
    function payload(key: string) {
      return [{ id: 'att-1', name: 'file.txt', key, sizeByte: 1, contentType: 'text/plain' }]
    }

    it('rejects attachment keys that were not issued to the author for the task team', async () => {
      const { team, editor, reviewer } = await setupTeamAndUsers()
      const otherTeam = await prisma.team.create({ data: { name: 'Other Team' } })
      const task = await kanbanService.createTask(team.id, { title: 'Task' }, editor.id, 'editor')

      const foreignTeam = await kanbanService.createAttachment(otherTeam.id, editor.id, {
        fileName: 'other.png',
        size: 1,
      })
      const otherUser = await kanbanService.createAttachment(team.id, reviewer.id, {
        fileName: 'theirs.png',
        size: 1,
      })
      const own = await kanbanService.createAttachment(team.id, editor.id, {
        fileName: 'own.png',
        size: 1,
      })
      const ownDir = own.key.slice(0, own.key.lastIndexOf('/'))

      for (const key of [
        'files/01JAAAAAAAAAAAAAAAAAAAAAAA/master.mov',
        'avatars/someone.png',
        'kanban/attachments/01JAAAAAAAAAAAAAAAAAAAAAAA/old.png',
        foreignTeam.key,
        otherUser.key,
        `${ownDir}/../../../../../files/01JAAAAAAAAAAAAAAAAAAAAAAA/master.mov`,
        `kanban/attachments/${team.id}/${editor.id}/not-a-ulid/own.png`,
      ]) {
        await expect(
          kanbanService.addComment(task.id, editor.id, 'see attached', payload(key)),
        ).rejects.toThrow(/Invalid attachment/)
      }

      const comments = await kanbanService.listComments(task.id)
      expect(comments).toHaveLength(0)

      const accepted = await kanbanService.addComment(
        task.id,
        editor.id,
        'see attached',
        payload(own.key),
      )
      expect(accepted.attachments.map((a) => a.id)).toEqual(['att-1'])
    })

    it('does not sign stored attachment keys outside kanban attachments', async () => {
      const { team, editor } = await setupTeamAndUsers()
      const task = await kanbanService.createTask(team.id, { title: 'Task' }, editor.id, 'editor')
      const legacyKey = 'kanban/attachments/01JAAAAAAAAAAAAAAAAAAAAAAA/notes.txt'

      await prisma.kanbanTaskComment.create({
        data: {
          taskId: task.id,
          authorId: editor.id,
          body: 'stored before validation',
          attachments: [
            {
              id: 'a',
              name: 'secret',
              key: 'files/01JAAAAAAAAAAAAAAAAAAAAAAA/master.mov',
              sizeByte: 1,
            },
            {
              id: 'b',
              name: 'escape',
              key: 'kanban/attachments/../files/x/master.mov',
              sizeByte: 1,
            },
            { id: 'c', name: 'notes.txt', key: legacyKey, sizeByte: 1 },
            {
              id: 'd',
              name: 'other-team.txt',
              key: `kanban/attachments/other-team/${editor.id}/01JAAAAAAAAAAAAAAAAAAAAAAA/x.txt`,
              sizeByte: 1,
            },
            {
              id: 'e',
              name: 'current.txt',
              key: `kanban/attachments/${team.id}/${editor.id}/01JAAAAAAAAAAAAAAAAAAAAAAA/y.txt`,
              sizeByte: 1,
            },
          ],
        },
      })

      const [comment] = await kanbanService.listComments(task.id)
      expect(comment.attachments.map((a) => a.id)).toEqual(['c', 'e'])

      const detail = await kanbanService.getTask(task.id)
      expect(detail.comments[0].attachments.map((a) => a.id)).toEqual(['c', 'e'])
    })

    it('keeps attachment uploads inside the team attachment folder', async () => {
      const { team, editor } = await setupTeamAndUsers()

      const att = await kanbanService.createAttachment(team.id, editor.id, {
        fileName: '../../files/01JAAAAAAAAAAAAAAAAAAAAAAA/master.mov',
        size: 1,
      })

      const parts = att.key.split('/')
      expect(parts.slice(0, 4)).toEqual(['kanban', 'attachments', team.id, editor.id])
      expect(parts).toHaveLength(6)
      expect(parts).not.toContain('..')
      expect(att.name).toBe('../../files/01JAAAAAAAAAAAAAAAAAAAAAAA/master.mov')
    })
  })

  // --------------------------------------------------------------------------
  // Task Ordering & Fractional Indexing
  // --------------------------------------------------------------------------
  describe('Task Ordering & Fractional Indexing', () => {
    it('appends newly created tasks to the bottom of the column', async () => {
      const { team, owner } = await setupTeamAndUsers()

      const task1 = await kanbanService.createTask(team.id, { title: 'Task 1' }, owner.id, 'owner')
      const task2 = await kanbanService.createTask(team.id, { title: 'Task 2' }, owner.id, 'owner')
      const task3 = await kanbanService.createTask(team.id, { title: 'Task 3' }, owner.id, 'owner')

      expect(task1.sortIndex).toBeDefined()
      expect(task2.sortIndex).toBeDefined()
      expect(task3.sortIndex).toBeDefined()
      expect(task1.sortIndex! < task2.sortIndex!).toBe(true)
      expect(task2.sortIndex! < task3.sortIndex!).toBe(true)

      const list = await kanbanService.listTasks(team.id, { status: KanbanTaskStatus.TODO })
      expect(list.data.map((t) => t.id)).toEqual([task1.id, task2.id, task3.id])
    })

    it('reorders tasks within the same column using beforeIndex and afterIndex', async () => {
      const { team, owner } = await setupTeamAndUsers()

      const taskA = await kanbanService.createTask(team.id, { title: 'Task A' }, owner.id, 'owner')
      const taskB = await kanbanService.createTask(team.id, { title: 'Task B' }, owner.id, 'owner')
      const taskC = await kanbanService.createTask(team.id, { title: 'Task C' }, owner.id, 'owner')

      // Move task C before task A
      const updatedC = await kanbanService.updateTask(
        taskC.id,
        { beforeIndex: taskA.sortIndex! },
        owner.id,
        'owner',
      )
      expect(updatedC.sortIndex! < taskA.sortIndex!).toBe(true)

      let list = await kanbanService.listTasks(team.id, { status: KanbanTaskStatus.TODO })
      expect(list.data.map((t) => t.id)).toEqual([taskC.id, taskA.id, taskB.id])

      // Move task C after task A (between A and B)
      const reorderedTaskC = await kanbanService.updateTask(
        taskC.id,
        { afterIndex: taskA.sortIndex! },
        owner.id,
        'owner',
      )
      expect(reorderedTaskC.sortIndex! > taskA.sortIndex!).toBe(true)
      expect(reorderedTaskC.sortIndex! < taskB.sortIndex!).toBe(true)

      list = await kanbanService.listTasks(team.id, { status: KanbanTaskStatus.TODO })
      expect(list.data.map((t) => t.id)).toEqual([taskA.id, taskC.id, taskB.id])
    })

    it('moves tasks across columns with custom position', async () => {
      const { team, owner } = await setupTeamAndUsers()

      const task1 = await kanbanService.createTask(team.id, { title: 'Task 1' }, owner.id, 'owner')
      const task2 = await kanbanService.createTask(team.id, { title: 'Task 2' }, owner.id, 'owner')

      // Start task1 so it's in IN_PROGRESS
      const inProgressTask1 = await kanbanService.updateTask(
        task1.id,
        { status: KanbanTaskStatus.IN_PROGRESS },
        owner.id,
        'owner',
      )

      // Now move task2 to IN_PROGRESS before task1
      const updatedTask2 = await kanbanService.updateTask(
        task2.id,
        {
          status: KanbanTaskStatus.IN_PROGRESS,
          beforeIndex: inProgressTask1.sortIndex!,
        },
        owner.id,
        'owner',
      )

      expect(updatedTask2.status).toBe(KanbanTaskStatus.IN_PROGRESS)
      expect(updatedTask2.sortIndex! < inProgressTask1.sortIndex!).toBe(true)

      const inProgressList = await kanbanService.listTasks(team.id, {
        status: KanbanTaskStatus.IN_PROGRESS,
      })
      expect(inProgressList.data.map((t) => t.id)).toEqual([task2.id, task1.id])
    })

    it('moves tasks across columns without explicit position placing at bottom', async () => {
      const { team, owner } = await setupTeamAndUsers()

      const task1 = await kanbanService.createTask(team.id, { title: 'Task 1' }, owner.id, 'owner')
      const task2 = await kanbanService.createTask(team.id, { title: 'Task 2' }, owner.id, 'owner')

      // Move task1 to DONE
      const doneTask1 = await kanbanService.updateTask(
        task1.id,
        { status: KanbanTaskStatus.DONE },
        owner.id,
        'owner',
      )

      // Move task2 to DONE without position
      const updatedTask2 = await kanbanService.updateTask(
        task2.id,
        { status: KanbanTaskStatus.DONE },
        owner.id,
        'owner',
      )

      expect(updatedTask2.status).toBe(KanbanTaskStatus.DONE)
      expect(updatedTask2.sortIndex! > doneTask1.sortIndex!).toBe(true)

      const doneList = await kanbanService.listTasks(team.id, { status: KanbanTaskStatus.DONE })
      expect(doneList.data.map((t) => t.id)).toEqual([task1.id, task2.id])
    })
  })

  // --------------------------------------------------------------------------
  // Asset Associations
  // --------------------------------------------------------------------------
  describe('Asset Associations', () => {
    async function setupProjectAndAssets(teamId: string, userId: string) {
      const project = await prisma.project.create({
        data: {
          name: 'Media Project',
          teamId,
        },
      })

      const folder = await prisma.asset.create({
        data: {
          name: 'Video Folder',
          type: 'folder',
          status: 'processed',
          projectId: project.id,
          creatorId: userId,
        },
      })

      const file = await prisma.asset.create({
        data: {
          name: 'Video.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'processed',
          parentId: folder.id,
          projectId: project.id,
          creatorId: userId,
        },
      })

      return { project, folder, file }
    }

    it('accepts the project root as the delivery folder on create and update', async () => {
      const { team, owner } = await setupTeamAndUsers()
      const { project, folder } = await setupProjectAndAssets(team.id, owner.id)
      const root = await prisma.asset.create({
        data: { name: 'root', projectId: project.id, status: 'processed', type: 'root' },
      })
      await prisma.project.update({ where: { id: project.id }, data: { rootFolderId: root.id } })
      const task = await kanbanService.createTask(
        team.id,
        { title: 'Render', projectId: project.id, targetFolderId: root.id, isAgentTask: true },
        owner.id,
        'owner',
      )
      expect(task.targetFolderId).toBe(root.id)
      await kanbanService.updateTask(task.id, { targetFolderId: folder.id }, owner.id, 'owner')
      expect(
        (await kanbanService.updateTask(task.id, { targetFolderId: root.id }, owner.id, 'owner'))
          .targetFolderId,
      ).toBe(root.id)
    })

    it('rejects a folder under a trashed ancestor', async () => {
      const { team, owner } = await setupTeamAndUsers()
      const { project, folder } = await setupProjectAndAssets(team.id, owner.id)
      await prisma.asset.update({ where: { id: folder.id }, data: { isDeleted: true } })
      await expect(
        kanbanService.createTask(
          team.id,
          { title: 'Render', projectId: project.id, targetFolderId: folder.id },
          owner.id,
          'owner',
        ),
      ).rejects.toMatchObject({ status: 400 })
    })

    it.each([true, false])(
      'keeps team scope with a delivery folder (agent task %s)',
      async (isAgentTask) => {
        const { team, owner } = await setupTeamAndUsers()
        const { folder, project } = await setupProjectAndAssets(team.id, owner.id)
        const task = await kanbanService.createTask(
          team.id,
          { title: 'Delivery', isAgentTask, targetFolderId: folder.id },
          owner.id,
          'owner',
        )
        expect(task).toMatchObject({ projectId: null, targetFolderId: folder.id })
        expect(await kanbanService.getTask(task.id, owner.id)).toMatchObject({
          projectId: null,
          targetFolderName: folder.name,
          targetFolderProjectId: project.id,
        })
        expect(
          await kanbanService.updateTask(task.id, { targetFolderId: null }, owner.id, 'owner'),
        ).toMatchObject({ projectId: null, targetFolderId: null })
        expect(
          await kanbanService.updateTask(task.id, { targetFolderId: folder.id }, owner.id, 'owner'),
        ).toMatchObject({ projectId: null, targetFolderId: folder.id })
      },
    )

    it('checks destination access on assignment and never exposes a private folder to a team task participant', async () => {
      const { team, owner, reviewer } = await setupTeamAndUsers()
      const { folder, project, file } = await setupProjectAndAssets(team.id, owner.id)
      const member = await prisma.teamMember.update({
        where: { teamIdUserId: { teamId: team.id, userId: reviewer.id } },
        data: { scope: 'project' },
      })
      const input = { title: 'Delivery', targetFolderId: folder.id, reporterId: reviewer.id }
      await expect(
        kanbanService.createTask(team.id, { ...input, assigneeId: reviewer.id }, owner.id, 'owner'),
      ).rejects.toMatchObject({ status: 400 })
      const task = await kanbanService.createTask(
        team.id,
        { ...input, assetIds: [file.id] },
        owner.id,
        'owner',
      )
      await expect(
        kanbanService.updateTask(task.id, { assigneeId: reviewer.id }, owner.id, 'owner'),
      ).rejects.toMatchObject({ status: 400 })
      await expect(
        kanbanService.updateTask(task.id, { targetFolderId: folder.id }, reviewer.id, null),
      ).rejects.toMatchObject({ status: 403 })
      await expect(
        kanbanService.updateTask(task.id, { targetFolderId: null }, reviewer.id, null),
      ).rejects.toMatchObject({ status: 403 })
      const detail = await kanbanService.getTask(task.id, reviewer.id)
      expect(detail.targetFolderId).toBeNull()
      expect(detail.targetFolderName).toBeUndefined()
      expect(detail.targetFolderProjectId).toBeUndefined()
      expect((await kanbanService.listTasks(team.id, {}, reviewer.id)).data).toMatchObject([
        { targetFolderId: null },
      ])
      expect(await kanbanService.listTasksForAsset(team.id, file.id, reviewer.id)).toMatchObject([
        { targetFolderId: null },
      ])
      expect(
        await kanbanService.updateTask(task.id, { title: 'Edited' }, reviewer.id, null),
      ).toMatchObject({ targetFolderId: null })
      await prisma.projectMember.create({
        data: { projectId: project.id, teamMemberId: member.id, role: 'reviewer' },
      })
      expect(
        await kanbanService.updateTask(task.id, { assigneeId: reviewer.id }, owner.id, 'owner'),
      ).toMatchObject({ targetFolderId: folder.id })
      expect(await kanbanService.getTask(task.id, reviewer.id)).toMatchObject({
        targetFolderId: folder.id,
      })
      const other = await setupProjectAndAssets(team.id, owner.id)
      await expect(
        kanbanService.updateTask(task.id, { targetFolderId: other.folder.id }, owner.id, 'owner'),
      ).rejects.toMatchObject({ status: 400 })
      const foreign = await prisma.team.create({ data: { name: 'Foreign' } })
      const foreignAssets = await setupProjectAndAssets(foreign.id, owner.id)
      await expect(
        kanbanService.createTask(
          team.id,
          { title: 'Foreign', targetFolderId: foreignAssets.folder.id },
          owner.id,
          'owner',
        ),
      ).rejects.toMatchObject({ status: 400 })
    })

    it('allows reassignment after a delivery folder has been trashed', async () => {
      const { team, owner, editor } = await setupTeamAndUsers()
      const { folder } = await setupProjectAndAssets(team.id, owner.id)
      const task = await kanbanService.createTask(
        team.id,
        { title: 'Delivery', targetFolderId: folder.id },
        owner.id,
        'owner',
      )
      await prisma.asset.update({
        where: { id: folder.id },
        data: { isDeleted: true, status: 'trashed', deletedAt: new Date() },
      })
      expect((await kanbanService.getTask(task.id, owner.id)).targetFolderId).toBeNull()
      await expect(
        kanbanService.updateTask(task.id, { targetFolderId: folder.id }, owner.id, 'owner'),
      ).rejects.toMatchObject({ status: 400 })
      expect(
        await kanbanService.updateTask(task.id, { assigneeId: editor.id }, owner.id, 'owner'),
      ).toMatchObject({ assignee: { id: editor.id }, targetFolderId: null })
      expect(
        (await prisma.kanbanTask.findUniqueOrThrow({ where: { id: task.id } })).targetFolderId,
      ).toBeNull()
    })

    it('validates delivery folders and clears them on a scope change', async () => {
      const { team, owner } = await setupTeamAndUsers()
      const { project, folder, file } = await setupProjectAndAssets(team.id, owner.id)
      const other = await prisma.project.create({ data: { teamId: team.id, name: 'Other' } })
      await expect(
        kanbanService.createTask(
          team.id,
          { title: 'Invalid', projectId: other.id, targetFolderId: folder.id },
          owner.id,
          'owner',
        ),
      ).rejects.toMatchObject({ status: 400 })
      const task = await kanbanService.createTask(
        team.id,
        { title: 'Delivery', projectId: project.id, targetFolderId: folder.id },
        owner.id,
        'owner',
      )
      await expect(
        kanbanService.updateTask(task.id, { targetFolderId: file.id }, owner.id, 'owner'),
      ).rejects.toMatchObject({ status: 400 })
      await expect(
        kanbanService.updateTask(
          task.id,
          { projectId: other.id, targetFolderId: folder.id },
          owner.id,
          'owner',
        ),
      ).rejects.toMatchObject({ status: 400 })
      expect(
        await kanbanService.updateTask(task.id, { targetFolderId: null }, owner.id, 'owner'),
      ).toMatchObject({ projectId: project.id, targetFolderId: null })
      await kanbanService.updateTask(task.id, { targetFolderId: folder.id }, owner.id, 'owner')
      expect(
        await kanbanService.updateTask(task.id, { projectId: null }, owner.id, 'owner'),
      ).toMatchObject({ projectId: null, targetFolderId: folder.id })
      expect(
        await kanbanService.updateTask(task.id, { projectId: project.id }, owner.id, 'owner'),
      ).toMatchObject({ projectId: project.id, targetFolderId: folder.id })
      expect(
        await kanbanService.updateTask(task.id, { projectId: other.id }, owner.id, 'owner'),
      ).toMatchObject({ projectId: other.id, targetFolderId: null })
    })

    it('creates a task with linked assets and retrieves them in getTask', async () => {
      const { team, owner } = await setupTeamAndUsers()
      const { file, folder } = await setupProjectAndAssets(team.id, owner.id)

      const task = await kanbanService.createTask(
        team.id,
        {
          title: 'Review Video',
          assetIds: [file.id, folder.id],
        },
        owner.id,
        'owner',
      )

      expect(task.assetCount).toBe(2)

      const detail = await kanbanService.getTask(task.id)
      expect(detail.assets).toHaveLength(2)
      const assetNames = detail.assets.map((a) => a.name)
      expect(assetNames).toContain('Video.mp4')
      expect(assetNames).toContain('Video Folder')

      // Check listTasks includes assetCount
      const list = await kanbanService.listTasks(team.id, {})
      const listed = list.data.find((t) => t.id === task.id)
      expect(listed?.assetCount).toBe(2)
    })

    it('updates task assets when assetIds are passed in updateTask', async () => {
      const { team, owner } = await setupTeamAndUsers()
      const { file, folder } = await setupProjectAndAssets(team.id, owner.id)

      const task = await kanbanService.createTask(
        team.id,
        {
          title: 'Initial Task',
          assetIds: [file.id],
        },
        owner.id,
        'owner',
      )

      expect(task.assetCount).toBe(1)

      // Replace file with folder
      const updated = await kanbanService.updateTask(
        task.id,
        {
          assetIds: [folder.id],
        },
        owner.id,
        'owner',
      )

      expect(updated.assetCount).toBe(1)
      const detail = await kanbanService.getTask(task.id)
      expect(detail.assets).toHaveLength(1)
      expect(detail.assets[0].id).toBe(folder.id)
    })

    it('supports linkAsset, linkAssets, unlinkAsset, and listTasksForAsset', async () => {
      const { team, owner } = await setupTeamAndUsers()
      const { file, folder } = await setupProjectAndAssets(team.id, owner.id)

      const task1 = await kanbanService.createTask(team.id, { title: 'Task 1' }, owner.id, 'owner')
      const task2 = await kanbanService.createTask(team.id, { title: 'Task 2' }, owner.id, 'owner')

      // Link single asset
      await kanbanService.linkAsset(team.id, task1.id, file.id)
      // Link multiple assets
      await kanbanService.linkAssets(team.id, task2.id, [file.id, folder.id])

      // Check count and list for file
      const fileTaskCount = await kanbanService.getAssetTaskCount(file.id)
      expect(fileTaskCount).toBe(2)

      const fileTasks = await kanbanService.listTasksForAsset(team.id, file.id)
      expect(fileTasks).toHaveLength(2)
      expect(fileTasks.map((t) => t.id)).toContain(task1.id)
      expect(fileTasks.map((t) => t.id)).toContain(task2.id)

      // Unlink asset from task1
      await kanbanService.unlinkAsset(team.id, task1.id, file.id)
      const afterUnlink = await kanbanService.listTasksForAsset(team.id, file.id)
      expect(afterUnlink).toHaveLength(1)
      expect(afterUnlink[0].id).toBe(task2.id)
    })

    it('cascade deletes links when asset or task is deleted', async () => {
      const { team, owner } = await setupTeamAndUsers()
      const { file } = await setupProjectAndAssets(team.id, owner.id)

      const task = await kanbanService.createTask(
        team.id,
        {
          title: 'Task to be deleted',
          assetIds: [file.id],
        },
        owner.id,
        'owner',
      )

      expect(await kanbanService.getAssetTaskCount(file.id)).toBe(1)

      // Delete task
      await kanbanService.deleteTask(task.id, owner.id, 'owner')
      expect(await kanbanService.getAssetTaskCount(file.id)).toBe(0)
    })

    it('returns latest version details for linked version stack assets', async () => {
      const { team, owner } = await setupTeamAndUsers()
      const { project, folder } = await setupProjectAndAssets(team.id, owner.id)

      // Create a version stack
      const versionStack = await prisma.asset.create({
        data: {
          name: '',
          type: 'version_stack',
          status: 'uploaded',
          projectId: project.id,
          parentId: folder.id,
          creatorId: owner.id,
          fileCount: 2,
        },
      })

      // Create v1 and v2 files in the version stack
      const storageKeyV2 = await prisma.storageKey.create({
        data: { key: 'videos/v2.mp4', status: 'active' },
      })
      await prisma.asset.create({
        data: {
          name: 'Video_v1.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'processed',
          parentId: versionStack.id,
          projectId: project.id,
          creatorId: owner.id,
          sortIndex: 'b',
          sizeByte: 1000,
        },
      })
      await prisma.asset.create({
        data: {
          name: 'Video_v2.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'processed',
          parentId: versionStack.id,
          projectId: project.id,
          creatorId: owner.id,
          sortIndex: 'a', // 'a' < 'b', so v2 is the latest version
          sizeByte: 2000,
          storageKeyId: storageKeyV2.id,
          media: mediaFixture({
            proxyType: 'video',
            poster: {
              key: 'posters/v2_poster.webp',
            },
            videoPreview: {
              key: 'previews/v2_preview.mp4',
              width: 1920,
              height: 1080,
            },
          }),
        },
      })

      const task = await kanbanService.createTask(
        team.id,
        {
          title: 'Task with version stack',
          assetIds: [versionStack.id],
        },
        owner.id,
        'owner',
      )

      // Verify getTask returns latest version info for the version stack
      const detail = await kanbanService.getTask(task.id)
      expect(detail.assets).toHaveLength(1)
      const linkedAsset = detail.assets[0]
      expect(linkedAsset.id).toBe(versionStack.id)
      expect(linkedAsset.type).toBe('version_stack')
      expect(linkedAsset.name).toBe('Video_v2.mp4')
      expect(linkedAsset.sizeByte).toBe(2000)
      expect(linkedAsset.proxyType).toBe('video')
      expect(linkedAsset.thumbnailUrl).toBeDefined()

      // Verify listTaskAssets also returns latest version info
      const taskAssets = await kanbanService.listTaskAssets(task.id)
      expect(taskAssets).toHaveLength(1)
      expect(taskAssets[0].name).toBe('Video_v2.mp4')
      expect(taskAssets[0].sizeByte).toBe(2000)
      expect(taskAssets[0].proxyType).toBe('video')
    })

    it('returns true thumbnail for video (poster), image (thumbnail), and pdf (poster)', async () => {
      const { team, owner } = await setupTeamAndUsers()
      const { project } = await setupProjectAndAssets(team.id, owner.id)

      const videoStorage = await prisma.storageKey.create({
        data: { key: 'files/video.mp4', status: 'active' },
      })
      const videoAsset = await prisma.asset.create({
        data: {
          name: 'Video.mp4',
          type: 'file',
          mediaType: 'video/mp4',
          status: 'processed',
          projectId: project.id,
          creatorId: owner.id,
          storageKeyId: videoStorage.id,
          media: mediaFixture({
            proxyType: 'video',
            poster: { key: 'posters/video_poster.webp' },
            videoPreview: { key: 'previews/video_preview.mp4' },
          }),
        },
      })

      const imageStorage = await prisma.storageKey.create({
        data: { key: 'files/raw_image.tiff', status: 'active' },
      })
      const imageAsset = await prisma.asset.create({
        data: {
          name: 'Photo.tiff',
          type: 'file',
          mediaType: 'image/tiff',
          status: 'processed',
          projectId: project.id,
          creatorId: owner.id,
          storageKeyId: imageStorage.id,
          media: mediaFixture({
            proxyType: 'image',
            thumbnail: { key: 'thumbnails/photo_300p.webp' },
            imageTranscodes: [{ key: 'transcodes/photo_1080p.webp' }],
          }),
        },
      })

      const pdfStorage = await prisma.storageKey.create({
        data: { key: 'files/doc.pdf', status: 'active' },
      })
      const pdfAsset = await prisma.asset.create({
        data: {
          name: 'Doc.pdf',
          type: 'file',
          mediaType: 'application/pdf',
          status: 'processed',
          projectId: project.id,
          creatorId: owner.id,
          storageKeyId: pdfStorage.id,
          media: mediaFixture({
            proxyType: 'pdf',
            poster: { key: 'posters/doc_poster.webp' },
          }),
        },
      })

      const task = await kanbanService.createTask(
        team.id,
        {
          title: 'Task with media assets',
          assetIds: [videoAsset.id, imageAsset.id, pdfAsset.id],
        },
        owner.id,
        'owner',
      )

      const detail = await kanbanService.getTask(task.id)
      expect(detail.assets).toHaveLength(3)

      const videoDetail = detail.assets.find((a) => a.id === videoAsset.id)
      expect(videoDetail).toBeDefined()
      expect(videoDetail?.proxyType).toBe('video')
      // Must use poster, NOT videoPreview mp4
      expect(videoDetail?.thumbnailUrl).toContain('posters/video_poster.webp')
      expect(videoDetail?.thumbnailUrl).not.toContain('previews/video_preview.mp4')

      const imageDetail = detail.assets.find((a) => a.id === imageAsset.id)
      expect(imageDetail).toBeDefined()
      expect(imageDetail?.proxyType).toBe('image')
      // Must use 300p thumbnail, NOT full image transcode or original storage key
      expect(imageDetail?.thumbnailUrl).toContain('thumbnails/photo_300p.webp')
      expect(imageDetail?.thumbnailUrl).not.toContain('transcodes/photo_1080p.webp')
      expect(imageDetail?.thumbnailUrl).not.toContain('files/raw_image.tiff')

      const pdfDetail = detail.assets.find((a) => a.id === pdfAsset.id)
      expect(pdfDetail).toBeDefined()
      expect(pdfDetail?.proxyType).toBe('pdf')
      // Must use poster for pdf
      expect(pdfDetail?.thumbnailUrl).toContain('posters/doc_poster.webp')
    })
  })

  // --------------------------------------------------------------------------
  // Project membership
  // --------------------------------------------------------------------------
  describe('Project membership', () => {
    async function setupProjectScopedMember() {
      const { team, owner, reviewer } = await setupTeamAndUsers()
      const client = await prisma.user.create({
        data: { name: 'Client Reviewer', email: 'client@example.com' },
      })
      const ownProject = await prisma.project.create({
        data: { name: 'Client Project', teamId: team.id },
      })
      const otherProject = await prisma.project.create({
        data: { name: 'Internal Project', teamId: team.id },
      })
      const clientMember = await prisma.teamMember.create({
        data: { teamId: team.id, userId: client.id, role: 'reviewer', scope: 'project' },
      })
      await prisma.projectMember.create({
        data: { projectId: ownProject.id, teamMemberId: clientMember.id, role: 'reviewer' },
      })

      const ownTask = await kanbanService.createTask(
        team.id,
        { title: 'Client task', projectId: ownProject.id },
        owner.id,
        'owner',
      )
      const otherTask = await kanbanService.createTask(
        team.id,
        { title: 'Internal task', projectId: otherProject.id },
        owner.id,
        'owner',
      )
      const teamTask = await kanbanService.createTask(
        team.id,
        { title: 'Team task' },
        owner.id,
        'owner',
      )
      const assignedTask = await kanbanService.createTask(
        team.id,
        { title: 'Assigned team task', assigneeId: client.id },
        owner.id,
        'owner',
      )

      return {
        team,
        owner,
        reviewer,
        client,
        otherProject,
        ownTask,
        otherTask,
        teamTask,
        assignedTask,
      }
    }

    it('requires edit access in both scopes and project access for participants', async () => {
      const { team, owner, client, otherProject, ownTask, otherTask, assignedTask } =
        await setupProjectScopedMember()
      for (const field of ['assigneeId', 'reporterId']) {
        await expect(
          kanbanService.createTask(
            team.id,
            { title: 'Private', projectId: otherProject.id, [field]: client.id },
            owner.id,
            'owner',
          ),
        ).rejects.toMatchObject({ status: 400 })
        await expect(
          kanbanService.updateTask(otherTask.id, { [field]: client.id }, owner.id, 'owner'),
        ).rejects.toMatchObject({ status: 400 })
      }
      await expect(
        kanbanService.updateTask(
          assignedTask.id,
          { projectId: ownTask.projectId },
          client.id,
          null,
        ),
      ).rejects.toMatchObject({ status: 403 })
      await expect(
        kanbanService.updateTask(
          assignedTask.id,
          { projectId: otherProject.id },
          owner.id,
          'owner',
        ),
      ).rejects.toMatchObject({ status: 400 })
      await prisma.projectMember.updateMany({
        where: { projectId: ownTask.projectId! },
        data: { role: 'editor' },
      })
      for (const projectId of [otherProject.id, null]) {
        await expect(
          kanbanService.updateTask(ownTask.id, { projectId }, client.id, 'editor'),
        ).rejects.toMatchObject({ status: 403 })
      }
      expect(await kanbanService.getTask(ownTask.id)).toMatchObject({
        projectId: ownTask.projectId,
      })
      await prisma.kanbanTask.update({
        where: { id: otherTask.id },
        data: { assigneeId: client.id },
      })
      expect(
        (await kanbanService.listTasks(team.id, { projectId: otherProject.id }, client.id)).data,
      ).toEqual([])
    })

    it('lists only tasks in their projects, or that they take part in, for project-scoped members', async () => {
      const { team, client, otherProject, ownTask, assignedTask } = await setupProjectScopedMember()

      const list = await kanbanService.listTasks(team.id, {}, client.id)
      expect(list.data.map((t) => t.id).sort()).toEqual([ownTask.id, assignedTask.id].sort())
      expect(list.pageInfo.total).toBe(2)

      const filtered = await kanbanService.listTasks(
        team.id,
        { projectId: otherProject.id },
        client.id,
      )
      expect(filtered.data).toEqual([])
    })

    it('counts only visible tasks in goals and the unassigned group', async () => {
      const { team, owner, client, otherTask, ownTask } = await setupProjectScopedMember()
      const goal = await kanbanService.createGoal(
        team.id,
        { title: 'Milestone' },
        owner.id,
        'owner',
      )
      await prisma.kanbanTask.updateMany({
        where: { id: { in: [otherTask.id, ownTask.id] } },
        data: { goalId: goal.id },
      })
      const goals = await kanbanService.listGoals(team.id, {}, client.id)
      expect(goals.map((g) => g.taskCount)).toEqual([1, 1])
      expect(
        (await kanbanService.getGoal(goal.id, { teamId: team.id, userId: client.id })).taskCount,
      ).toBe(1)
      expect(
        (await kanbanService.getGoal(goal.id, { teamId: team.id, userId: owner.id })).taskCount,
      ).toBe(2)
    })

    it('lists every team task for team-scoped members', async () => {
      const { team, reviewer, ownTask, otherTask, teamTask, assignedTask } =
        await setupProjectScopedMember()

      const list = await kanbanService.listTasks(team.id, {}, reviewer.id)
      expect(list.data.map((t) => t.id).sort()).toEqual(
        [ownTask.id, otherTask.id, teamTask.id, assignedTask.id].sort(),
      )
    })

    it('preserves hidden parents when an editor removes visible ones', async () => {
      const { owner, client, ownTask, otherTask, assignedTask } = await setupProjectScopedMember()
      await prisma.projectMember.updateMany({
        where: { projectId: ownTask.projectId! },
        data: { role: 'editor' },
      })
      await kanbanService.setDependencies(ownTask.id, [otherTask.id, assignedTask.id], owner.id)
      await kanbanService.updateTask(ownTask.id, { parentIds: [] }, client.id, 'editor')
      expect(
        (await kanbanService.getTask(ownTask.id, owner.id)).dependencies.map((t) => t.id),
      ).toEqual([otherTask.id])
      expect((await kanbanService.getTask(ownTask.id, client.id)).dependencies).toEqual([])
    })

    it('rejects inaccessible parents before changing a task', async () => {
      const { team, client, ownTask, otherTask } = await setupProjectScopedMember()
      await prisma.projectMember.updateMany({
        where: { projectId: ownTask.projectId! },
        data: { role: 'editor' },
      })
      const patch = { title: 'New title', parentIds: [otherTask.id] }
      await expect(
        kanbanService.createTask(
          team.id,
          { ...patch, projectId: ownTask.projectId! },
          client.id,
          'editor',
        ),
      ).rejects.toMatchObject({ status: 400 })
      await expect(
        kanbanService.updateTask(ownTask.id, patch, client.id, 'editor'),
      ).rejects.toMatchObject({ status: 400 })
      expect((await kanbanService.getTask(ownTask.id)).title).toBe(ownTask.title)
      expect(
        await prisma.kanbanTask.count({ where: { teamId: team.id, title: patch.title } }),
      ).toBe(0)
    })

    it('shows only readable dependencies, dependents, and dependency events', async () => {
      const { owner, team, client, reviewer, ownTask, otherTask, teamTask, assignedTask } =
        await setupProjectScopedMember()

      await kanbanService.setDependencies(
        ownTask.id,
        [otherTask.id, assignedTask.id, teamTask.id],
        owner.id,
      )
      await kanbanService.setDependencies(ownTask.id, [otherTask.id, assignedTask.id], owner.id)
      await kanbanService.setDependencies(teamTask.id, [ownTask.id], owner.id)
      await kanbanService.setDependencies(assignedTask.id, [otherTask.id], owner.id)

      const detail = await kanbanService.getTask(ownTask.id, client.id)
      expect(detail.dependencies.map((task) => task.id)).toEqual([assignedTask.id])
      expect(detail.dependents).toEqual([])
      expect(detail.dependencyCount).toBe(1)
      expect(detail.dependentCount).toBe(0)

      const events = await kanbanService.listEvents(ownTask.id, client.id)
      for (const history of [detail.events, events]) {
        expect(
          history.filter((event) => event.type === KanbanTaskEventType.DEPENDENCY_ADDED),
        ).toEqual([expect.objectContaining({ data: { parentId: assignedTask.id } })])
        expect(history).toContainEqual(
          expect.objectContaining({ type: KanbanTaskEventType.CREATED }),
        )
        expect(history).not.toContainEqual(
          expect.objectContaining({ type: KanbanTaskEventType.DEPENDENCY_REMOVED }),
        )
      }

      const teamDetail = await kanbanService.getTask(ownTask.id, reviewer.id)
      expect(teamDetail.dependencies.map((task) => task.id).sort()).toEqual(
        [otherTask.id, assignedTask.id].sort(),
      )
      expect(teamDetail.dependents.map((task) => task.id)).toEqual([teamTask.id])
      expect(teamDetail.events).toContainEqual(
        expect.objectContaining({
          type: KanbanTaskEventType.DEPENDENCY_REMOVED,
          data: { parentId: teamTask.id },
        }),
      )

      const summary = await kanbanService.listTasks(team.id, {}, client.id)
      expect(summary.data).toContainEqual(
        expect.objectContaining({ id: ownTask.id, dependencyCount: 1, dependentCount: 0 }),
      )

      const updated = await kanbanService.updateTask(
        assignedTask.id,
        { title: 'Updated assigned task' },
        client.id,
        null,
      )
      expect(updated).toMatchObject({ dependencyCount: 0, dependentCount: 1 })
    })

    it('lists no tasks for users outside the team', async () => {
      const { team } = await setupProjectScopedMember()
      const outsider = await prisma.user.create({
        data: { name: 'Outsider', email: 'outsider@example.com' },
      })

      const list = await kanbanService.listTasks(team.id, {}, outsider.id)
      expect(list.data).toEqual([])
    })

    it('lists only readable tasks linked to an asset', async () => {
      const { team, owner, client, reviewer, otherProject, otherTask, assignedTask } =
        await setupProjectScopedMember()
      const asset = await prisma.asset.create({
        data: {
          name: 'internal.mp4',
          type: 'file',
          status: 'processed',
          projectId: otherProject.id,
          creatorId: owner.id,
        },
      })
      await kanbanService.linkAsset(team.id, otherTask.id, asset.id)
      await kanbanService.linkAsset(team.id, assignedTask.id, asset.id)
      await kanbanService.setDependencies(assignedTask.id, [otherTask.id], owner.id)

      const forClient = await kanbanService.listTasksForAsset(team.id, asset.id, client.id)
      expect(forClient.map((t) => t.id)).toEqual([assignedTask.id])
      expect(forClient[0].dependencyCount).toBe(0)

      const forReviewer = await kanbanService.listTasksForAsset(team.id, asset.id, reviewer.id)
      expect(forReviewer.map((t) => t.id).sort()).toEqual([otherTask.id, assignedTask.id].sort())
      expect(forReviewer).toContainEqual(
        expect.objectContaining({ id: assignedTask.id, dependencyCount: 1 }),
      )
    })
  })
})
