import { expect, type Locator, type Page } from '@playwright/test'

export async function seekToCommentTime(media: Locator) {
  await expect(media).toBeVisible({ timeout: 30_000 })
  await expect
    .poll(() => media.evaluate((el: HTMLMediaElement) => el.readyState))
    .toBeGreaterThan(0)
  await media.evaluate((el: HTMLMediaElement) => {
    el.currentTime = 1
  })
  await expect(media).toHaveJSProperty('seeking', false)
  await expect
    .poll(() => media.evaluate((el: HTMLMediaElement) => el.currentTime))
    .toBeGreaterThan(0)
}

export async function drawAnnotation(page: Page) {
  // Toggle drawing mode
  const drawToggleBtn = page.getByTitle('Toggle Annotation')
  await expect(drawToggleBtn).toBeVisible()
  await drawToggleBtn.click()

  // Perform drawing gesture on canvas overlay
  const canvas = page.locator('.konvajs-content canvas').first()
  await expect(canvas).toBeVisible()
  const box = await canvas.boundingBox()
  if (!box) throw new Error('Drawing surface has no bounding box')
  const startX = box.x + box.width * 0.3
  const startY = box.y + box.height * 0.3
  const endX = box.x + box.width * 0.6
  const endY = box.y + box.height * 0.6
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(endX, endY, { steps: 5 })
  await page.mouse.up()
}

export async function expectAnnotation(canvases: Locator) {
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
}
