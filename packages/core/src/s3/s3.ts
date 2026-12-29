import { ObjectInfo, S3SignRequest } from '@shumai/dtos'
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  ListObjectsV2CommandOutput,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  ListPartsCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  StorageClass,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import * as crypto from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { ulid } from 'ulid'
import { LruTtlCache } from '../cache/lru-ttl-cache'
import { detectSupportedMimeType } from '../utils/mime'
import { usesRelativeStorageUrls } from './storage-url-mode'

export const DEFAULT_PRESIGNED_URL_EXPIRY_HOURS = 12

export function getPresignedUrlExpirySeconds(method: string, expiresInSeconds?: number): number {
  if (expiresInSeconds !== undefined) {
    return expiresInSeconds
  }
  const raw =
    method === 'PUT'
      ? process.env.PRESIGNED_UPLOAD_URL_EXPIRES_IN?.trim() ||
        process.env.PRESIGNED_URL_EXPIRES_IN?.trim()
      : process.env.PRESIGNED_URL_EXPIRES_IN?.trim()

  if (raw) {
    const hours = Number(raw)
    if (Number.isFinite(hours) && hours > 0) {
      return Math.max(1, Math.round(hours * 3600))
    }
  }

  return DEFAULT_PRESIGNED_URL_EXPIRY_HOURS * 3600
}

export function signLocalUrl(bucket: string, key: string, expiresInSeconds?: number): string {
  const lifetimeSeconds = getPresignedUrlExpirySeconds('PUT', expiresInSeconds)
  const expires = Math.floor(Date.now() / 1000) + lifetimeSeconds
  const secret = process.env.BETTER_AUTH_SECRET || 'shumai-local-storage-secret'
  const hmac = crypto.createHmac('sha256', secret)
  hmac.update(`PUT:${bucket}/${key}:${expires}`)
  const signature = hmac.digest('hex')
  return `/api/upload/local?bucket=${encodeURIComponent(bucket)}&key=${encodeURIComponent(key)}&Signature=${signature}&Expires=${expires}`
}

export function verifyLocalUrlSignature(
  bucket: string,
  key: string,
  signature: string | undefined | null,
  expiresStr: string | undefined | null,
): boolean {
  if (!signature || !expiresStr) return false
  if (!/^-?\d+$/.test(expiresStr)) return false
  const expires = parseInt(expiresStr, 10)
  if (isNaN(expires)) return false

  const now = Math.floor(Date.now() / 1000)
  if (now > expires) return false

  const secret = process.env.BETTER_AUTH_SECRET || 'shumai-local-storage-secret'
  const hmac = crypto.createHmac('sha256', secret)
  hmac.update(`PUT:${bucket}/${key}:${expires}`)
  const expected = hmac.digest('hex')
  try {
    const sigBuf = Buffer.from(signature, 'hex')
    const expBuf = Buffer.from(expected, 'hex')
    if (sigBuf.length !== expBuf.length) return false
    return crypto.timingSafeEqual(sigBuf, expBuf)
  } catch {
    return false
  }
}

export function signLocalGetUrl(
  bucket: string,
  key: string,
  expiresInSeconds?: number,
): { signature: string; expires: number } {
  const lifetimeSeconds = getPresignedUrlExpirySeconds('GET', expiresInSeconds)
  const expires = Math.floor(Date.now() / 1000) + lifetimeSeconds
  const secret = process.env.BETTER_AUTH_SECRET || 'shumai-local-storage-secret'
  const hmac = crypto.createHmac('sha256', secret)
  hmac.update(`GET:${bucket}/${key}:${expires}`)
  const signature = hmac.digest('hex')
  return { signature, expires }
}

export function verifyLocalGetUrlSignature(
  bucket: string,
  key: string,
  signature: string | undefined | null,
  expiresStr: string | undefined | null,
): boolean {
  if (!signature || !expiresStr) return false
  if (!/^-?\d+$/.test(expiresStr)) return false
  const expires = parseInt(expiresStr, 10)
  if (isNaN(expires)) return false

  const now = Math.floor(Date.now() / 1000)
  if (now > expires) return false

  const secret = process.env.BETTER_AUTH_SECRET || 'shumai-local-storage-secret'
  const hmac = crypto.createHmac('sha256', secret)
  hmac.update(`GET:${bucket}/${key}:${expires}`)
  const expected = hmac.digest('hex')
  try {
    const sigBuf = Buffer.from(signature, 'hex')
    const expBuf = Buffer.from(expected, 'hex')
    if (sigBuf.length !== expBuf.length) return false
    return crypto.timingSafeEqual(sigBuf, expBuf)
  } catch {
    return false
  }
}

