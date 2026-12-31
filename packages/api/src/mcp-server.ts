import { Hono } from 'hono'
import { createMcpHandler, McpServer, type CallToolResult } from '@modelcontextprotocol/server'
import { requireMcpAuth } from '@better-auth/mcp'
import type { z } from 'zod'
import type { Prisma } from '@shumai/db'
import { teamService } from '@shumai/core/src/team/team'
import { dropNullOptionals, isOperationEnabled } from '@shumai/operations'
import { getOperationsForSurface, runOperation, type Operation } from '@shumai/core/src/operations'
import { auth, authBaseUrl, isMcpOauthEnabled, mcpResource } from '@shumai/core/src/auth/auth'
import { apiTokenService } from '@shumai/core/src/user/api-token'
import { mcpExtensions, type McpToolExtension } from './mcp-extensions'
import { assertWritableInDemoMode, describeOperationError } from './operation-support'

type User = Prisma.UserGetPayload<Record<string, never>>

/** Implementation version reported to MCP clients (independent of the protocol version). */
export const MCP_SERVER_VERSION = '1.0.0'

export const MCP_SERVER_INSTRUCTIONS = [
  'Shumai is a media asset workspace organized as teams > projects > folders > files.',
  'Start with list_projects to find a project and its rootFolderId, then pass folder IDs as',
  '`parent` to list_assets, search_assets, and create_folder. List and search tools are',
  'paginated: when pageInfo.hasNextPage is true, call them again with after = pageInfo.endCursor.',
  'Use read_asset to look at a file (image, video frames, PDF pages, 3D views, or text);',
  'if it returns status "pending", call get_asset_render with its taskId.',
  'Review feedback lives in comments: list_comments, create_comment, and resolve_comment.',
  'Files carry metadata (status, rating, custom fields): list_metadata_fields gives the keys for',
  'update_asset_metadata. Before adding files to a folder, check get_folder_instructions.',
  'To upload, call create_file (or create_version for a new version of a file), PUT the bytes',
  'to the returned uploadUrl, then call complete_upload with the uploadId.',
].join(' ')

/**
 * The tool's input schema, with `null` for optional arguments treated as omitted. The SDK
 * validates arguments before calling the tool, so the nulls must be dropped here; the JSON
 * Schema shown to clients is unchanged (optional, not nullable, which more clients support).
 */
function toolInputSchema(schema: z.ZodObject): Pick<z.ZodObject, '~standard'> {
  const standard = schema['~standard']
  return {
    '~standard': {
      ...standard,
      validate: (value) => standard.validate(dropNullOptionals(schema, value)),
    },
  }
}

/** Separate MCP-only arguments (declared by an extension) from the Operation input. */
function splitArgs(
  extension: McpToolExtension | undefined,
  args: unknown,
): { input: unknown; extra: Record<string, unknown> } {
  if (!extension?.extraInput || !args || typeof args !== 'object') {
    return { input: args, extra: {} }
  }
  const extraKeys = new Set(Object.keys(extension.extraInput.shape))
  const input: Record<string, unknown> = {}
  const extra: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(args)) {
    ;(extraKeys.has(key) ? extra : input)[key] = value
  }
  return { input, extra }
}

async function callOperation(
  op: Operation,
  userId: string,
  args: unknown,
): Promise<CallToolResult> {
  const extension = mcpExtensions.get(op.definition.name)
  try {
    await assertWritableInDemoMode(op, userId)
    const { input, extra } = splitArgs(extension, args)
    const output = (await runOperation(op, { userId, via: 'mcp' }, input)) as Record<
      string,
      unknown
    >
    if (extension) {
      return await extension.present(output, extra)
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(output) }],
      structuredContent: output,
    }
  } catch (err) {
    return {
      content: [{ type: 'text', text: describeOperationError(op.definition.name, err).message }],
      isError: true,
    }
  }
}

