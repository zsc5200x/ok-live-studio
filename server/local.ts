import type { IncomingMessage } from 'node:http'

const local = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

export function isLocalStudio(req: IncomingMessage) {
  const host = req.headers.host
  return local.has(req.socket.remoteAddress ?? '') && host &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) &&
    req.headers.origin === 'http://' + host &&
    req.headers['content-type']?.split(';')[0].trim() === 'application/json'
}
