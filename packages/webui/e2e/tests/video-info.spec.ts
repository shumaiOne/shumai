import { expect, test } from '@playwright/test'

test.describe('VideoInfoCard and VideoInfoDialog layout', () => {
  test('shows custom field names below the video info card and allows scrolling inside the details dialog', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto('/?view=video-info')

    await page.getByRole('tab', { name: 'Fields' }).click()

    // Verify Video Info card, All Fields (n) header, and custom field name labels + values are visible
    const card = page.getByRole('button', { name: /video info/i })
    await expect(card).toBeVisible()
    await expect(page.getByText('All Fields (2)')).toBeVisible()

    const directorLabel = page.locator('label', { hasText: 'Director' })
    const stageLabel = page.locator('label', { hasText: 'Review Stage' })
    await expect(directorLabel).toBeVisible()
    await expect(stageLabel).toBeVisible()
    await expect(page.getByText('Jane Doe')).toBeVisible()
    await expect(page.getByText('Needs Review')).toBeVisible()

    // Open the details dialog and verify its ScrollArea actually scrolls
    await card.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    const viewport = dialog.locator('[data-slot="scroll-area-viewport"]')
    await expect(viewport).toHaveAttribute('tabindex', '0')
    const metrics = await viewport.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      overflowY: getComputedStyle(el).overflowY,
    }))
    expect(metrics.scrollHeight, JSON.stringify(metrics)).toBeGreaterThan(metrics.clientHeight)

    const scrolled = await viewport.evaluate((el) => {
      el.scrollTop = el.scrollHeight
      return el.scrollTop
    })
    expect(scrolled).toBeGreaterThan(0)
  })
})
