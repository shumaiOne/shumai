import { PrismaPg } from '@prisma/adapter-pg'
import { Pool } from 'pg'
import { PrismaClient, WorkflowTask } from './generated/prisma/client'
import { PrismaTestingHelper } from './prisma-testing-helper'
import { generateNgrams } from './utils/ngram'

// Ensure BigInt serializes to JSON number gracefully for DBOS/HTTP payloads
declare global {
  interface BigInt {
    toJSON(): number
  }
}
BigInt.prototype.toJSON = function () {
  return Number(this)
}

// Global callback for workflow task creation (decouples db package from workflow engine)
type WorkflowTriggerCallback = (task: WorkflowTask) => Promise<void>
let onWorkflowTaskCreated: WorkflowTriggerCallback | null = null

export function registerWorkflowTrigger(cb: WorkflowTriggerCallback) {
  onWorkflowTaskCreated = cb
}

export async function notifyWorkflowTaskCreated(task: WorkflowTask): Promise<void> {
  if (task.status === 'pending') await onWorkflowTaskCreated?.(task)
}

// Global callback for workflow task cancellation (decouples db/core packages from workflow engine)
type WorkflowCancelCallback = (taskId: string) => Promise<void>
let onWorkflowTaskCancelled: WorkflowCancelCallback | null = null

export function registerWorkflowCancel(cb: WorkflowCancelCallback) {
  onWorkflowTaskCancelled = cb
}

export async function cancelWorkflowTask(taskId: string): Promise<void> {
  if (onWorkflowTaskCancelled) {
    await onWorkflowTaskCancelled(taskId)
  }
}

const isTest = process.env.NODE_ENV === 'test'

declare global {
  var prisma: PrismaClient | undefined
}
const globalForPrisma = globalThis

let prismaTestingHelper: PrismaTestingHelper<ReturnType<typeof createPrismaClient>> | null = null

function sanitizeArrayFields<T>(data: T): T {
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    const arrayFields = [
      'scopes',
      'allowedScopes',
      'resources',
      'requestedUserInfoClaims',
      'contacts',
      'redirectUris',
      'postLogoutRedirectUris',
      'grantTypes',
      'responseTypes',
    ]
    for (const field of arrayFields) {
      if (record[field] === null) {
        record[field] = []
      }
    }
  }
  return data
}

// Better Auth treats null as unrestricted. PostgreSQL stores the value as an
// empty array. Normalize on reads without mutating Prisma's result objects.
function normalizeResource<T extends { allowedScopes?: string[] } | null>(resource: T) {
  return resource?.allowedScopes?.length === 0 ? { ...resource, allowedScopes: null } : resource
}

function createPrismaClient() {
  const connectionString = process.env.DATABASE_URL
  const pool = new Pool({ connectionString })
  const adapter = new PrismaPg(pool)
  const client = new PrismaClient({ adapter, log: ['error'] })

  return client.$extends({
    query: {
      oauthResource: {
        async findFirst({ args, query }) {
          return normalizeResource(await query(args))
        },
        async findUnique({ args, query }) {
          return normalizeResource(await query(args))
        },
        async findMany({ args, query }) {
          return (await query(args)).map(normalizeResource)
        },
        async create({ args, query }) {
          sanitizeArrayFields(args.data)
          try {
            return await query(args)
          } catch (e: unknown) {
            if (
              e &&
              typeof e === 'object' &&
              'code' in e &&
              e.code === 'P2002' &&
              args.data.identifier
            ) {
              const existing = await client.oauthResource.findUnique({
                where: { identifier: args.data.identifier },
              })
              if (existing) return existing
            }
            throw e
          }
        },
        async update({ args, query }) {
          sanitizeArrayFields(args.data)
          return query(args)
        },
        async upsert({ args, query }) {
          sanitizeArrayFields(args.create)
          sanitizeArrayFields(args.update)
          return query(args)
        },
      },
      oauthClient: {
        async create({ args, query }) {
          sanitizeArrayFields(args.data)
          return query(args)
        },
        async update({ args, query }) {
          sanitizeArrayFields(args.data)
          return query(args)
        },
        async upsert({ args, query }) {
          sanitizeArrayFields(args.create)
          sanitizeArrayFields(args.update)
          return query(args)
        },
      },
      workflowTask: {
        async create({ args, query }) {
          const result = await query(args)
          notifyWorkflowTaskCreated(result as WorkflowTask).catch(console.error)
          return result
        },
      },
      asset: {
        async create({ args, query }) {
          if (typeof args.data.name === 'string') {
            args.data.nameNgram = generateNgrams(args.data.name)
          }
          return query(args)
        },
        async update({ args, query }) {
          if (typeof args.data.name === 'string') {
            args.data.nameNgram = generateNgrams(args.data.name)
          }
          const result = await query(args)
          if (args.where) {
            await client.project.updateMany({
              where: { assets: { some: args.where } },
              data: { updatedAt: new Date() },
            })
          }
          return result
        },
        async upsert({ args, query }) {
          if (typeof args.create.name === 'string') {
            args.create.nameNgram = generateNgrams(args.create.name)
          }
          if (typeof args.update.name === 'string') {
            args.update.nameNgram = generateNgrams(args.update.name)
          }
          return query(args)
        },
        async updateMany({ args, query }) {
          if (typeof args.data.name === 'string') {
            args.data.nameNgram = generateNgrams(args.data.name)
          }
          return query(args)
        },
        async createMany({ args, query }) {
          if (Array.isArray(args.data)) {
            for (const item of args.data) {
              if (typeof item.name === 'string') {
                item.nameNgram = generateNgrams(item.name)
              }
            }
          }
          return query(args)
        },
      },
    },
  })
}

// eslint-disable-next-line no-restricted-syntax -- Query extensions preserve model delegates but Prisma omits client methods from the extended type.
export const prisma = (isTest
  ? getPrismaTestingHelper().getProxyClient()
  : (globalForPrisma.prisma ?? createPrismaClient())) as unknown as PrismaClient

if (!isTest && process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma
}

export function getPrismaTestingHelper() {
  if (!prismaTestingHelper) {
    prismaTestingHelper = new PrismaTestingHelper(createPrismaClient())
  }
  return prismaTestingHelper
}

export * from './generated/prisma/client'
export * from './utils/ngram'
