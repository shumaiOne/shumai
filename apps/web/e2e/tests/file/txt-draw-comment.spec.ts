import { drawAnnotation, expectAnnotation } from '../../helpers/media'
import { expect, test } from '../../fixtures'

test.use({ fileOptions: { mediaType: 'text' } })

test('upload a txt file, create a comment with draw', async ({ file, prisma }) => {
  const { page, projectId, fileId } = file
  const commentText = `Txt draw comment ${Date.now()}`

  // Wait for background transcode worker to complete (txt -> pdf proxy)
  await expect
    .poll(
      async () => {
        const asset = await prisma.asset.findUnique({ where: { id: fileId } })
        return asset?.status
      },
      { timeout: 60_000 },
    )
    .toBe('processed')

  await page.goto(`/projects/${projectId}/files/${fileId}`)

  // Verify PDF viewer container or page is loaded
  await expect(page.locator('.pdf-viewer, canvas, [data-testid="pdf-viewer"]').first()).toBeVisible(
    {
      timeout: 30_000,
    },
  )

  await drawAnnotation(page)

  // Type comment text and send
  const input = page.locator('[contenteditable="true"]').first()
  await input.fill(commentText)
  const sendBtn = page.locator('button:has(svg.lucide-arrow-up)').last()
  await sendBtn.click()

  // Verify comment card appears in sidebar
  await expect(page.getByText(commentText)).toBeVisible()

  // Ensure comment is persisted in DB before page reload
  await expect
    .poll(async () => {
      return prisma.assetComment.findFirst({
        where: { assetId: fileId, message: commentText },
      })
    })
    .toMatchObject({ annotation: expect.arrayContaining([expect.anything()]) })

  // Reload page and click comment in right sidebar
  await page.reload()
  const commentCard = page.getByText(commentText).first()
  await expect(commentCard).toBeVisible()
  await commentCard.click()

  // Verify draw annotation is rendered on canvas
  await expectAnnotation(page.locator('.konvajs-content canvas'))
})
