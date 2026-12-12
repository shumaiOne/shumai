import { expect, test } from '../../fixtures'
import { seedFile } from '../../helpers/assets'
import { dragCard } from '../../helpers/dnd'
import { fileCard } from '../../helpers/files'

test('owner creates a version stack and adds a third version', async ({ project, prisma }) => {
  const { page, projectId, rootFolderId } = project

  const fileA = await seedFile(prisma, projectId, rootFolderId, `e2e-ver-a-${Date.now()}`)
  const fileB = await seedFile(prisma, projectId, rootFolderId, `e2e-ver-b-${Date.now()}`)
  const fileC = await seedFile(prisma, projectId, rootFolderId, `e2e-ver-c-${Date.now()}`)

  await page.goto(`/projects/${projectId}`)
  await expect(fileCard(page, fileA.name)).toBeVisible()
  await expect(fileCard(page, fileB.name)).toBeVisible()
  await expect(fileCard(page, fileC.name)).toBeVisible()

  const stack = await test.step('create a stack by dropping B onto A', async () => {
    await dragCard(page, fileCard(page, fileB.name), fileCard(page, fileA.name))
    await expect(page.getByText('v2', { exact: true })).toBeVisible()
    await expect(fileCard(page, fileB.name)).toBeVisible()
    await expect(fileCard(page, fileA.name)).toHaveCount(0)
    const stacks = await prisma.asset.findMany({
      where: { projectId, parentId: rootFolderId, type: 'version_stack' },
    })
    expect(stacks).toHaveLength(1)
    expect(stacks[0].fileCount).toBe(2)
    const versions = await prisma.asset.findMany({
      where: { parentId: stacks[0].id, type: 'file' },
    })
    expect(versions.map((v) => v.id).sort()).toEqual([fileA.id, fileB.id].sort())
    return stacks[0]
  })

  await test.step('drop C onto the same stack', async () => {
    await dragCard(page, fileCard(page, fileC.name), fileCard(page, fileB.name))

    // The newly added file becomes the latest version: the stack card shows file C
    // with a v3 badge and file B's card disappears from the folder
    await expect(page.getByText('v3', { exact: true })).toBeVisible()
    await expect(fileCard(page, fileC.name)).toBeVisible()
    await expect(fileCard(page, fileB.name)).not.toBeVisible()

    await expect
      .poll(() =>
        prisma.asset.findUnique({
          where: { id: stack.id },
          select: { fileCount: true },
        }),
      )
      .toEqual({ fileCount: 3 })

    const versions = await prisma.asset.findMany({
      where: { parentId: stack.id, type: 'file' },
    })
    expect(versions.map((v) => v.id).sort()).toEqual([fileA.id, fileB.id, fileC.id].sort())
  })
})
