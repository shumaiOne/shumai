import { afterEach, describe, expect, it, vi } from 'vitest'
import { getPublicInviteUrl, getSiteUrls } from './site-url'
import { emailService } from './notification/email'
import { getDefaultOauthRedirectUri } from './mcp/mcp-oauth-provider'

const local = 'http://localhost:3011'
const site = 'https://site.example.com/shumai'
const auth = 'https://auth.example.com'
const app = 'https://mail.example.com'
const redirect = 'https://callback.example.com'

describe('public URL configuration', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it.each([
    { name: 'blank', site: '  ' },
    { name: 'invalid', site: 'invalid' },
    { name: 'non-web scheme', site: 'javascript:alert(1)' },
    { name: 'credentials', site: 'https://user:pass@example.com' },
    { name: 'query', site: 'https://example.com/?x=1' },
    { name: 'fragment', site: 'https://example.com/#fragment' },
  ])('omits the invitation URL for a $name site', ({ site }) => {
    vi.stubEnv('SITE_URL', site)
    expect(getPublicInviteUrl('abc')).toBeUndefined()
  })

  it('encodes the invitation code as one query parameter', () => {
    vi.stubEnv('SITE_URL', local)
    expect(getPublicInviteUrl('a+b&c')).toBe(`${local}/signup?inviteCode=a%2Bb%26c`)
  })

  it.each([
    { name: 'custom port', env: {}, expected: [local, local, local, undefined] },
    {
      name: 'legacy email only',
      warn: true,
      env: { app },
      expected: [local, local, app, undefined],
    },
    { name: 'legacy auth only', warn: true, env: { auth }, expected: [auth, auth, auth, auth] },
    {
      name: 'both legacy settings',
      warn: true,
      env: { auth, app },
      expected: [auth, auth, app, auth],
    },
    {
      name: 'blank site',
      warn: true,
      env: { site: '  ', auth, app },
      expected: [auth, auth, app, auth],
    },
    { name: 'site only', env: { site: '  ' + site + '/// ' }, expected: [site, site, site, site] },
    {
      name: 'private notification address with public site',
      env: { site, auth: local, app, email: '  http://localhost:3011/team///  ' },
      expected: [local, site, local + '/team', site],
    },
    {
      name: 'email override without site supersedes legacy email',
      env: { email: site, app },
      expected: [local, local, site, undefined],
    },
    {
      name: 'blank email override falls back to site',
      env: { email: '  ', site, app },
      expected: [site, site, site, site],
    },
    { name: 'separate issuer', env: { site, auth, app }, expected: [auth, site, site, site] },
    {
      name: 'explicit redirect',
      env: { site, auth, app, redirect },
      expected: [auth, site, site, redirect],
    },
  ])('$name', async ({ env, expected, warn = false }) => {
    vi.stubEnv('SHUMAI_SERVER_PORT', '3011')
    vi.stubEnv('SITE_URL', env.site)
    vi.stubEnv('BETTER_AUTH_URL', env.auth)
    vi.stubEnv('APP_URL', env.app)
    vi.stubEnv('EMAIL_LINK_BASE_URL', env.email)
    vi.stubEnv('MCP_OAUTH_REDIRECT_BASE_URL', env.redirect)
    vi.resetModules()
    const { authBaseUrl, mcpResource } = await import('./auth/auth')
    const [issuer, resource, email, callback] = expected
    expect(getSiteUrls().site).toBe(resource)
    expect(getSiteUrls().usesLegacyFallback).toBe(warn)
    expect(authBaseUrl).toBe(issuer)
    expect(mcpResource).toBe(`${resource}/mcp`)
    expect(emailService.getBaseUrl()).toBe(email)
    expect(getDefaultOauthRedirectUri()).toBe(callback && `${callback}/api/mcp/oauth/callback`)
  })

  it.each([
    { name: 'remote HTTP issuer', site, auth: 'http://auth.example.com', enabled: false },
    { name: 'remote HTTP resource', site: 'http://site.example.com', auth, enabled: false },
    { name: 'separate HTTPS addresses', site, auth, enabled: true },
    { name: 'loopback issuer', site, auth: local, enabled: true },
  ])('checks MCP OAuth eligibility for $name', async ({ site, auth, enabled }) => {
    vi.stubEnv('SITE_URL', site)
    vi.stubEnv('BETTER_AUTH_URL', auth)
    vi.resetModules()
    const { isMcpOauthEnabled } = await import('./auth/auth')
    expect(isMcpOauthEnabled).toBe(enabled)
  })
})
