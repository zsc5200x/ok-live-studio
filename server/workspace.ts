import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { displayPreferences, restorePreferences, type DisplayPreferences } from '../src/core/preferences'
import { isLocalStudio } from './local'
import type { StudioRuntime } from './runtime'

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

// 老版本没有 speech。旧页继续读写原来的字段，不把它的本地 TTS 默认值带回新版。
type Saved = Omit<DisplayPreferences, 'speech'> & { speech?: DisplayPreferences['speech'] }
function legacy({ speech: _speech, ...fields }: Saved) { return fields }

function valid(value: unknown) {
  if (!value || typeof value !== 'object') return false
  const clean = displayPreferences(restorePreferences(value))
  return isDeepStrictEqual(value, Object.hasOwn(value, 'speech') ? clean : legacy(clean))
}

export function workspaceService(directory: string, runtime?: StudioRuntime) {
  const file = join(directory, 'display.json')
  let current: { revision: string; prefs: Saved } | undefined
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
    const v2 = data.schema === 2 || (data.action === 'save' && data.prefs?.speech !== undefined)
    if (v2 && runtime) {
      // 只回传运行状态，不发送控制句柄、页面标识、评论或音频。配置未改动的 204 也会更新状态。
      res.setHeader('X-Studio-Keys', runtime.keyRevision)
      const { output } = runtime
      if (output && (!output.page || output.page !== data.page)) {
        res.setHeader('X-Studio-Output', JSON.stringify(output.activity))
      }
    }
    const send = (status: number) => res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      .end(JSON.stringify(!current ? { revision: null } : v2 ? current :
        { revision: current.revision, prefs: legacy(current.prefs) }))
    const revision = current?.revision ?? null
    if (data.action === 'read') {
      if (current && data.revision === revision) res.writeHead(204).end()
      else send(200)
      return
    }
    if (data.action !== 'save' || !valid(data.prefs) || (v2 && !data.prefs.speech)) return void res.writeHead(400).end()
    // 比较版本与替换文件之间没有异步间隙。晚打开的浏览器不能用默认值覆盖已有工作台。
    if (data.revision !== revision) { send(409); return }
    const prefs = !v2 && current?.prefs.speech ? { ...data.prefs, speech: current.prefs.speech } : data.prefs
    if (!isDeepStrictEqual(prefs, current?.prefs)) {
      const next = { revision: randomUUID(), prefs }
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      const tmp = file + '.' + next.revision
      writeFileSync(tmp, JSON.stringify(next) + '\n', { flag: 'wx', mode: 0o600 })
      renameSync(tmp, file)
      current = next
    }
    send(200)
  }
}
