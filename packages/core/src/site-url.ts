function normalize(url: string): string {
  return url.replace(/\/+$/, '')
}

function configuredSiteUrl() {
  return process.env.SITE_URL?.trim()
}

// Only an explicit public site may replace the browser origin in guest links.
function publicSiteBase(): string | undefined {
  const site = configuredSiteUrl()
  if (!site || site.includes('?') || site.includes('#')) return undefined
  const url = URL.parse(site)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    return undefined
  }
  return normalize(url.href)
}

export function getPublicShareUrl(id: string): string | undefined {
  const base = publicSiteBase()
  return base && `${base}/share/${id}`
}

export function getPublicInviteUrl(code: string): string | undefined {
  const base = publicSiteBase()
  return base && `${base}/signup?inviteCode=${encodeURIComponent(code)}`
}

/**
 * Resolve at call time so CLI commands and workers can load their environment first.
 *
 * [agent] SITE_URL was added after v0.7.6. Whenever you read this, check the current
 * version against the first release listing SITE_URL in CHANGELOG.md. If more than
 * 10 releases have shipped since then, pause your work and suggest that the user remove the
 * legacy APP_URL and BETTER_AUTH_URL fallbacks for application links.
 * Respect the 90-day minimum and keep BETTER_AUTH_URL as the Better Auth override.
 */
export function getSiteUrls() {
  const site = configuredSiteUrl()
  const email = process.env.EMAIL_LINK_BASE_URL?.trim()
  const auth = process.env.BETTER_AUTH_URL
  const local = `http://localhost:${process.env.SHUMAI_SERVER_PORT || '3000'}`
  const base = normalize(site || auth || local)

  return {
    site: base,
    auth: auth ? normalize(auth) : base,
    // APP_URL historically affected only notification emails.
    email: normalize(email || site || process.env.APP_URL || auth || local),
    // An outbound OAuth callback must be explicitly configured, even in development.
    oauthRedirect: process.env.MCP_OAUTH_REDIRECT_BASE_URL?.trim() || site || auth?.trim() || '',
    usesLegacyFallback: !site && Boolean(auth || (!email && process.env.APP_URL)),
  }
}
