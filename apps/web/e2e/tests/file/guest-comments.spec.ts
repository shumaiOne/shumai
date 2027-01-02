import { drawAnnotation, seekToCommentTime } from '../../helpers/media'
import { expect, test } from '../../fixtures'
import { apiAddAssetsToShare, apiCreateShare } from '../../helpers/files'

for (const layout of ['desktop', 'mobile']) {
  test(`guest comments survive switching shares and losing cookies on ${layout}`, async ({
    browser,
    file,
  }) => {
    const { context, projectId, fileId } = file
    const makeShare = async (name: string) => {
      const share = await apiCreateShare(context.request, projectId, name)
      await apiAddAssetsToShare(context.request, share.id, [fileId])
      return share.id
    }
    const a = await makeShare('Review A')
    const b = await makeShare('Review B')
    const guest = await browser.newContext(
      layout === 'mobile' ? { viewport: { width: 390, height: 844 } } : {},
    )
    try {
      const page = await guest.newPage()
      const open = async (id: string) => {
        await page.goto(`/share/${id}/files/${fileId}`)
      }
      const editor = page.locator('[contenteditable="true"]:visible').first()
      const send = async (text: string) => {
        await editor.fill(text)
        await editor.press('Enter')
      }
      const confirm = async () => {
        await page.locator('#name').fill('Reviewer')
        await page.locator('#email').fill('reviewer@example.com')
        await page.getByRole('button', { name: 'Confirm', exact: true }).click()
      }
      const posted = async (text: string) => {
        await expect(editor).toBeEmpty()
        await expect(page.getByText(text, { exact: true })).toHaveCount(1)
      }
      await open(a)
      await send('First review')
      await confirm()
      await posted('First review')

      await open(b)
      await send('Second review')
      await page.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(editor).toHaveText('Second review')
      await editor.press('Enter')
      await confirm()
      await posted('Second review')

      await open(a)
      await send('Returning reviewer')
      await posted('Returning reviewer')
      await guest.clearCookies({ name: `shumai_guest_${a}` })
      const statuses: number[] = []
      page.on('response', (res) => {
        if (res.request().method() === 'POST' && res.url().endsWith('/comments'))
          statuses.push(res.status())
      })
      await send('Recovered draft')
      await confirm()
      await posted('Recovered draft')
      expect(statuses).toEqual([401, 201])
    } finally {
      await guest.close()
    }
  })
}

test.describe('public video feedback', () => {
  test.use({ fileOptions: { mediaType: 'video' } })
  test('a guest retry preserves the annotated reply to a signed-in comment', async ({
    file,
    browser,
    prisma,
  }) => {
    const { context, projectId, fileId, page } = file
    const share = await apiCreateShare(context.request, projectId, 'Video review')
    await apiAddAssetsToShare(context.request, share.id, [fileId])
    await expect
      .poll(async () => (await prisma.asset.findUnique({ where: { id: fileId } }))?.status, {
        timeout: 60000,
      })
      .toBe('processed')
    const url = `/share/${share.id}/files/${fileId}`
    await page.goto(url)
    const ownerEditor = page.locator('[contenteditable="true"]').first()
    await ownerEditor.fill('Please review')
    await ownerEditor.press('Enter')
    await expect(ownerEditor).toBeEmpty()
    await expect(page.getByText('Please review', { exact: true })).toBeVisible()
    const guest = await browser.newContext()
    try {
      const review = await guest.newPage()
      await review.goto(url)
      await review.evaluate((id) => localStorage.setItem(`guest_user_id_${id}`, 'stale'), share.id)
      await review.getByRole('button', { name: 'Reply', exact: true }).click()
      await seekToCommentTime(review.locator('video').first())
      await drawAnnotation(review)
      const bodies: unknown[] = []
      review.on('request', (req) => {
        if (req.method() === 'POST' && req.url().endsWith('/comments'))
          bodies.push(req.postDataJSON())
      })
      const input = review.locator('[contenteditable="true"]').first()
      await input.fill('See highlighted area')
      await input.press('Enter')
      await review.locator('#name').fill('Reviewer')
      await review.locator('#email').fill('reviewer@example.com')
      // Leave the comments tab before the retry completes. The next draft
      // must not inherit the previous drawing or reply target.
      const pending = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      await review.route('**/comments', async (route) => {
        if (route.request().method() !== 'POST') return route.continue()
        pending.resolve()
        await release.promise
        await route.continue()
      })
      await review.getByRole('button', { name: 'Confirm', exact: true }).click()
      await pending.promise
      const posted = review.waitForResponse(
        (res) => res.request().method() === 'POST' && res.url().endsWith('/comments'),
      )
      try {
        await review.getByRole('tab', { name: 'Fields' }).click()
        await expect(input).toHaveCount(0)
      } finally {
        release.resolve()
      }
      expect((await posted).status()).toBe(201)
      await review.getByRole('tab', { name: 'Comments' }).click()
      await expect(input).toBeEmpty()
      await expect(review.getByText('See highlighted area', { exact: true })).toBeVisible()
      expect(bodies).toHaveLength(2)
      expect(bodies[0]).toMatchObject({
        replyToId: expect.any(String),
        second: expect.closeTo(1, 1),
        annotations: expect.arrayContaining([expect.anything()]),
      })
      expect(bodies[1]).toEqual(bodies[0])
      await input.fill('New top-level comment')
      await input.press('Enter')
      await expect(input).toBeEmpty()
      expect(bodies[2]).toMatchObject({ annotations: [] })
      expect(bodies[2]).not.toHaveProperty('replyToId')
    } finally {
      await guest.close()
    }
  })
})

for (const failure of ['password', 'network', 'repeated guest rejection']) {
  test(`public comments keep drafts on ${failure}`, async ({ browser, file }) => {
    const { context, projectId, fileId } = file
    const share = await apiCreateShare(context.request, projectId, 'Review')
    await apiAddAssetsToShare(context.request, share.id, [fileId])
    const guest = await browser.newContext()
    try {
      const page = await guest.newPage()
      await page.goto(`/share/${share.id}/files/${fileId}`)
      await page.evaluate((id) => localStorage.setItem(`guest_user_id_${id}`, 'stale'), share.id)
      let attempts = 0
      await page.route('**/comments', (route) => {
        if (route.request().method() !== 'POST') return route.continue()
        attempts++
        if (failure === 'network') return route.abort()
        return route.fulfill({
          status: 401,
          json:
            failure === 'password'
              ? { error: 'Unauthorized' }
              : { error: 'Unauthorized', code: 'GUEST_IDENTITY_REQUIRED' },
        })
      })
      const editor = page.locator('[contenteditable="true"]').first()
      await editor.fill('Keep this draft')
      await editor.press('Enter')
      if (failure === 'repeated guest rejection') {
        await page.locator('#name').fill('Reviewer')
        await page.locator('#email').fill('reviewer@example.com')
        await page.getByRole('button', { name: 'Confirm', exact: true }).click()
      }
      await expect(page.getByText('Failed to post comment')).toBeVisible()
      await expect(page.locator('#email')).toBeHidden()
      await expect(editor).toHaveText('Keep this draft')
      expect(attempts).toBe(failure === 'repeated guest rejection' ? 2 : 1)
    } finally {
      await guest.close()
    }
  })
}
