import { expect, test } from '../../fixtures'

test.use({ fileOptions: { mediaType: 'video' } })

test('upload a video file, create a comment with draw at a non-zero timestamp', async ({
  file,
  prisma,
}) => {
  const { page, projectId, fileId } = file
  const commentText = `Video draw comment ${Date.now()}`

  // Wait for video transcode completion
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

  // Wait for video element to be visible
  const video = page.locator('video').first()
  await expect(video).toBeVisible({ timeout: 30_000 })

  // Seek video to non-zero timestamp (e.g. 1 second)
  await page.evaluate(() => {
    const v = document.querySelector('video')
    if (v) v.currentTime = 1
  })
  await page.waitForTimeout(500)

  // Toggle drawing mode
  const drawToggleBtn = page.getByTitle('Toggle Annotation')
  await expect(drawToggleBtn).toBeVisible()
  await drawToggleBtn.click()

  // Perform drawing gesture on canvas overlay
  const canvas = page.locator('.konvajs-content canvas').first()
  await expect(canvas).toBeVisible()
  const box = await canvas.boundingBox()
  if (box) {
    const startX = box.x + box.width * 0.3
    const startY = box.y + box.height * 0.3
    const endX = box.x + box.width * 0.6
    const endY = box.y + box.height * 0.6
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(endX, endY, { steps: 5 })
    await page.mouse.up()
  }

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
    .not.toBeNull()

  // Reload page
  await page.reload()

  // Click the comment in right sidebar
  const commentCard = page.getByText(commentText).first()
  await expect(commentCard).toBeVisible()
  await commentCard.click()

  // Verify video jumped to timestamp and draw annotation is shown on canvas
  await expect
    .poll(async () => {
      return page.evaluate(() => {
        const v = document.querySelector('video')
        return v ? v.currentTime : 0
      })
    })
    .toBeGreaterThan(0)

  await expect(page.locator('.konvajs-content canvas').first()).toBeVisible()
})

test('open a clustered comment outside the first page and remember timecode sorting', async ({
  file,
  prisma,
}) => {
  const { page, projectId, fileId, email } = file
  await expect
    .poll(async () => (await prisma.asset.findUnique({ where: { id: fileId } }))?.status, {
      timeout: 60_000,
    })
    .toBe('processed')

  await page.goto(`/projects/${projectId}/files/${fileId}`)
  await page.getByRole('button', { name: 'Hide Right Sidebar' }).click()
  await expect(page.getByRole('tab', { name: 'Comments' })).toHaveCount(0)
  await expect(page.getByTestId('comment-timeline')).toBeVisible()
  await expect(page.getByTestId('comment-timeline-marker')).toHaveCount(0)

  const author = await prisma.user.findUniqueOrThrow({ where: { email } })
  const comment = (message: string) => ({ assetId: fileId, creatorId: author.id, message })
  await prisma.assetComment.createMany({
    data: Array.from({ length: 22 }, (_, index) => comment(`Untimed feedback ${index}`)),
  })
  const selected = await prisma.assetComment.create({
    data: {
      ...comment('Move this box'),
      second: 0.5,
      annotation: [
        {
          type: 'box',
          color: '#ff0000',
          points: [
            [0.25, 0.25],
            [0.75, 0.75],
          ],
        },
      ],
    },
  })
  const longWord = 'LongFeedback'.repeat(16)
  await prisma.assetComment.create({
    data: { ...comment(`Same frame <@${author.id}> ${longWord}`), second: 0.5 },
  })
  const start = await prisma.assetComment.create({ data: { ...comment('Start here'), second: 0 } })

  const selectedCard = page.locator(`[data-comment-id="${selected.id}"]`)
  await expect(selectedCard).toHaveCount(0)
  await expect(page.getByTestId('comment-timeline-marker')).toHaveCount(2)

  const cluster = page.getByRole('button', { name: '2 comments', exact: true })
  await cluster.hover()
  const preview = page.getByRole('dialog', { name: '2 comments', exact: true })
  const longPreview = preview.getByText(`Same frame @${author.name} ${longWord}`)
  await expect(longPreview).toBeVisible()
  await expect
    .poll(() => longPreview.evaluate((element) => element.scrollWidth <= element.clientWidth))
    .toBe(true)

  // Let the selected thread render before the first page can insert comments above it.
  let releaseCommentList: () => void = () => {}
  const commentListGate = new Promise<void>((resolve) => {
    releaseCommentList = resolve
  })
  await page.route(
    (url) => url.pathname === `/api/files/${fileId}/comments`,
    async (route) => {
      await commentListGate
      await route.continue()
    },
    { times: 1 },
  )

  try {
    const threadResponse = page.waitForResponse((response) =>
      response.url().endsWith(`/comments/threads/${selected.id}`),
    )
    await preview.getByRole('button', { name: /Move this box/ }).click()
    expect((await threadResponse).ok()).toBe(true)
    await expect(selectedCard).toHaveAttribute('aria-current', 'true')
    await expect(selectedCard).toBeInViewport()
  } finally {
    releaseCommentList()
  }
  await expect(page.getByText(/^Untimed feedback \d+$/).first()).toBeAttached()
  await expect(selectedCard).toBeInViewport()
  const video = page.getByTestId('video-area').locator('video').first()
  await expect
    .poll(() => video.evaluate((element) => (element as HTMLVideoElement).currentTime))
    .toBeCloseTo(0.5, 1)

  const canvases = page.getByTestId('video-area').locator('.konvajs-content canvas')
  await expect
    .poll(() =>
      canvases.evaluateAll((elements) =>
        elements.some((element) => {
          if (!(element instanceof HTMLCanvasElement)) return false
          const pixels = element
            .getContext('2d')
            ?.getImageData(0, 0, element.width, element.height).data
          return pixels?.some((value, index) => index % 4 === 3 && value > 0) ?? false
        }),
      ),
    )
    .toBe(true)

  const dateSort = page.getByRole('button', { name: /Sort by Date created/ })
  await dateSort.click()
  const savedSort = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' && response.url().endsWith('/appearance.commentSort'),
  )
  await page.getByRole('menuitemradio', { name: 'Timecode' }).click()
  expect((await savedSort).ok()).toBe(true)
  const firstComment = page.locator('[data-comment-id]').first()
  await expect(firstComment).toHaveAttribute('data-comment-id', start.id)

  await page.reload()
  await expect(page.getByRole('button', { name: /Sort by Timecode/ })).toBeVisible()
  await expect(firstComment).toHaveAttribute('data-comment-id', start.id)
})
