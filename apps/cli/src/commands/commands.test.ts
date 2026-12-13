import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
const { getClient, request } = vi.hoisted(() => ({
  getClient: vi.fn<() => typeof mockClient>(),
  request: vi.fn(),
}))
import { upload } from './upload'
import { createVersion } from './create-version'
import fs from 'node:fs'

vi.mock('../client', () => ({
  getClient,
}))

vi.mock('node:http', () => ({
  default: {
    request,
  },
}))

const mockClient = {
  api: {
    projects: {
      $get: vi.fn(),
      ':projectId': {
        $get: vi.fn(),
        reparent: {
          $post: vi.fn(),
        },
      },
    },
    folders: {
      $post: vi.fn(),
      $delete: vi.fn(),
      ':folderId': {
        $get: vi.fn(),
        $put: vi.fn(),
        children: {
          $get: vi.fn(),
        },
      },
    },
    files: {
      $delete: vi.fn(),
      ':fileId': {
        $get: vi.fn(),
        $put: vi.fn(),
      },
    },
    teams: {
      ':teamId': {
        upload: {
          tasks: {
            $post: vi.fn(),
            ':taskId': {
              $patch: vi.fn(),
            },
          },
        },
      },
    },
  },
}

describe('CLI upload commands', () => {
  const originalAllowDelete = process.env.SHUMAI_ALLOW_DELETE

  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation((code?: string | number | null): never => {
      throw new Error(`process.exit(${code})`)
    })

    getClient.mockReturnValue(mockClient)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (originalAllowDelete !== undefined) {
      process.env.SHUMAI_ALLOW_DELETE = originalAllowDelete
    } else {
      delete process.env.SHUMAI_ALLOW_DELETE
    }
  })

  describe('upload', () => {
    it('uploads a file successfully and confirms the task', async () => {
      const tempFile = 'temp-test-file.txt'
      fs.writeFileSync(tempFile, 'hello world')

      mockClient.api.folders[':folderId'].$get.mockResolvedValue({
        ok: true,
        json: async () => ({ projectId: 'p123' }),
      })

      mockClient.api.projects[':projectId'].$get.mockResolvedValue({
        ok: true,
        json: async () => ({ teamId: 't123' }),
      })

      mockClient.api.teams[':teamId'].upload.tasks.$post.mockImplementation(
        async (req: unknown) => {
          const rootNodeId = (req as { json: { files: { id: string }[] } }).json.files[0].id
          return {
            ok: true,
            json: async () => ({
              taskId: 'task123',
              presignedUrls: [
                { id: rootNodeId, fileId: 'file-123', url: 'http://localhost/upload' },
              ],
              createdAssets: [{ tempId: rootNodeId, assetId: 'file-123' }],
            }),
          }
        },
      )

      mockClient.api.teams[':teamId'].upload.tasks[':taskId'].$patch.mockResolvedValue({
        ok: true,
      })

      const mockRes = {
        statusCode: 200,
        resume: vi.fn(),
      }
      let mockReqCallback: ((res: { statusCode: number; resume: () => void }) => void) | null = null
      const mockReq = {
        on: vi.fn().mockImplementation(() => {
          return mockReq
        }),
        write: vi.fn(),
        end: vi.fn().mockImplementation(() => {
          if (mockReqCallback) {
            mockReqCallback(mockRes)
          }
        }),
        destroy: vi.fn(),
      }

      request.mockImplementation(
        (
          _options: unknown,
          callback: (res: { statusCode: number; resume: () => void }) => void,
        ) => {
          mockReqCallback = callback
          return mockReq
        },
      )

      await upload(tempFile, 'folder-123')

      expect(mockClient.api.folders[':folderId'].$get).toHaveBeenCalledWith({
        param: { folderId: 'folder-123' },
      })
      expect(mockClient.api.projects[':projectId'].$get).toHaveBeenCalledWith({
        param: { projectId: 'p123' },
      })
      expect(mockClient.api.teams[':teamId'].upload.tasks.$post).toHaveBeenCalled()
      expect(mockClient.api.teams[':teamId'].upload.tasks[':taskId'].$patch).toHaveBeenCalledWith({
        param: { teamId: 't123', taskId: 'task123' },
        json: { fileId: 'file-123' },
      })

      try {
        fs.unlinkSync(tempFile)
      } catch {
        // Ignore if file doesn't exist
      }
    })
  })

  describe('create-version', () => {
    it('fails if local path is a directory', async () => {
      const tempDir = 'temp-test-dir'
      fs.mkdirSync(tempDir, { recursive: true })

      await expect(createVersion(tempDir, 'file-123')).rejects.toThrow('process.exit(1)')

      try {
        fs.rmdirSync(tempDir)
      } catch {
        // Ignore
      }
    })

    it('fails if parent asset is not file or version_stack', async () => {
      const tempFile = 'temp-test-file-ver.txt'
      fs.writeFileSync(tempFile, 'hello ver')

      mockClient.api.folders[':folderId'].$get.mockResolvedValue({
        ok: true,
        json: async () => ({ type: 'folder', projectId: 'p123' }),
      })

      await expect(createVersion(tempFile, 'folder-123')).rejects.toThrow('process.exit(1)')

      try {
        fs.unlinkSync(tempFile)
      } catch {
        // Ignore
      }
    })

    it('succeeds if parent asset is a file', async () => {
      const tempFile = 'temp-test-file-ver.txt'
      fs.writeFileSync(tempFile, 'hello ver')

      mockClient.api.folders[':folderId'].$get.mockResolvedValue({
        ok: true,
        json: async () => ({ type: 'file', projectId: 'p123' }),
      })

      mockClient.api.projects[':projectId'].$get.mockResolvedValue({
        ok: true,
        json: async () => ({ teamId: 't123' }),
      })

      mockClient.api.teams[':teamId'].upload.tasks.$post.mockImplementation(
        async (req: unknown) => {
          const rootNodeId = (req as { json: { files: { id: string }[] } }).json.files[0].id
          return {
            ok: true,
            json: async () => ({
              taskId: 'task123',
              presignedUrls: [
                { id: rootNodeId, fileId: 'file-123', url: 'http://localhost/upload' },
              ],
              createdAssets: [{ tempId: rootNodeId, assetId: 'file-123' }],
            }),
          }
        },
      )

      mockClient.api.teams[':teamId'].upload.tasks[':taskId'].$patch.mockResolvedValue({
        ok: true,
      })

      const mockRes = {
        statusCode: 200,
        resume: vi.fn(),
      }
      let mockReqCallback: ((res: { statusCode: number; resume: () => void }) => void) | null = null
      const mockReq = {
        on: vi.fn().mockImplementation(() => {
          return mockReq
        }),
        write: vi.fn(),
        end: vi.fn().mockImplementation(() => {
          if (mockReqCallback) {
            mockReqCallback(mockRes)
          }
        }),
        destroy: vi.fn(),
      }

      request.mockImplementation(
        (
          _options: unknown,
          callback: (res: { statusCode: number; resume: () => void }) => void,
        ) => {
          mockReqCallback = callback
          return mockReq
        },
      )

      await createVersion(tempFile, 'file-123')

      expect(mockClient.api.folders[':folderId'].$get).toHaveBeenCalledWith({
        param: { folderId: 'file-123' },
      })
      expect(mockClient.api.teams[':teamId'].upload.tasks.$post).toHaveBeenCalledWith({
        param: { teamId: 't123' },
        json: expect.objectContaining({ parentId: 'file-123' }),
      })

      try {
        fs.unlinkSync(tempFile)
      } catch {
        // Ignore
      }
    })
  })
})
