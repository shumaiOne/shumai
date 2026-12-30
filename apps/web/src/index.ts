import { loadEnvConfig } from '@shumai/core/src/env-loader'
import { getMaxRequestBodySize } from '@shumai/core/src/upload/request-limit'
import { readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production')

import index from '@shumai/webui/index.html'
import icon192 from '@shumai/webui/public/favicon-192x192.png' with { type: 'file' }
import icon512 from '@shumai/webui/public/favicon-512x512.png' with { type: 'file' }

import { closeAgentSessions, initAgentWorkflows } from '@shumai/agent'
import { app, runnerWebsocket } from '@shumai/api'
import { agentService } from '@shumai/core/src/agent/agent'
import { migrateLegacyAgentAvatars } from '@shumai/core/src/agent/migration'
import { assetService } from '@shumai/core/src/asset/asset'
import { metadataService } from '@shumai/core/src/metadata/metadata'
import { validateArchiveStorageConfig } from '@shumai/core/src/s3/archive-storage'
import { initTranscodeWorkflows } from '@shumai/transcode'
import { workflowService } from '@shumai/workflow-core'

import { runnerService } from '@shumai/core'
import { autoArchiveJobService } from '@shumai/core/src/asset/auto-archive-job'
import { logger } from '@shumai/core/src/logger'
import { getSiteUrls } from '@shumai/core/src/site-url'
import { authService } from '@shumai/core/src/auth/auth'
import { notificationJobService } from '@shumai/core/src/notification/notification-job'
import { embeddingService } from '@shumai/core/src/search/embedding-service'
import { handleDaemonCommands } from '@shumai/core/src/utils/daemon'
import { createHtmlHandler, createStaticFileHandler } from './static'
import { getServerQueues } from './workers'

if (process.argv.includes('--check')) {
  console.log('✅ Web app evaluated successfully!')
  process.exit(0)
}

const cliArgs = process.argv.slice(2)
const resetCmdIndex = cliArgs.findIndex(
  (arg) => arg === 'reset-password' || arg === 'reset-passowrd',
)

if (resetCmdIndex !== -1) {
  const email = cliArgs[resetCmdIndex + 1]
  if (!email || email.startsWith('-')) {
    console.error('Error: Please provide a valid email address.')
    console.error('Usage: shumai reset-password <email>')
    process.exit(1)
  }

  try {
    const link = await authService.generatePasswordResetLink(email)
    console.log(link)
    process.exit(0)
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    console.error(`Error: ${message}`)
    process.exit(1)
  }
}

const regenCmdIndex = cliArgs.findIndex((arg) => arg === 'regenerate-embeddings')

if (regenCmdIndex !== -1) {
  try {
    initAgentWorkflows()
    initTranscodeWorkflows()
    console.log('🔄 Regenerating embeddings...')
    const result = await embeddingService.regenerateEmbeddings()
    await workflowService.waitForPendingSubmissions()
    console.log(
      `✅ Successfully queued ${result.tasksCreated} embedding tasks for ${result.totalAssets} assets.`,
    )
    if (result.skippedTeams.length > 0) {
      console.warn(
        `⚠️ Skipped ${result.skippedTeams.length} team(s) without an active embedding agent.`,
      )
    }
    console.log('The background workers will process the embedding tasks.')
    process.exit(0)
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    console.error(`Error: ${message}`)
    process.exit(1)
  }
}

async function run() {
  if (getSiteUrls().usesLegacyFallback) {
    logger.warn(
      'Using legacy URL settings for application links. Configure SITE_URL before the legacy fallbacks are removed. Use EMAIL_LINK_BASE_URL to override SITE_URL for notification emails.',
    )
  }
  validateArchiveStorageConfig()
  const runnerLease = await runnerService.startServerTopology()
  runnerLease.addEventListener(
    'abort',
    () => {
      console.error('Lost the runner server lease:', runnerLease.reason)
      process.exit(1)
    },
    { once: true },
  )
  runnerLease.throwIfAborted()
  // Initialize workflows and activities for local executor mode
  initAgentWorkflows()
  initTranscodeWorkflows()
  runnerService.startHeartbeatMonitor()

  // Start services
  await metadataService.syncSystemFields().catch(console.error)
  await migrateLegacyAgentAvatars().catch(console.error)
  await agentService.ensureSystemAgents().catch(console.error)
  assetService.startCleanupJob()
  notificationJobService.start()
  autoArchiveJobService.start()
  const args = process.argv.slice(2)
  let workersOption = process.env.SHUMAI_WORKERS || 'all'
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--workers') {
      workersOption = args[i + 1] || workersOption
    } else if (args[i].startsWith('--workers=')) {
      workersOption = args[i].split('=')[1] || workersOption
    }
  }

  workflowService.start(getServerQueues(workersOption))
  workflowService.startStaleTaskRecovery()

  const isProd = process.env.NODE_ENV === 'production'

  const port = process.env.SHUMAI_SERVER_PORT ? parseInt(process.env.SHUMAI_SERVER_PORT) : 3000

  const routes: Record<
    string,
    typeof app.fetch | ReturnType<typeof createStaticFileHandler> | typeof index
  > = {
    '/api/*': app.fetch,
    // Name-only branding still needs stable icon URLs in the web app manifest.
    '/branding-default/192.png': createStaticFileHandler(
      resolve(import.meta.dir, icon192),
      { 'content-type': 'image/png' },
      false,
    ),
    '/branding-default/512.png': createStaticFileHandler(
      resolve(import.meta.dir, icon512),
      { 'content-type': 'image/png' },
      false,
    ),
    '/files/*': app.fetch,
    '/.well-known/*': app.fetch,
    // Shumai's MCP server; without this entry the SPA catch-all (`/*`) would serve it HTML.
    '/mcp': app.fetch,
  }

  if (isProd) {
    const bundle = index
    if (bundle && typeof bundle === 'object' && 'files' in bundle && Array.isArray(bundle.files)) {
      for (const file of bundle.files) {
        const routePath = file.path.startsWith('.') ? file.path.slice(1) : file.path
        const filePath = join(import.meta.dir, file.path)
        const isHtml = file.loader === 'html' || file.path.endsWith('.html')
        routes[routePath] = createStaticFileHandler(filePath, file.headers, !isHtml)
      }

      const sampleFile = bundle.files[0]?.path || bundle.index || ''
      const bundleDir = join(import.meta.dir, dirname(sampleFile))
      try {
        const dirFiles = readdirSync(bundleDir)
        const pdfWorkerFile = dirFiles.find((f) => f.startsWith('pdf.worker'))
        if (pdfWorkerFile) {
          const routePath = '/' + pdfWorkerFile
          const filePath = join(bundleDir, pdfWorkerFile)
          const bunFile = Bun.file(filePath)
          routes[routePath] = createStaticFileHandler(
            filePath,
            {
              'content-type': 'text/javascript;charset=utf-8',
              etag: `"${bunFile.size}-${bunFile.lastModified}"`,
            },
            true,
          )
        }
      } catch (err) {
        console.warn('Failed to register pdf.worker route:', err)
      }

      const mainHtmlPath = join(import.meta.dir, bundle.index)
      const mainHtmlFile = Bun.file(mainHtmlPath)
      const mainHtmlHeaders = bundle.files.find((f) => f.path === bundle.index)?.headers || {
        'content-type': 'text/html;charset=utf-8',
      }
      const raw = await mainHtmlFile.text()
      const mainHtmlText = raw
        .replaceAll('href="./', 'href="/')
        .replaceAll('src="./', 'src="/')
        .replaceAll('content="./', 'content="/')
      const serveMainHtml = createHtmlHandler(mainHtmlText, mainHtmlHeaders)

      routes['/'] = serveMainHtml
      routes['/*'] = serveMainHtml
    } else {
      const fallbackHtmlPath = join(import.meta.dir, 'shumai-app.html')
      const fallbackHtmlFile = Bun.file(fallbackHtmlPath)
      if (!(await fallbackHtmlFile.exists())) {
        throw new Error(
          `Production HTML bundle is missing: neither bundle.files nor ${fallbackHtmlPath} exists.`,
        )
      }
      const fallbackRaw = await fallbackHtmlFile.text()
      const serveFallbackHtml = createHtmlHandler(fallbackRaw, {
        'content-type': 'text/html;charset=utf-8',
      })
      routes['/'] = serveFallbackHtml
      routes['/*'] = serveFallbackHtml
    }
  } else {
    routes['/'] = index
    routes['/*'] = index
  }

  const server = Bun.serve({
    port,
    idleTimeout: 120,
    maxRequestBodySize: getMaxRequestBodySize(),
    development: !isProd,
    fetch: app.fetch,
    websocket: runnerWebsocket,
    routes,
  })

  console.log(`🚀 Server running at ${server.url}`)

  const shutdown = async () => {
    console.log('\nShutting down gracefully...')
    workflowService.stopStaleTaskRecovery()
    runnerService.stopHeartbeatMonitor()
    await closeAgentSessions()
    await workflowService.shutdownWorkers().catch(() => {})
    assetService.stopCleanupJob()
    server.stop(true)
    await runnerService.stopServerTopology().catch(console.error)
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

if (process.env.SHUMAI_E2E === 'true') {
  run().catch((err) => {
    console.error(err)
    process.exit(1)
  })
} else {
  handleDaemonCommands('shumai', run).catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
