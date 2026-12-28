function normalize(url: string): string {
  return url.replace(/\/+$/, '')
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
  const site = process.env.SITE_URL?.trim()
  const auth = process.env.BETTER_AUTH_URL
  const local = `http://localhost:${process.env.SHUMAI_SERVER_PORT || '3000'}`
  const base = normalize(site || auth || local)

  return {
    site: base,
    auth: auth ? normalize(auth) : base,
    // APP_URL historically affected only notification emails.
    email: !site && process.env.APP_URL ? normalize(process.env.APP_URL) : base,
    // An outbound OAuth callback must be explicitly configured, even in development.
    oauthRedirect: process.env.MCP_OAUTH_REDIRECT_BASE_URL?.trim() || site || auth?.trim() || '',
    usesLegacyFallback: !site && Boolean(auth || process.env.APP_URL),
  }
}
