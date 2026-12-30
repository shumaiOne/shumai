import { teamService } from '../team/team'
import { Prisma, prisma } from '@shumai/db'
import { brandingImageSizes, type BrandingUpdate, type PublicBranding } from '@shumai/dtos'
import { HTTPException } from 'hono/http-exception'
import sharp from 'sharp'
import { ulid } from 'ulid'
import { s3Service } from '../s3/s3'
import { logger } from '../logger'

type Branding = NonNullable<PrismaJson.AppearanceSettings['branding']>
const bucket = () => process.env.S3_BUCKET || 'shumai'
const iconKey = (logo: string, size: number) => logo.replace(/logo\.png$/, `favicon-${size}.png`)
const logoFiles = (logo: string) => [logo, ...brandingImageSizes.map((size) => iconKey(logo, size))]

function resolveBranding(brand: Branding): PublicBranding {
  return {
    displayName: brand.displayName || 'Shumai',
    hasCustomName: !!brand.displayName,
    logoUrl: brand.logoKey && '/api/branding/logo?v=' + brand.logoKey.split('/')[2],
    signInImageUrl:
      brand.signInImageKey && '/api/branding/sign-in-image?v=' + brand.signInImageKey.split('/')[2],
  }
}

async function encode(file: File, logo: boolean) {
  if (file.size > (logo ? 5 : 10) * 1024 * 1024) throw new HTTPException(413)
  try {
    const input = sharp(await file.arrayBuffer(), { limitInputPixels: 1200 * 1600 })
    const meta = await input.metadata()
    if (
      !['png', 'jpeg', 'webp'].includes(meta.format) ||
      meta.width !== (logo ? 512 : 1200) ||
      meta.height !== (logo ? 512 : 1600)
    )
      throw new Error('Invalid crop')
    return await (logo ? input.png() : input.webp({ quality: 90 })).toBuffer()
  } catch {
    throw new HTTPException(400, { message: 'Invalid branding image' })
  }
}

async function cleanup(keys: string[]) {
  await Promise.all(
    keys.map(async (key) => {
      try {
        await s3Service.deleteObject(bucket(), key)
      } catch (err) {
        logger.warn({ err, key }, 'Failed to remove branding image')
      }
    }),
  )
}

class BrandingService {
  private async current() {
    const team = await teamService.findDefaultTeam()
    return team?.settings?.appearance?.branding ?? {}
  }

  async get() {
    return resolveBranding(await this.current())
  }

  async image(asset: string) {
    const brand = await this.current()
    const size = brandingImageSizes.find((n) => asset === String(n))
    const key =
      asset === 'logo'
        ? brand.logoKey
        : asset === 'sign-in-image'
          ? brand.signInImageKey
          : size && brand.logoKey
            ? iconKey(brand.logoKey, size)
            : undefined
    if (!key) throw new HTTPException(404)
    const { buffer } = await s3Service.getObject(bucket(), key)
    return { buffer, contentType: asset === 'sign-in-image' ? 'image/webp' : 'image/png' }
  }

  async update(teamId: string, input: BrandingUpdate) {
    const team = await prisma.team.findUnique({ where: { id: teamId }, select: { settings: true } })
    if (!team) throw new HTTPException(404)
    const settings = team.settings ?? {}
    const previous = settings.appearance?.branding ?? {}
    const next: Branding = { ...previous }
    if (input.displayName) next.displayName = input.displayName
    else if (input.displayName === '') delete next.displayName
    const uploads = new Map<string, Buffer>()
    const obsolete: string[] = []
    if (input.logo) {
      if (previous.logoKey) obsolete.push(...logoFiles(previous.logoKey))
      delete next.logoKey
      if (input.logo !== 'reset') {
        next.logoKey = `branding/logos/${ulid()}/logo.png`
        const logo = await encode(input.logo, true)
        uploads.set(next.logoKey, logo)
        for (const size of brandingImageSizes) {
          uploads.set(
            iconKey(next.logoKey, size),
            size === 512 ? logo : await sharp(logo).resize(size).png().toBuffer(),
          )
        }
      }
    }
    if (input.signInImage) {
      if (previous.signInImageKey) obsolete.push(previous.signInImageKey)
      delete next.signInImageKey
      if (input.signInImage !== 'reset') {
        next.signInImageKey = `branding/sign-in-images/${ulid()}/image.webp`
        uploads.set(next.signInImageKey, await encode(input.signInImage, false))
      }
    }

    try {
      for (const [key, data] of uploads) {
        await s3Service.putObject(
          bucket(),
          key,
          data,
          data.length,
          key.endsWith('.png') ? 'image/png' : 'image/webp',
        )
      }
      // Avoid replacing a concurrent settings edit or deleting its active images.
      const result = await prisma.team.updateMany({
        where: {
          id: teamId,
          settings: {
            equals:
              team.settings === null ? Prisma.AnyNull : (team.settings as Prisma.InputJsonValue),
          },
        },
        data: { settings: { ...settings, appearance: { ...settings.appearance, branding: next } } },
      })
      if (!result.count)
        throw new HTTPException(409, {
          message: 'Team settings changed concurrently. Please retry.',
        })
    } catch (err) {
      await cleanup([...uploads.keys()])
      throw err
    }
    await cleanup(obsolete)
    return resolveBranding(next)
  }
}
export const brandingService = new BrandingService()
