import { z } from 'zod'
import { AsyncLocalStorage } from 'node:async_hooks'
import { betterAuth } from 'better-auth'
import { jwt } from 'better-auth/plugins'
import { mcp } from '@better-auth/mcp'
import { prismaAdapter } from 'better-auth/adapters/prisma'
import { prisma } from '@shumai/db'
import { teamService } from '@shumai/core/src/team/team'
import { inviteService } from '@shumai/core/src/invite/invite'
import { createAuthMiddleware } from 'better-auth/api'
import { userMetadataService } from '@shumai/core/src/user-metadata/user-metadata'
import { logger } from '@shumai/core/src/logger'

const signupFields = z.object({ inviteCode: z.string().optional(), locale: z.unknown().optional() })
const signupResult = z.object({ user: z.object({ id: z.string().min(1) }) })

interface GeneratedResetLink {
  url: string
  token: string
}

const resetLinkStorage = new AsyncLocalStorage<GeneratedResetLink>()

export const authBaseUrl = (
  process.env.BETTER_AUTH_URL || `http://localhost:${process.env.SHUMAI_SERVER_PORT || '3000'}`
).replace(/\/+$/, '')
export const mcpResource = `${authBaseUrl}/mcp`
export { hashPassword } from 'better-auth/crypto'

/**
 * Checks whether a host is a loopback address (localhost, 127.0.0.0/8, or [::1]).
 */
export function isLoopbackHost(hostname: string): boolean {
  const ipv4Octets = hostname.split('.')
  const isIpv4Loopback =
    ipv4Octets.length === 4 &&
    ipv4Octets[0] === '127' &&
    ipv4Octets.every((octet) => /^\d+$/.test(octet) && Number(octet) <= 255)
  return hostname === 'localhost' || hostname === '[::1]' || isIpv4Loopback
}

/**
 * Validates whether an MCP resource URL meets RFC 9728 and MCP security requirements
 * (HTTPS required unless using a localhost or loopback IP address).
 */
export function isMcpResourceValid(resource: string): { valid: boolean; error?: string } {
  if (typeof resource !== 'string' || !resource) {
    return { valid: false, error: 'MCP resource must be a non-empty string URL' }
  }
  let url: URL
  try {
    url = new URL(resource)
  } catch {
    return { valid: false, error: 'MCP resource must be an absolute URL' }
  }
  if (url.username || url.password) {
    return { valid: false, error: 'MCP resource URL must not contain credentials' }
  }
  if (resource.includes('#')) {
    return { valid: false, error: 'MCP resource URL must not contain a fragment' }
  }
  if (resource.includes('?')) {
    return { valid: false, error: 'MCP resource URL must not contain a query' }
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackHost(url.hostname))) {
    return {
      valid: false,
      error:
        'MCP resource URL must use HTTPS, except for localhost or loopback IP development URLs',
    }
  }
  return { valid: true }
}

const mcpValidation = isMcpResourceValid(mcpResource)
export const isMcpOauthEnabled = mcpValidation.valid
if (!isMcpOauthEnabled) {
  logger.error(
    { mcpResource, error: mcpValidation.error },
    'MCP OAuth 2.1 is disabled: resource URL must use HTTPS for remote hosts. The main server and Web UI will continue running normally, but MCP OAuth clients cannot connect until HTTPS is configured.',
  )
}