/**
 * Build a Content-Disposition header value for downloads.
 * - Falls back to plain `attachment` when no filename is provided.
 * - Strips control characters (CR/LF header injection), quotes, and backslashes.
 * - Header values must be ASCII (RFC 7230): non-ASCII names are conveyed only
 *   via the percent-encoded RFC 5987 `filename*` parameter; the quoted
 *   `filename="..."` fallback is included only when the name is pure ASCII.
 */
export function buildContentDisposition(filename?: string | null): string {
  if (!filename) return 'attachment'
  // Strip C0 control characters (incl. CR/LF header injection) and DEL, then
  // quotes/backslashes which would break the quoted-string form.
  const sanitized = [...filename]
    .filter((ch) => {
      const code = ch.charCodeAt(0)
      return code > 0x1f && code !== 0x7f && ch !== '"' && ch !== '\\'
    })
    .join('')
    .trim()
  if (!sanitized) return 'attachment'
  // RFC 5987 attr-char excludes ' ( ) * — percent-encode them explicitly
  const encoded = encodeURIComponent(sanitized).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  const isAscii = [...sanitized].every((ch) => ch.charCodeAt(0) <= 0x7f)
  if (!isAscii) {
    return `attachment; filename*=UTF-8''${encoded}`
  }
  return `attachment; filename="${sanitized}"; filename*=UTF-8''${encoded}`
}

export interface S3Object {
  buffer: Buffer
  contentType: string
}

export interface S3StreamObject {
  stream: ReadableStream<Uint8Array>
  contentLength?: number
  contentType?: string
}

export interface UploadStreamParams {
  bucket: string
  key: string
  stream: ReadableStream<Uint8Array>
  contentLength?: number
  contentType?: string
  storageClass?: string
}

const SINGLE_PUT_MAX_BYTES = 64 * 1024 * 1024 // 64 MB
const MULTIPART_PART_SIZE_BYTES = 16 * 1024 * 1024 // 16 MB

function isAsyncIterable(body: object): body is AsyncIterable<unknown> {
  return Symbol.asyncIterator in body && typeof body[Symbol.asyncIterator] === 'function'
}

function toNodeStream(body: unknown): Readable {
  if (body instanceof Readable) return body
  if (body && typeof body === 'object' && isAsyncIterable(body))
    return Readable.from(body, { objectMode: false })
  throw new TypeError('Unsupported storage body')
}

export function bodyToWebReadableStream(body: unknown): ReadableStream<Uint8Array> {
  if (!body) {
    throw new Error('NoSuchKey: The specified key returned an empty body.')
  }
  if (
    typeof body === 'object' &&
    'transformToWebStream' in body &&
    typeof body.transformToWebStream === 'function'
  ) {
    const stream: unknown = body.transformToWebStream()
    if (stream instanceof ReadableStream) return stream
    throw new TypeError('Invalid storage web stream')
  }
  if (body instanceof ReadableStream) return body
  // Bun's DOM declaration and node:stream/web disagree on BYOB reader overloads.
  // eslint-disable-next-line no-restricted-syntax -- Node and Bun declare incompatible BYOB overloads for the same byte stream.
  return Readable.toWeb(toNodeStream(body)) as unknown as ReadableStream<Uint8Array>
}

export function isS3NotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const r = err as Record<string, unknown>
  const name = typeof r.name === 'string' ? r.name : ''
  const code = typeof r.code === 'string' ? r.code : ''
  const msg = typeof r.message === 'string' ? r.message : ''
  const metadata = r.$metadata as { httpStatusCode?: number } | undefined
  return (
    name === 'NotFound' ||
    name === 'NoSuchKey' ||
    code === 'NotFound' ||
    code === 'NoSuchKey' ||
    code === 'ENOENT' ||
    metadata?.httpStatusCode === 404 ||
    msg.includes('NoSuchKey') ||
    msg.includes('NotFound')
  )
}

export async function writeStreamToLocalFile(
  targetPath: string,
  stream: ReadableStream<Uint8Array>,
): Promise<void> {
  const dir = path.dirname(targetPath)
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  const tempPath = `${targetPath}.tmp-${ulid()}`
  try {
    const nodeStream = toNodeStream(stream)
    await pipeline(nodeStream, fs.createWriteStream(tempPath))
    await fs.promises.rename(tempPath, targetPath)
  } catch (err) {
    await fs.promises.unlink(tempPath).catch(() => {})
    throw err
  }
}

