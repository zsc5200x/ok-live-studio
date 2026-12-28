import { execFile, spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import type { Connect } from 'vite'
import { isLocalStudio } from './local'
import { parseDouyinRoom, roomIdPattern, shortLinkPattern } from '../src/core/douyinRoom'

const endpoint = '/api/douyin/comments'

async function readRoom(req: IncomingMessage): Promise<string | null> {
  let data = ''
  for await (const chunk of req) {
    if (data.length + chunk.length > 512) return null
    data += chunk
  }
  const room = JSON.parse(data)?.room
  return typeof room === 'string' && (roomIdPattern.test(room) || shortLinkPattern.test(room)) ? room : null
}

// 短链接只向固定的抖音短链主机请求，不跟随任意跳转，也不转发浏览器请求头。
export async function resolveRoom(room: string, signal: AbortSignal) {
  if (roomIdPattern.test(room)) return room
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(8000)])
  for (let step = 0; step < 3 && shortLinkPattern.test(room); step++) {
    const response = await fetch(room, { redirect: 'manual', signal: timeout })
    const location = response.headers.get('location')
    await response.body?.cancel()
    if (!location || response.status < 300 || response.status > 399) break
    const target = new URL(location, room)
    if (target.protocol !== 'https:' || target.username || target.password || target.port) break
    if (!['live.douyin.com', 'www.douyin.com', 'v.douyin.com'].includes(target.hostname)) break
    const parsed = parseDouyinRoom(target.href)
    if (!parsed) break
    if (roomIdPattern.test(parsed)) return parsed
    room = parsed
  }
  return null
}

async function buildReader(root: string) {
  const dir = resolve(root, 'node_modules/.cache/ok-live-studio')
  await mkdir(dir, { recursive: true })
  const file = resolve(dir, process.platform === 'win32' ? 'comments.exe' : 'comments')
  await promisify(execFile)('go', ['build', '-mod=readonly', '-trimpath', '-o', file, '.'], {
    cwd: resolve(root, 'server/douyin'), timeout: 180_000, windowsHide: true,
  })
  return file
}

export function commentsMiddleware(root: string): Connect.NextHandleFunction {
  let reader: Promise<string> | undefined
  let active = 0
  return (req, res, next) => {
    if (req.url !== endpoint) return next()
    const reject = (status: number) => { res.writeHead(status).end() }
    if (req.method !== 'POST') return reject(405)
    if (!isLocalStudio(req)) return reject(403)
    if (active >= 4) return reject(429)
    active++
    const cancel = new AbortController()
    res.once('close', () => { active--; cancel.abort() })
    const send = (status: string, room?: string) => {
      if (!res.destroyed) res.write(JSON.stringify({ type: 'status', status, room }) + '\n')
    }
    async function subscribe() {
      const input = await readRoom(req).catch(() => null)
      if (!input) return reject(400)
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
      })
      res.flushHeaders()
      const room = await resolveRoom(input, cancel.signal).catch(() => null)
      if (cancel.signal.aborted) return
      if (!room) { send('short_link'); res.end(); return }
      if (!reader) {
        send('preparing', room)
        reader = buildReader(root).catch(error => { reader = undefined; throw error })
      }
      const file = await reader
      if (cancel.signal.aborted) return
      send('connecting', room)
      forwardComments(file, room, res, cancel.signal)
    }
    void subscribe().catch(() => {
      if (res.destroyed) return
      send('unavailable')
      res.end()
    })
  }
}

// 进程不监听端口。关页、换房或主动断开都会关闭管道，通知 Go 释放上游连接。
function forwardComments(file: string, room: string, res: ServerResponse, signal: AbortSignal) {
  const child = spawn(file, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  child.stdin.on('error', () => child.stdin.destroy())
  child.stdin.write(room + '\n')
  child.stdout.pipe(res, { end: false })
  child.once('error', () => {
    if (!res.destroyed) res.end('{"type":"status","status":"unavailable"}\n')
  })
  child.once('close', () => res.end())
  signal.addEventListener('abort', () => {
    child.stdout.unpipe(res)
    child.stdin.end()
    if (child.exitCode === null) {
      const timer = setTimeout(() => child.kill(), 2000)
      timer.unref()
      child.once('close', () => clearTimeout(timer))
    }
  }, { once: true })
}
