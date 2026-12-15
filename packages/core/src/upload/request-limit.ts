export function getMaxRequestBodySize(): number {
  return process.env.MAX_REQUEST_BODY_SIZE
    ? parseInt(process.env.MAX_REQUEST_BODY_SIZE)
    : 20 * 1024 ** 3
}
