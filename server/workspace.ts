import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { displayPreferences, restorePreferences, type WorkspaceSnapshot } from '../src/core/preferences'
import { isLocalStudio } from './local'

async function input(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > 512 * 1024) return
    chunks.push(chunk)
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (data && typeof data === 'object' && !Array.isArray(data)) return data
}

// 仅接受界面配置的白名单结构。禁止凭证、授权、对话、录制会话等状态混进共享文件。
function valid(value: unknown) {
  return isDeepStrictEqual(value, displayPreferences(restorePreferences(value)))
}

export function workspaceService(directory: string) {
  const file = join(directory, 'display.json')
  let current: WorkspaceSnapshot | undefined
  if (existsSync(file)) {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof data?.revision !== 'string' || !data.revision || !valid(data.prefs)) {
      throw Error('已有显示配置无法读取，已保留原文件')
    }
    current = { revision: data.revision, prefs: data.prefs }
  }

  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'POST') return void res.writeHead(405, { Allow: 'POST' }).end()
    if (!isLocalStudio(req)) return void res.writeHead(403).end()
    const data = await input(req).catch(() => undefined)
    if (!data) return void res.writeHead(400).end()
    const send = (status: number) => res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      .end(JSON.stringify(current ?? { revision: null }))
    const revision = current?.revision ?? null
    if (data.action === 'read') {
      if (current && data.revision === revision) res.writeHead(204).end()
      else send(200)
      return
    }
    if (data.action !== 'save' || !valid(data.prefs)) return void res.writeHead(400).end()
    // 比较版本与替换文件之间没有异步间隙。晚打开的浏览器不能用默认值覆盖已有工作台。
    if (data.revision !== revision) { send(409); return }
    if (!isDeepStrictEqual(data.prefs, current?.prefs)) {
      const next = { revision: randomUUID(), prefs: data.prefs }
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      const tmp = file + '.' + next.revision
      writeFileSync(tmp, JSON.stringify(next) + '\n', { flag: 'wx', mode: 0o600 })
      renameSync(tmp, file)
      current = next
    }
    send(200)
  }
}