export async function uploadStreamToS3Client(
  client: S3Client,
  params: UploadStreamParams,
  partSizeBytes: number = MULTIPART_PART_SIZE_BYTES,
  singlePutMaxBytes: number = SINGLE_PUT_MAX_BYTES,
): Promise<void> {
  const { bucket, key, stream, contentLength, contentType, storageClass } = params
  // AWS SDK v3 StorageClass is an open string union at runtime; cast safely for arbitrary S3-compatible classes
  const s3StorageClass = storageClass ? (storageClass as StorageClass) : undefined

  const MAX_S3_PARTS = 10000
  const effectivePartSize =
    contentLength !== undefined && contentLength > MAX_S3_PARTS * partSizeBytes
      ? Math.max(partSizeBytes, Math.ceil(contentLength / 9900))
      : partSizeBytes

  if (contentLength !== undefined && contentLength <= singlePutMaxBytes) {
    if (contentLength === 0) {
      await stream.cancel().catch(() => {})
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: Buffer.alloc(0),
          ContentLength: 0,
          ContentType: contentType,
          // eslint-disable-next-line @typescript-eslint/naming-convention
          StorageClass: s3StorageClass,
        }),
      )
      return
    }
    // Convert Web ReadableStream to Node stream without buffering into memory
    const nodeStream = toNodeStream(stream)
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: nodeStream,
        ContentLength: contentLength,
        ContentType: contentType,
        // eslint-disable-next-line @typescript-eslint/naming-convention
        StorageClass: s3StorageClass,
      }),
    )
    return
  }

  // Multipart streaming upload for > 64 MB or unknown contentLength
  const createRes = await client.send(
    new CreateMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      ContentType: contentType,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      StorageClass: s3StorageClass,
    }),
  )
  const uploadId = createRes.UploadId
  if (!uploadId) {
    throw new Error(`Failed to initiate multipart upload for ${bucket}/${key}`)
  }

  const reader = stream.getReader()
  // eslint-disable-next-line @typescript-eslint/naming-convention
  const completedParts: Array<{ ETag?: string; PartNumber: number }> = []
  let partNumber = 1
  const pendingChunks: Uint8Array[] = []
  let pendingLength = 0

  const flushPart = async (sizeToFlush: number) => {
    const partBuffer = Buffer.allocUnsafe(sizeToFlush)
    let offset = 0
    while (offset < sizeToFlush && pendingChunks.length > 0) {
      const chunk = pendingChunks[0]
      const remaining = sizeToFlush - offset
      if (chunk.byteLength <= remaining) {
        partBuffer.set(chunk, offset)
        offset += chunk.byteLength
        pendingLength -= chunk.byteLength
        pendingChunks.shift()
      } else {
        partBuffer.set(chunk.subarray(0, remaining), offset)
        pendingChunks[0] = chunk.subarray(remaining)
        offset += remaining
        pendingLength -= remaining
      }
    }
    const currentPartNumber = partNumber++
    const partRes = await client.send(
      new UploadPartCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: currentPartNumber,
        Body: partBuffer,
        ContentLength: partBuffer.byteLength,
      }),
    )
    completedParts.push({
      // eslint-disable-next-line @typescript-eslint/naming-convention
      ETag: partRes.ETag,
      PartNumber: currentPartNumber,
    })
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (value && value.byteLength > 0) {
        pendingChunks.push(value)
        pendingLength += value.byteLength
        while (pendingLength >= effectivePartSize) {
          await flushPart(effectivePartSize)
        }
      }
    }

    if (pendingLength > 0 || completedParts.length === 0) {
      await flushPart(pendingLength)
    }

    await client.send(
      new CompleteMultipartUploadCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
        /* eslint-disable @typescript-eslint/naming-convention */
        MultipartUpload: {
          Parts: completedParts,
        },
        /* eslint-enable @typescript-eslint/naming-convention */
      }),
    )
  } catch (err) {
    await reader.cancel().catch(() => {})
    await client
      .send(
        new AbortMultipartUploadCommand({
          Bucket: bucket,
          Key: key,
          UploadId: uploadId,
        }),
      )
      .catch(() => {})
    throw err
  } finally {
    reader.releaseLock()
  }
}