/** A fresh MCP server exposing each enabled `mcp`-surface Operation on behalf of one user. */
export async function buildMcpServer(userId: string): Promise<McpServer> {
  const overrides = await teamService.getOperationOverrides()
  const operations = getOperationsForSurface('mcp')
  const instructionsAvailable = operations.every(
    ({ definition }) =>
      !MCP_SERVER_INSTRUCTIONS.includes(definition.name) ||
      isOperationEnabled(definition, overrides),
  )
  const server = new McpServer(
    { name: 'shumai', title: 'Shumai', version: MCP_SERVER_VERSION },
    {
      instructions: instructionsAvailable
        ? MCP_SERVER_INSTRUCTIONS
        : 'Shumai is a media asset workspace. Use the available tools to work with projects, folders and files.',
    },
  )
  for (const op of operations) {
    const { definition } = op
    const extension = mcpExtensions.get(definition.name)
    const tool = server.registerTool(
      definition.name,
      {
        title: definition.title,
        description: definition.description,
        inputSchema: toolInputSchema(
          extension?.extraInput
            ? definition.input.extend(extension.extraInput.shape)
            : definition.input,
        ),
        outputSchema: definition.output,
        annotations: {
          title: definition.title,
          readOnlyHint: definition.annotations.readOnly,
          destructiveHint: definition.annotations.destructive,
          idempotentHint: definition.annotations.idempotent ?? false,
          openWorldHint: false,
        },
      },
      (args) => callOperation(op, userId, args),
    )
    // Keep tools/list available even when the owner disables every operation.
    if (!isOperationEnabled(definition, overrides)) tool.disable()
  }
  return server
}

// Stateless serving: the factory builds a server per request for the authenticated user,
// so no state is shared between users or requests. The user is resolved by
// `requireApiTokenMiddleware` and handed to the factory through `authInfo`.
const mcpHandler = createMcpHandler(({ authInfo }) => {
  const userId = authInfo?.extra?.userId
  if (typeof userId !== 'string') {
    throw new Error('MCP request reached the handler without an authenticated user')
  }
  return buildMcpServer(userId)
})

export const disabledOauthHandler = async (): Promise<Response> => {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message:
          'MCP OAuth 2.1 is disabled. The MCP resource and Better Auth issuer must both use HTTPS or a loopback address. You can also authenticate with a Shumai API token.',
      },
      id: null,
    }),
    {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    },
  )
}

const oauthHandler = isMcpOauthEnabled
  ? requireMcpAuth(
      auth,
      (req, claims) => {
        const userId = claims.sub
        if (!userId) {
          throw new Error('OAuth token has no sub claim')
        }
        const clientId =
          typeof claims.azp === 'string'
            ? claims.azp
            : typeof claims.client_id === 'string'
              ? claims.client_id
              : ''
        const scopes =
          typeof claims.scope === 'string'
            ? claims.scope.split(' ')
            : Array.isArray(claims.scopes)
              ? claims.scopes.filter((scope: unknown): scope is string => typeof scope === 'string')
              : []
        return mcpHandler.fetch(req, {
          authInfo: {
            token: '',
            clientId,
            scopes,
            extra: { userId },
          },
        })
      },
      {
        resource: mcpResource,
        // In-process verification: avoids HTTP loopback round-trip and works even in test environments
        // where no HTTP port is bound.
        // eslint-disable-next-line no-restricted-syntax -- Better Auth accepts a JWKS callback at runtime but declares only string URLs.
        jwksUrl: (async () => {
          const res = await auth.handler(new Request(`${authBaseUrl}/api/auth/jwks`))
          if (!res.ok) {
            throw new Error(`Failed to load JWKS in-process: ${res.statusText}`)
          }
          return await res.json()
        }) as unknown as string,
      },
    )
  : disabledOauthHandler

/** Shumai's MCP server (Streamable HTTP). Mounted at `/mcp` with dual API token and OAuth 2.1 auth. */
const route = new Hono<{ Variables: { user: User } }>().all('/mcp', async (c) => {
  const existingUser = c.get('user')
  if (existingUser?.id) {
    return mcpHandler.fetch(c.req.raw, {
      authInfo: {
        token: '',
        clientId: existingUser.id,
        scopes: [],
        extra: { userId: existingUser.id },
      },
    })
  }

  const authHeader = c.req.header('Authorization')
  const apiKeyHeader = c.req.header('x-api-key')
  let bearerToken: string | null = null
  if (authHeader && authHeader.startsWith('Bearer ')) {
    bearerToken = authHeader.substring(7).trim()
  }
  const candidateToken = bearerToken || apiKeyHeader || null

  if (candidateToken && (candidateToken.startsWith('shumai_') || apiKeyHeader)) {
    const user = await apiTokenService.validateToken(candidateToken)
    if (!user) {
      c.header('WWW-Authenticate', 'Bearer realm="shumai"')
      return c.json({ error: 'Unauthorized: Invalid API Key' }, 401)
    }
    return mcpHandler.fetch(c.req.raw, {
      authInfo: {
        token: candidateToken,
        clientId: user.id,
        scopes: [],
        extra: { userId: user.id },
      },
    })
  }

  return oauthHandler(c.req.raw)
})

export default route
