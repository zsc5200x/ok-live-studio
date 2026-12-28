import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { resolve, extname } from 'node:path'
import { parseEnv } from 'node:util'
import { studioServices } from './services'
import { workspaceService } from './workspace'
import { macKeychain } from './keychain'
import { StudioRuntime } from './runtime'

type Release = { version: string; revision: string; files: string[] }

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png',
}

// 配置只进入本机服务端的合成模块。用环境变量覆盖本地文件，不向浏览器注入。
function environment(root: string) {
  const env: Record<string, string | undefined> = {}
  for (const name of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    const file = resolve(root, name)
    if (existsSync(file)) Object.assign(env, parseEnv(readFileSync(file, 'utf8')))
  }
  return { ...env, ...process.env }
}

export function createStudioServer(root: string, release: Release, port: number,
  workspaceDir: string | null = process.env.STUDIO_SHARED === 'off' ? null : resolve(root, '.studio', 'workspace-' + port),
  runtime = workspaceDir ? new StudioRuntime(process.platform === 'darwin' ? macKeychain(root, workspaceDir) : undefined) : undefined,
  env = environment(root)) {
  const routes = studioServices(root, env, runtime)
  const workspace = workspaceDir && workspaceService(workspaceDir, runtime)
  // 将本次构建列出的网页文件读入内存。运行期间重新构建，不影响旧页面和已建立的音频流。
  const pages = new Map<string, { bytes: Buffer; type: string }>()
  for (const name of release.files) {
    const type = types[extname(name)]
    if (!type || !/^[\w.-]+(?:\/[\w.-]+)*$/.test(name) ||
        name.split('/').some(part => part.startsWith('.'))) throw Error('构建文件不符合要求')
    const bytes = readFileSync(resolve(root, 'dist', name))
    pages.set('/' + name, { bytes, type })
  }
  const index = pages.get('/index.html')
  if (!index) throw Error('缺少工作台入口')
  // 只给正式页面加上同步标记。离线版、开发版和自动化演示沿用浏览器独立存储。
  const sharedIndex = workspace && Buffer.from(index.bytes.toString('utf8')
    .replace('<head>', '<head><meta name="studio-workspace" content="1">'))
  const hosts = new Set(['127.0.0.1:' + port, 'localhost:' + port])
  const server = createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Cache-Control', 'no-store')
    if (!hosts.has(req.headers.host ?? '')) { res.writeHead(403).end(); return }
    const path = req.url?.split('?')[0]
    const read = req.method === 'GET' || req.method === 'HEAD'
    const isolated = req.headers['x-studio-preview'] === '1'
    if (workspace && !isolated && path === '/api/studio/workspace') {
      void workspace(req, res).catch(() => { if (!res.headersSent) res.writeHead(503).end() })
      return
    }
    if (path === '/api/health') {
      if (!read) { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({
        app: 'ok-live-studio', status: 'ok', mode: 'production', version: release.version,
        revision: release.revision, pid: process.pid, uptime: Math.floor(process.uptime()),
      }))
      return
    }
    if (path?.startsWith('/api/')) {
      let i = 0
      const next = (error?: unknown) => {
        if (error) { res.writeHead(500).end(); return }
        const route = routes[i++]
        if (route) route(req, res, next)
        else res.writeHead(404).end()
      }
      next()
      return
    }
    if (!read) { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return }
    const page = pages.get(path === '/' ? '/index.html' : path ?? '')
    if (!page) { res.writeHead(404).end(); return }
    if (path?.startsWith('/assets/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    else if (page.type.startsWith('image/')) res.setHeader('Cache-Control', 'no-cache')
    const bytes = page === index && !isolated && sharedIndex ? sharedIndex : page.bytes
    res.writeHead(200, { 'Content-Type': page.type, 'Content-Length': bytes.byteLength })
    res.end(bytes)
  })
  return server
}
