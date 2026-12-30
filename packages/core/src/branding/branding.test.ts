import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { prisma } from '@shumai/db'
import { setupTestDbHooks } from '@shumai/db/test'
import { brandingImageSizes } from '@shumai/dtos'
import sharp from 'sharp'
import { teamService } from '../team/team'
import { s3Service } from '../s3/s3'
import { brandingService } from './branding'

async function crop(width = 512, height = 512) {
  const data = await sharp({
    create: { width, height, channels: 4, background: { r: 20, g: 100, b: 180, alpha: 0.5 } },
  })
    .png()
    .toBuffer()
  return new File([new Uint8Array(data)], 'image.png', { type: 'image/png' })
}

describe('instance branding', () => {
  setupTestDbHooks()
  const objects = new Map<string, Buffer>()
  beforeEach(() => {
    objects.clear()
    vi.spyOn(s3Service, 'putObject').mockImplementation(async (_, key, body) => {
      if (!Buffer.isBuffer(body)) throw new Error()
      objects.set(key, body)
    })
    vi.spyOn(s3Service, 'deleteObject').mockImplementation(async (_, key) => {
      return Number(objects.delete(key))
    })
    vi.spyOn(s3Service, 'getObject').mockImplementation(async (_, key) => {
      const buffer = objects.get(key)
      if (!buffer) throw new Error('missing object')
      return { buffer, contentType: 'application/octet-stream' }
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })
  it('uses defaults before setup and rejects missing teams or images', async () => {
    expect(await brandingService.get()).toEqual({ displayName: 'Shumai', hasCustomName: false })
    await expect(brandingService.image('logo')).rejects.toMatchObject({ status: 404 })
    await expect(brandingService.update('missing', { displayName: 'X' })).rejects.toMatchObject({
      status: 404,
    })
  })
  it('stores transparent icons and an optimized portrait, independently replaces and resets them', async () => {
    const { id } = await teamService.ensureDefaultTeam()
    await prisma.team.create({
      data: {
        name: 'Other team',
        settings: { appearance: { branding: { displayName: 'Other' } } },
      },
    })
    await teamService.updateSettings(id, 'appearance.hideAgent', true)
    const saved = await brandingService.update(id, {
      displayName: 'Studio',
      logo: await crop(),
      signInImage: await crop(1200, 1600),
    })
    expect(await brandingService.get()).toEqual(saved)
    expect(saved.logoUrl).toMatch(/^\/api\/branding\/logo\?v=/)
    expect(saved.signInImageUrl).toContain('sign-in-image?v=')
    expect(saved).not.toHaveProperty('logoKey')
    expect((await teamService.getSettings(id)).appearance).toEqual({ hideAgent: true })
    for (const size of brandingImageSizes) {
      const icon = await brandingService.image(String(size))
      expect(await sharp(icon.buffer).metadata()).toMatchObject({
        format: 'png',
        width: size,
        height: size,
        hasAlpha: true,
      })
    }
    expect(
      await sharp((await brandingService.image('sign-in-image')).buffer).metadata(),
    ).toMatchObject({ format: 'webp', width: 1200, height: 1600 })
    await expect(brandingService.image('../other')).rejects.toMatchObject({ status: 404 })
    const old = [...objects.keys()].filter((k) => k.startsWith('branding/logos/'))
    expect(old).toHaveLength(brandingImageSizes.length + 1)
    const replaced = await brandingService.update(id, { logo: await crop() })
    expect(replaced.logoUrl).not.toEqual(saved.logoUrl)
    expect(replaced.signInImageUrl).toEqual(saved.signInImageUrl)
    expect(replaced.displayName).toBe('Studio')
    expect(old.some((key) => objects.has(key))).toBe(false)
    await brandingService.update(id, { displayName: '', logo: 'reset', signInImage: 'reset' })
    expect(objects.size).toBe(0)
    expect((await brandingService.get()).logoUrl).toBeUndefined()
    expect((await brandingService.get()).displayName).toBe('Shumai')
  })
  it.each([
    ['invalid bytes', async () => new File(['bad'], 'bad.png'), 400],
    ['incorrect crop', () => crop(16, 24), 400],
    ['oversized input', async () => new File([new Uint8Array(6 * 1024 * 1024)], 'large.png'), 413],
  ] as const)('rejects %s without changing settings', async (_, file, status) => {
    const team = await teamService.ensureDefaultTeam()
    await expect(
      brandingService.update(team.id, { displayName: 'X', logo: await file() }),
    ).rejects.toMatchObject({ status })
    expect(s3Service.putObject).not.toHaveBeenCalled()
    expect((await prisma.team.findUniqueOrThrow({ where: { id: team.id } })).settings).toEqual(
      team.settings,
    )
  })
  it('rolls back partial uploads and preserves the previous image', async () => {
    const { id } = await teamService.ensureDefaultTeam()
    const original = await brandingService.update(id, { displayName: 'Old', logo: await crop() })
    const keys = [...objects.keys()]
    vi.mocked(s3Service.putObject)
      .mockImplementationOnce(async (_, key) => {
        objects.set(key, Buffer.alloc(1))
      })
      .mockRejectedValueOnce(new Error('offline'))
    await expect(
      brandingService.update(id, { displayName: 'Changed', logo: await crop() }),
    ).rejects.toThrow('offline')
    expect(await brandingService.get()).toEqual(original)
    expect([...objects.keys()]).toEqual(keys)
  })
  it('keeps concurrent settings updates and cleans up conflicting uploads', async () => {
    const { id } = await teamService.ensureDefaultTeam()
    vi.mocked(s3Service.putObject).mockImplementationOnce(async () => {
      await teamService.updateSettings(id, 'appearance.hideAgent', true)
    })
    await expect(
      brandingService.update(id, { displayName: 'New', logo: await crop() }),
    ).rejects.toMatchObject({ status: 409 })
    expect(objects.size).toBe(0)
    expect((await teamService.getSettings(id)).appearance?.hideAgent).toBe(true)
  })
})