export interface S3Service {
  getObjectSize: (bucket: string, key: string) => Promise<number>
  putObject: (
    bucket: string,
    key: string,
    body: Buffer | Uint8Array | ArrayBuffer | string | ReadableStream | NodeJS.ReadableStream,
    size: number,
    contentType?: string,
  ) => Promise<void>
  getObject: (bucket: string, key: string) => Promise<S3Object>
  getObjectStream: (bucket: string, key: string) => Promise<S3StreamObject>
  uploadStream: (params: UploadStreamParams) => Promise<void>
  copyObject: (
    sourceBucket: string,
    sourceKey: string,
    destBucket: string,
    destKey: string,
  ) => Promise<void>
  downloadToFile: (bucket: string, key: string, filePath: string) => Promise<void>
  deleteObject: (bucket: string, key: string) => Promise<number>
  deletePrefix: (bucket: string, prefix: string) => Promise<number>
  headObject: (bucket: string, key: string) => Promise<ObjectInfo>
  listObjects: (bucket: string, prefix: string) => Promise<string[]>
  uploadFile: (filePath: string, contentType: string) => Promise<string>
  uploadFileToKey: (filePath: string, key: string, contentType: string) => Promise<void>
  presign: (
    bucket: string,
    key: string,
    method: string,
    download?: boolean,
    filename?: string,
    internal?: boolean,
    /** URL lifetime; defaults to PRESIGNED_UPLOAD_URL_EXPIRES_IN (12h, fallback PRESIGNED_URL_EXPIRES_IN) for PUT, or PRESIGNED_URL_EXPIRES_IN (12h) for GET and other methods. */
    expiresInSeconds?: number,
  ) => Promise<string>
  presignMultipart: (
    bucket: string,
    key: string,
    request: S3SignRequest,
  ) => Promise<{ url: string }>
  abortMultipartUpload: (bucket: string, key: string, uploadId: string) => Promise<void>
  resolveInput: (bucket: string, key: string) => Promise<string>
  getStoragePath: (bucket: string, key: string) => string
}

export class S3StorageService implements S3Service {
  private client: S3Client
  private presignClient: S3Client
  private bucket: string
  private presignCache = new LruTtlCache<string, string>(50000)

  constructor(
    endpoint: string,
    accessKeyId: string,
    secretAccessKey: string,
    bucket: string,
    region: string = 'auto',
    publicEndpoint?: string,
  ) {
    this.client = new S3Client({
      region,
      endpoint,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    })
    this.presignClient =
      publicEndpoint && publicEndpoint !== endpoint
        ? new S3Client({
            region,
            endpoint: publicEndpoint,
            credentials: {
              accessKeyId,
              secretAccessKey,
            },
            forcePathStyle: true,
            requestChecksumCalculation: 'WHEN_REQUIRED',
            responseChecksumValidation: 'WHEN_REQUIRED',
          })
        : this.client
    this.bucket = bucket
  }

  async getObjectSize(bucket: string, key: string): Promise<number> {
    const res = await this.client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
    return res.ContentLength ?? 0
  }

