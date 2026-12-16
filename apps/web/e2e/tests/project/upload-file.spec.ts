import { expect, test } from '../../fixtures'
import { fileCard } from '../../helpers/files'

const uploads = [
  {
    title: 'owner uploads a file via the "Upload File" context menu action',
    extension: 'png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAIAAAACDbGyAAAAEElEQVR4nGNgmHkGBVHIBwBfNyLesMZaCgAAAABJRU5ErkJggg==',
      'base64',
    ),
  },
  {
    title: 'owner uploads an unsupported file via context menu action',
    extension: 'bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from([0, 1, 2, 3]),
  },
]

for (const { title, extension, mimeType, buffer } of uploads) {
  test(title, async ({ project, prisma }) => {
    const { page, projectId, rootFolderId } = project
    const name = `e2e-upload-${Date.now()}.${extension}`
    await page.goto(`/projects/${projectId}`)
    await page.getByText('This folder is empty').click({ button: 'right' })
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: 'Upload File' }).click()
    await (await chooser).setFiles({ name, mimeType, buffer })

    const card = fileCard(page, name)
    await expect(card).toBeVisible()
    await expect
      .poll(
        () =>
          prisma.asset.findFirst({
            where: { name, projectId },
            select: { status: true, type: true, parentId: true },
          }),
        { timeout: 30_000 },
      )
      .toEqual({ status: 'processed', type: 'file', parentId: rootFolderId })

    if (extension === 'bin') {
      // The unsupported file falls back to a generic file icon.
      await expect(card.locator('svg.lucide-file')).toBeVisible()
    }
  })
}

for (const layout of ['desktop', 'mobile']) {
  test(`rejects oversized local uploads before creating cards on ${layout}`, async ({
    project,
  }) => {
    const { page, projectId } = project
    if (layout === 'mobile') await page.setViewportSize({ width: 360, height: 640 })
    await page.goto(`/projects/${projectId}`)
    // Send large file metadata through the real API without allocating a large file.
    await page.route('**/upload/tasks', (route) => {
      const request = route.request()
      if (request.method() !== 'POST') return route.continue()
      const body = request.postDataJSON()
      body.files = Array.from({ length: 30 }, (_, index) => ({
        ...body.files[0],
        id: String(index),
        name: index === 0 ? 'master.mov' : `${'long'.repeat(30)}-${index}.mov`,
        size: 93_000_000_000,
      }))
      return route.continue({ postData: JSON.stringify(body) })
    })
    if (layout === 'mobile')
      await page.getByRole('button', { name: 'Actions', exact: true }).click()
    else await page.getByText('This folder is empty').click({ button: 'right' })
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: 'Upload File' }).click()
    await (
      await chooser
    ).setFiles({ name: 'master.mov', mimeType: 'video/quicktime', buffer: Buffer.from('video') })
    const dialog = page.getByRole('alertdialog', { name: 'File too large' })
    await expect(dialog).toContainText('20 GiB')
    await expect(dialog).toContainText('MAX_REQUEST_BODY_SIZE')
    const rows = dialog.getByRole('listitem')
    await expect(rows.first()).toContainText('master.mov')
    await expect(rows.first()).toContainText('86.61 GiB')
    await rows.last().scrollIntoViewIfNeeded()
    await expect(rows.last()).toBeInViewport()
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toBeHidden()
    await page.reload()
    await expect(page.getByText('This folder is empty')).toBeVisible()
  })
}
