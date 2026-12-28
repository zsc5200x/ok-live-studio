import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
export const directory = '.studio'
export const manifest = directory + '/release.json'
export const service = directory + '/server.mjs'
export const host = '127.0.0.1'
const rawPort = process.env.STUDIO_PORT ?? '5173'
export const port = Number(rawPort)
if (!/^\d+$/.test(rawPort) || port < 1024 || port > 65535) {
  console.error('STUDIO_PORT 需要是 1024 至 65535 之间的整数。')
  process.exit(1)
}
export const url = 'http://' + host + ':' + port + '/'
export const log = directory + '/studio-' + port + '.log'

// 不把开发者目录、本机配置、运行日志或浏览器数据写入构建信息。
export function filesIn(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(item => {
    const file = dir + '/' + item.name
    if (item.name.startsWith('.')) return []
    return item.isDirectory() ? filesIn(file) : item.isFile() ? [file] : []
  })
}

function fingerprint(files) {
  const hash = createHash('sha256')
  for (const file of files.sort()) {
    const data = readFileSync(file)
    hash.update(file + '\0' + data.byteLength + '\0').update(data)
  }
  return hash.digest('hex').slice(0, 16)
}

export function revision() {
  return fingerprint(['index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts',
    'scripts/build.mjs', 'scripts/standalone.mjs', 'scripts/project.mjs', ...['src', 'server', 'public'].flatMap(filesIn)])
}

export function builtRevision(files) {
  return fingerprint([service, ...files.map(name => 'dist/' + name)])
}

export function release() {
  if (!existsSync(service) || !existsSync(manifest)) return
  try {
    const data = JSON.parse(readFileSync(manifest, 'utf8'))
    if (data.version && data.revision && Array.isArray(data.files) && data.files.includes('index.html') &&
        data.files.every(name => typeof name === 'string' && name.split('/').every(part => part && !part.startsWith('.') && !part.includes('\\'))) &&
        data.built === builtRevision(data.files)) return data
  } catch { /* 构建中断或清单不完整时由启动器重新构建。 */ }
}

// 只有当前项目的本地进程能管理服务。网页没有停止接口，也不根据端口号杀进程。
export function control(pid) {
  if (process.platform !== 'win32') return directory + '/' + port + '-' + pid + '.sock'
  const project = createHash('sha256').update(root).digest('hex').slice(0, 16)
  return '\\\\.\\pipe\\ok-live-' + project + '-' + port + '-' + pid
}

// 连点启动按钮时，第二个操作等待前一个完成，再检查服务。进程意外退出时回收其锁。
export async function exclusive(name, run) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = directory + '/' + name + '.lock'
  const deadline = Date.now() + 180_000
  while (true) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 })
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      if (Date.now() > deadline) throw Error('上一次操作尚未完成，请稍后重试。')
      await delay(200)
      try {
        const owner = Number(readFileSync(file, 'utf8'))
        if (Number.isSafeInteger(owner) && owner > 0) {
          try { process.kill(owner, 0) }
          catch (e) { if (e.code === 'ESRCH') unlinkSync(file) }
        }
      } catch (e) { if (e.code !== 'ENOENT') throw e }
    }
  }
  try { return await run() }
  finally { unlinkSync(file) }
}