  async putObject(
    bucket: string,
    key: string,
    body: Buffer | Uint8Array | ArrayBuffer | string | ReadableStream | NodeJS.ReadableStream,
    size: number,
    contentType?: string,
  ): Promise<void> {
    let payload: string | Uint8Array | Buffer | Readable = ''
    if (body && typeof body === 'object' && 'getReader' in body) {
      // Convert web ReadableStream to Node stream without buffering into memory
      payload = toNodeStream(body)
    } else if (body && typeof body === 'object' && 'pipe' in body) {
      payload = toNodeStream(body)
    } else if (body instanceof ArrayBuffer) {
      payload = Buffer.from(body)
    } else if (typeof body === 'string' || body instanceof Uint8Array || Buffer.isBuffer(body)) {
      payload = body
    }
    await this.client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        // AWS SDK v3 PutObjectCommandInput types differ slightly between Node and Web streams
        Body: payload,
        ContentLength: size > 0 ? size : undefined,
        ContentType: contentType,
      }),
    )
  }

  async getObject(bucket: string, key: string): Promise<S3Object> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
    const bytes = await res.Body?.transformToByteArray()
    const buffer = bytes ? Buffer.from(bytes) : Buffer.alloc(0)
    let contentType = res.ContentType
    if (!contentType || contentType === 'application/octet-stream') {
      const detected = detectSupportedMimeType(buffer)
      if (detected) {
        contentType = detected
      } else {
        const fileType = Bun.file(key).type
        if (fileType && fileType !== 'application/octet-stream') {
          contentType = fileType
        }
      }
    }
    return {
      buffer,
      contentType: contentType || 'application/octet-stream',
    }
  }

  async getObjectStream(bucket: string, key: string): Promise<S3StreamObject> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
    return {
      stream: bodyToWebReadableStream(res.Body),
      contentLength: res.ContentLength,
      contentType: res.ContentType || Bun.file(key).type || 'application/octet-stream',
    }
  }

  async uploadStream(params: UploadStreamParams): Promise<void> {
    await uploadStreamToS3Client(this.client, params)
  }

  async copyObject(
    sourceBucket: string,
    sourceKey: string,
    destBucket: string,
    destKey: string,
  ): Promise<void> {
    await this.client.send(
      new CopyObjectCommand({
        CopySource: `${sourceBucket}/${sourceKey}`,
        Bucket: destBucket,
        Key: destKey,
      }),
    )
  }

  async downloadToFile(bucket: string, key: string, filePath: string): Promise<void> {
    const dir = path.dirname(filePath)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }

    const res = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
    if (!res.Body) {
      return
    }

    const writeStream = fs.createWriteStream(filePath)
    try {
      await pipeline(toNodeStream(res.Body), writeStream)
    } catch (err) {
      if (!writeStream.closed) {
        await new Promise((resolve) => writeStream.once('close', resolve))
      }
      await fs.promises.unlink(filePath).catch(() => {})
      throw err
    }
  }

  async deleteObject(bucket: string, key: string): Promise<number> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
      return 1
    } catch (err: unknown) {
      if (isS3NotFoundError(err)) {
        return 0
      }
      throw err
    }
  }

  async deletePrefix(bucket: string, prefix: string): Promise<number> {
    const keys = await this.listObjects(bucket, prefix)
    if (keys.length === 0) return 0
    const chunkSize = 1000
    for (let i = 0; i < keys.length; i += chunkSize) {
      const batch = keys.slice(i, i + chunkSize)
      await this.client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: {
            Objects: batch.map((k) => ({ Key: k })),
            Quiet: true,
          },
        }),
      )
    }
    return keys.length
  }

  async headObject(bucket: string, key: string): Promise<ObjectInfo> {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
      return {
        key,
        size: res.ContentLength ?? 0,
        lastModified: res.LastModified ?? new Date(),
        contentType: res.ContentType || 'application/octet-stream',
        eTag: res.ETag || '',
      }
    } catch (err: unknown) {
      if (isS3NotFoundError(err)) {
        throw new Error(`NoSuchKey: The specified key does not exist.`, { cause: err })
      }
      throw err
    }
  }

  async listObjects(bucket: string, prefix: string): Promise<string[]> {
    const keys: string[] = []
    let isTruncated = true
    let continuationToken: string | undefined = undefined

    while (isTruncated) {
      const response: ListObjectsV2CommandOutput = await this.client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      )

      if (response.Contents) {
        for (const item of response.Contents) {
          if (item.Key) {
            keys.push(item.Key)
          }
        }
      }

      isTruncated = response.IsTruncated || false
      continuationToken = response.NextContinuationToken
    }

    return keys
  }

  async uploadFile(filePath: string, contentType: string): Promise<string> {
    const key = ulid() + path.extname(filePath)
    await this.uploadFileToKey(filePath, key, contentType)
    return key
  }

  async uploadFileToKey(filePath: string, key: string, contentType: string): Promise<void> {
    const file = Bun.file(filePath)
    const stream = fs.createReadStream(filePath)
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: stream,
        ContentLength: file.size,
        ContentType: contentType,
      }),
    )
  }

  async presign(
    bucket: string,
    key: string,
    method: string,
    download?: boolean,
    filename?: string,
    internal?: boolean,
    expiresInSeconds?: number,
  ): Promise<string> {
    const lifetimeSeconds = getPresignedUrlExpirySeconds(method, expiresInSeconds)
    // Only reuse a cached URL while it has at least half of its lifetime left, so callers
    // never receive a nearly expired link.
    const cacheTtlMs = (lifetimeSeconds * 1000) / 2

    const cacheKey = `${bucket}/${key}?download=${download || false}&filename=${filename || ''}&internal=${internal || false}&expires=${lifetimeSeconds}`
    if (method === 'GET' && !download) {
      const cached = this.presignCache.get(cacheKey)
      if (cached) {
        return cached
      }
    }

    const signingClient = internal ? this.client : this.presignClient
    let url: string

    if (method === 'GET') {
      const command = new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentDisposition: download ? buildContentDisposition(filename) : undefined,
      })
      url = await getSignedUrl(signingClient, command, { expiresIn: lifetimeSeconds })
    } else if (method === 'PUT') {
      const command = new PutObjectCommand({
        Bucket: bucket,
        Key: key,
      })
      url = await getSignedUrl(signingClient, command, { expiresIn: lifetimeSeconds })
    } else if (method === 'DELETE') {
      const command = new DeleteObjectCommand({
        Bucket: bucket,
        Key: key,
      })
      url = await getSignedUrl(signingClient, command, { expiresIn: lifetimeSeconds })
    } else {
      throw new Error(`Unsupported method for presign: ${method}`)
    }

    if (method === 'GET' && !download) {
      this.presignCache.set(cacheKey, url, cacheTtlMs)
    }

    return url
  }

  async presignMultipart(
    bucket: string,
    key: string,
    request: S3SignRequest,
  ): Promise<{ url: string }> {
    const expiresInSeconds = getPresignedUrlExpirySeconds('PUT')

    let url: string

    if (request.method === 'PUT') {
      if (request.uploadId && request.partNumber != null) {
        const command = new UploadPartCommand({
          Bucket: bucket,
          Key: key,
          UploadId: request.uploadId,
          PartNumber: request.partNumber,
        })
        url = await getSignedUrl(this.presignClient, command, { expiresIn: expiresInSeconds })
      } else {
        const command = new PutObjectCommand({
          Bucket: bucket,
          Key: key,
        })
        url = await getSignedUrl(this.presignClient, command, { expiresIn: expiresInSeconds })
      }
    } else if (request.method === 'POST') {
      if (request.uploadId) {
        const command = new CompleteMultipartUploadCommand({
          Bucket: bucket,
          Key: key,
          UploadId: request.uploadId,
        })
        url = await getSignedUrl(this.presignClient, command, { expiresIn: expiresInSeconds })
      } else {
        const command = new CreateMultipartUploadCommand({
          Bucket: bucket,
          Key: key,
        })
        url = await getSignedUrl(this.presignClient, command, { expiresIn: expiresInSeconds })
      }
    } else if (request.method === 'GET') {
      if (!request.uploadId) {
        throw new Error('List parts requires uploadId')
      }
      const command = new ListPartsCommand({
        Bucket: bucket,
        Key: key,
        UploadId: request.uploadId,
      })
      url = await getSignedUrl(this.presignClient, command, { expiresIn: expiresInSeconds })
    } else if (request.method === 'DELETE') {
      if (!request.uploadId) {
        throw new Error('Abort multipart upload requires uploadId')
      }
      const command = new AbortMultipartUploadCommand({
        Bucket: bucket,
        Key: key,
        UploadId: request.uploadId,
      })
      url = await getSignedUrl(this.presignClient, command, { expiresIn: expiresInSeconds })
    } else {
      throw new Error(`Unsupported method for presignMultipart: ${request.method}`)
    }

    return { url }
  }

  async abortMultipartUpload(bucket: string, key: string, uploadId: string): Promise<void> {
    await this.client.send(
      new AbortMultipartUploadCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
      }),
    )
  }

  async resolveInput(bucket: string, key: string): Promise<string> {
    return this.presign(bucket, key, 'GET', false, undefined, true)
  }

  getStoragePath(bucket: string, key: string): string {
    return `s3://${bucket}/${key}`
  }
}