export const auth = betterAuth({
  database: prismaAdapter(prisma, {
    provider: 'postgresql',
  }),
  plugins: [
    jwt(),
    ...(isMcpOauthEnabled
      ? [
          mcp({
            loginPage: '/login',
            consentPage: '/consent',
            resource: mcpResource,
            resources: [{ identifier: mcpResource, allowedScopes: ['mcp'] }],
            scopes: ['openid', 'profile', 'email', 'offline_access', 'mcp'],
            allowDynamicClientRegistration: true,
            allowUnauthenticatedClientRegistration: true,
            clientRegistrationDefaultApplicationType: 'infer',
          }),
        ]
      : []),
  ],
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 3,
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: 3600,
    sendResetPassword: async ({ url, token }) => {
      const store = resetLinkStorage.getStore()
      if (store) {
        store.url = url
        store.token = token
      }
    },
  },
  secret: process.env.BETTER_AUTH_SECRET,
  // eslint-disable-next-line @typescript-eslint/naming-convention
  baseURL: authBaseUrl,
  basePath: '/api/auth',
  trustedOrigins: [
    `http://localhost:${process.env.SHUMAI_SERVER_PORT || '3000'}`,
    `http://127.0.0.1:${process.env.SHUMAI_SERVER_PORT || '3000'}`,
  ],
  advanced: {
    disableCSRFCheck: true,
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/sign-up/email') {
        const fields = signupFields.safeParse(ctx.body)
        if (!fields.success) return ctx.json({ error: 'Invalid signup fields' }, { status: 400 })
        const { inviteCode } = fields.data

        const info = await teamService.getSignupInfo()

        if (info.initialized) {
          if (!inviteCode) {
            console.log('[Better Auth Hook] Public signup is disabled')
            return ctx.json(
              {
                error: 'Public signup is disabled',
              },
              {
                status: 403,
              },
            )
          }

          const isValid = await inviteService.validateInvite(inviteCode)
          if (!isValid) {
            return ctx.json(
              {
                error: 'Invalid or expired invite code',
              },
              {
                status: 400,
              },
            )
          }
        }
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/sign-up/email') {
        const result = signupResult.safeParse(ctx.context.returned)

        // Only proceed if the signup was successful and we have a user
        if (result.success) {
          const { user } = result.data

          const body = signupFields.parse(ctx.body)
          const inviteCode = body.inviteCode

          try {
            const info = await teamService.getSignupInfo()
            const defaultTeam = await teamService.ensureDefaultTeam()

            // If this is the very first user, make them owner
            if (info.userCount === 1) {
              await prisma.teamMember.create({
                data: {
                  teamId: defaultTeam.id,
                  userId: user.id,
                  role: 'owner',
                  scope: 'team',
                },
              })
            } else if (!inviteCode) {
              // If public signup is enabled and no invite code, add as editor
              await prisma.teamMember.create({
                data: {
                  teamId: defaultTeam.id,
                  userId: user.id,
                  role: 'editor',
                  scope: 'team',
                },
              })
            }

            if (inviteCode) {
              await inviteService.consumeInvite(inviteCode, user.id)
            }

            const locale = body.locale
            if (locale === 'en' || locale === 'zh' || locale === 'ko' || locale === 'pt-BR') {
              const joinedTeams = await prisma.teamMember.findMany({
                where: { userId: user.id },
                select: { teamId: true },
              })
              for (const member of joinedTeams) {
                await userMetadataService.upsertMetadata(user.id, member.teamId, 'locale', locale)
              }
            }
          } catch (err) {
            console.error(`[Better Auth Hook] Error in after hook: ${err}`)
          }
        }
      }
    }),
  },
})

export class AuthService {
  constructor(private readonly prismaClient: typeof prisma = prisma) {}

  async generatePasswordResetLink(email: string): Promise<string> {
    const user = await this.prismaClient.user.findUnique({
      where: { email },
    })

    if (!user) {
      throw new Error(`User with email "${email}" not found`)
    }

    const context: GeneratedResetLink = { url: '', token: '' }
    await resetLinkStorage.run(context, async () => {
      await auth.api.requestPasswordReset({
        headers: new Headers(),
        body: {
          email,
          redirectTo: '/reset-password',
        },
      })
    })

    if (context.token) {
      // Invalidate any other pending reset tokens for this user
      await this.prismaClient.verification.deleteMany({
        where: {
          value: user.id,
          identifier: {
            startsWith: 'reset-password:',
            not: `reset-password:${context.token}`,
          },
        },
      })

      const rawBaseUrl =
        process.env.BETTER_AUTH_URL ||
        `http://localhost:${process.env.SHUMAI_SERVER_PORT || '3000'}`
      const baseUrl = rawBaseUrl.replace(/\/+$/, '')
      return `${baseUrl}/reset-password?token=${context.token}`
    }

    throw new Error('Failed to generate reset link')
  }

  async resetPassword(token: string, newPassword: string): Promise<{ success: boolean }> {
    if (!token || !token.trim()) {
      throw new Error('Token is required')
    }

    if (!newPassword || newPassword.length < 3) {
      throw new Error('Password must be at least 3 characters')
    }

    await auth.api.resetPassword({
      headers: new Headers(),
      body: {
        token,
        newPassword,
      },
    })

    return { success: true }
  }
}

export const authService = new AuthService()