export class LocalStorageService implements S3Service {
  private basePath: string
  private endpoint: string
  private presignCache = new LruTtlCache<string, string>(50000)

  constructor(endpoint: string, basePath: string = 'data') {
    this.endpoint = endpoint.replace(/\/$/, '')
    this.basePath = path.resolve(basePath)
    if (!fs.existsSync(this.basePath)) {
      fs.mkdirSync(this.basePath, { recursive: true })
    }
  }

  /** Adds the configured endpoint, unless the current request asked for relative URLs. */
  private toUrl(signedPath: string, internal?: boolean): string {
    return !internal && usesRelativeStorageUrls() ? signedPath : `${this.endpoint}${signedPath}`
  }

  private getFilePath(bucket: string, key: string): string {
    // Object keys are flat names: a `..` segment must not be resolved into another
    // object's path (S3 keeps it literally).
    if (key.split(/[\\/]/).includes('..') || bucket.split(/[\\/]/).includes('..')) {
      throw new Error(`Invalid path: potential path traversal detected`)
    }
    const filePath = path.join(this.basePath, bucket, key)
    if (!filePath.startsWith(this.basePath)) {
      throw new Error(`Invalid path: potential path traversal detected`)
    }
    return filePath
  }

  async getObjectSize(bucket: string, key: string): Promise<number> {
    const filePath = this.getFilePath(bucket, key)
    try {
      const stats = await fs.promises.stat(filePath)
      return stats.size
    } catch (e: unknown) {
      if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(`NoSuchKey: The specified key does not exist.`, { cause: e })
      }
      throw e
    }
  }

  async putObject(
    bucket: string,
    key: string,
    body: Buffer | Uint8Array | ArrayBuffer | string | ReadableStream | NodeJS.ReadableStream,
    _size: number, // eslint-disable-line @typescript-eslint/no-unused-vars
    _contentType?: string, // eslint-disable-line @typescript-eslint/no-unused-vars
  ): Promise<void> {
    const filePath = this.getFilePath(bucket, key)
    const dir = path.dirname(filePath)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }

    if (
      body &&
      typeof body === 'object' &&
      ('pipe' in body || 'getReader' in body || Symbol.asyncIterator in body)
    ) {
      try {
        await pipeline(toNodeStream(body), fs.createWriteStream(filePath))
      } catch (err) {
        await fs.promises.unlink(filePath).catch(() => {})
        throw err
      }
    } else {
      await Bun.write(filePath, body)
    }
  }

  async getObject(bucket: string, key: string): Promise<S3Object> {
    const filePath = this.getFilePath(bucket, key)
    try {
      const buffer = await fs.promises.readFile(filePath)
      return {
        buffer,
        contentType: Bun.file(filePath).type || 'application/octet-stream',
      }
    } catch (e: unknown) {
      if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(`NoSuchKey: The specified key does not exist.`, { cause: e })
      }
      throw e
    }
  }

  async getObjectStream(bucket: string, key: string): Promise<S3StreamObject> {
    const filePath = this.getFilePath(bucket, key)
    try {
      const stats = await fs.promises.stat(filePath)
      const nodeStream = fs.createReadStream(filePath)
      return {
        stream: bodyToWebReadableStream(nodeStream),
        contentLength: stats.size,
        contentType: Bun.file(filePath).type || 'application/octet-stream',
      }
    } catch (e: unknown) {
      if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(`NoSuchKey: The specified key does not exist.`, { cause: e })
      }
      throw e
    }
  }

  async uploadStream(params: UploadStreamParams): Promise<void> {
    const filePath = this.getFilePath(params.bucket, params.key)
    await writeStreamToLocalFile(filePath, params.stream)
  }

  async copyObject(
    sourceBucket: string,
    sourceKey: string,
    destBucket: string,
    destKey: string,
  ): Promise<void> {
    const srcPath = this.getFilePath(sourceBucket, sourceKey)
    const destPath = this.getFilePath(destBucket, destKey)
    const dir = path.dirname(destPath)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    await fs.promises.copyFile(srcPath, destPath)
  }

  async downloadToFile(bucket: string, key: string, filePath: string): Promise<void> {
    const dir = path.dirname(filePath)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    const srcPath = this.getFilePath(bucket, key)
    await fs.promises.copyFile(srcPath, filePath)
  }

  async deleteObject(bucket: string, key: string): Promise<number> {
    const filePath = this.getFilePath(bucket, key)
    try {
      await fs.promises.unlink(filePath)
    } catch (e: unknown) {
      if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'ENOENT') {
        // Ignore if file doesn't exist
        return 0
      }
      throw e
    }

    const bucketPath = path.resolve(this.basePath, bucket)
    let directory = path.dirname(filePath)
    // Preserve the bucket and its top-level directories, such as files/.
    while (
      directory.startsWith(`${bucketPath}${path.sep}`) &&
      path.dirname(directory) !== bucketPath
    ) {
      try {
        await fs.promises.rmdir(directory)
      } catch (e: unknown) {
        const code = e instanceof Error ? (e as NodeJS.ErrnoException).code : undefined
        if (code === 'ENOTEMPTY' || code === 'EEXIST') break
        if (code !== 'ENOENT') throw e
      }
      directory = path.dirname(directory)
    }
    return 1
  }

  async deletePrefix(bucket: string, prefix: string): Promise<number> {
    // Get count of files before deleting
    const keys = await this.listObjects(bucket, prefix)
    if (keys.length === 0) return 0

    const dirPath = this.getFilePath(bucket, prefix)
    try {
      await fs.promises.rm(dirPath, { recursive: true, force: true })
      return keys.length
    } catch (e: unknown) {
      if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'ENOENT') {
        return 0
      }
      throw e
    }
  }

  async headObject(bucket: string, key: string): Promise<ObjectInfo> {
    const filePath = this.getFilePath(bucket, key)
    try {
      const stats = await fs.promises.stat(filePath)

      // Simple hash to simulate ETag
      const hash = crypto
        .createHash('md5')
        .update(filePath + stats.mtimeMs)
        .digest('hex')

      return {
        key,
        size: stats.size,
        lastModified: stats.mtime,
        contentType: Bun.file(key).type || 'application/octet-stream',
        eTag: `"${hash}"`,
      }
    } catch (e: unknown) {
      if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(`NoSuchKey: The specified key does not exist.`, { cause: e })
      }
      throw e
    }
  }

  async listObjects(bucket: string, prefix: string): Promise<string[]> {
    const bucketDir = path.join(this.basePath, bucket)
    const keys: string[] = []
    const directoryPrefix = prefix.slice(0, prefix.lastIndexOf('/') + 1)
    const directory = path.join(bucketDir, directoryPrefix.slice(0, -1))
    const relativeDirectory = path.relative(bucketDir, directory).split(path.sep).join('/')
    if (
      directoryPrefix &&
      (!relativeDirectory ||
        relativeDirectory === '..' ||
        relativeDirectory.startsWith('../') ||
        relativeDirectory + '/' !== directoryPrefix)
    )
      return keys

    const ignoreMissing = (error: unknown) => {
      if (
        error instanceof Error &&
        'code' in error &&
        (error.code === 'ENOENT' || error.code === 'ENOTDIR')
      )
        return undefined
      throw error
    }
    const walkDir = async (currentDir: string) => {
      const files = (await fs.promises.readdir(currentDir).catch(ignoreMissing)) ?? []
      for (const file of files) {
        const fullPath = path.join(currentDir, file)
        const stat = await fs.promises.stat(fullPath).catch(ignoreMissing)
        if (!stat) continue

        if (stat.isDirectory()) {
          await walkDir(fullPath)
        } else {
          // Get relative path from bucket dir
          const relPath = path.relative(bucketDir, fullPath)
          // Normalise separators
          const key = relPath.split(path.sep).join('/')
          if (key.startsWith(prefix)) {
            keys.push(key)
          }
        }
      }
    }

    await walkDir(directory)
    return keys
  }

  async uploadFile(filePath: string, contentType: string): Promise<string> {
    const key = ulid() + path.extname(filePath)
    await this.uploadFileToKey(filePath, key, contentType)
    return key
  }

  async uploadFileToKey(
    filePath: string,
    key: string,
    _contentType: string, // eslint-disable-line @typescript-eslint/no-unused-vars
  ): Promise<void> {
    // using a default bucket for direct upload, or the user has to supply it
    // S3StorageService uses this.bucket
    const bucket = process.env.S3_BUCKET || 'shumai'
    const destPath = this.getFilePath(bucket, key)
    const dir = path.dirname(destPath)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }

    await fs.promises.copyFile(filePath, destPath)
  }

  async presign(
    bucket: string,
    key: string,
    method: string,
    download?: boolean,
    filename?: string,
    internal?: boolean,
    expiresInSeconds?: number,
  ): Promise<string> {
    if (method !== 'GET' && method !== 'PUT') {
      throw new Error(`Invalid method: ${method}`)
    }
    if (method === 'PUT') {
      return this.toUrl(signLocalUrl(bucket, key, expiresInSeconds), internal)
    }

    const lifetimeSeconds = getPresignedUrlExpirySeconds('GET', expiresInSeconds)
    const cacheTtlMs = (lifetimeSeconds * 1000) / 2
    const cacheKey = `${bucket}/${key}?download=${download || false}&filename=${filename || ''}&expires=${lifetimeSeconds}`

    // The signature does not cover the host, so relative and absolute URLs share a cache entry.
    if (method === 'GET' && !download) {
      const cached = this.presignCache.get(cacheKey)
      if (cached) {
        return this.toUrl(cached, internal)
      }
    }

    const { signature, expires } = signLocalGetUrl(bucket, key, lifetimeSeconds)
    let signedPath = `/files/${bucket}/${key}?Signature=${signature}&Expires=${expires}`
    if (download) {
      signedPath += '&download=1'
      if (filename) {
        signedPath += `&filename=${encodeURIComponent(filename)}`
      }
    }

    if (method === 'GET' && !download) {
      this.presignCache.set(cacheKey, signedPath, cacheTtlMs)
    }

    return this.toUrl(signedPath, internal)
  }

  async presignMultipart(
    bucket: string,
    key: string,
    request: S3SignRequest,
  ): Promise<{ url: string }> {
    if (request.method === 'PUT') {
      return { url: this.toUrl(signLocalUrl(bucket, key)) }
    }
    const url = await this.presign(bucket, key, request.method)
    return { url }
  }

  async abortMultipartUpload(
    bucket: string,
    key: string,
    _uploadId: string, // eslint-disable-line @typescript-eslint/no-unused-vars
  ): Promise<void> {
    await this.deleteObject(bucket, key)
  }

  async resolveInput(bucket: string, key: string): Promise<string> {
    const filePath = this.getFilePath(bucket, key)
    if (fs.existsSync(filePath)) {
      return filePath
    }
    // Read by server-side tools, which need an absolute URL whatever the request asked for.
    return this.presign(bucket, key, 'GET', false, undefined, true)
  }

  getStoragePath(bucket: string, key: string): string {
    return this.getFilePath(bucket, key)
  }
}

export function getStorageBackend(): 's3' | 'local' {
  return (process.env.STORAGE_BACKEND as 's3' | 'local') || 'local'
}

const storageBackend = getStorageBackend()
const port = process.env.SHUMAI_SERVER_PORT || '3000'
const s3Endpoint = process.env.AWS_ENDPOINT_URL_S3 || `http://localhost:${port}`
const s3PublicEndpoint =
  process.env.AWS_PUBLIC_ENDPOINT_URL_S3 || process.env.S3_PUBLIC_ENDPOINT || undefined

export const s3Service: S3Service =
  storageBackend === 's3'
    ? new S3StorageService(
        s3Endpoint,
        process.env.S3_ACCESS_KEY_ID || 'minioadmin',
        process.env.S3_SECRET_ACCESS_KEY || 'minioadmin',
        process.env.S3_BUCKET || 'shumai',
        process.env.S3_REGION || 'auto',
        s3PublicEndpoint,
      )
    : new LocalStorageService(s3Endpoint)
