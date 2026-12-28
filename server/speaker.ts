import { execFile, spawn, type ChildProcessByStdio } from 'node:child_process'
import { mkdir, rename, stat } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import { promisify } from 'node:util'
import type { Connect } from 'vite'
import { isLocalStudio } from './local'

async function buildMeter(root: string) {
  const dir = resolve(root, 'node_modules/.cache/ok-live-studio')
  const file = resolve(dir, 'speaker-meter')
  const sources = ['server/speaker/meter.m', 'server/speaker/Info.plist']
  const built = await stat(file).catch(() => undefined)
  if (built && (await Promise.all(sources.map(path => stat(resolve(root, path)))))
    .every(source => source.mtimeMs <= built.mtimeMs)) return file

  await mkdir(dir, { recursive: true })
  const output = file + '.' + process.pid
  await promisify(execFile)('/usr/bin/xcrun', [
    'clang', '-O2', '-fobjc-arc', '-mmacosx-version-min=14.2', '-framework', 'Foundation', '-framework', 'CoreAudio',
    '-Wl,-sectcreate,__TEXT,__info_plist,' + sources[1], sources[0], '-o', output,
  ], { cwd: root, timeout: 60_000 })
  await rename(output, file)
  return file
}

// 所有已开启的本机页面共享同一只读 tap。最后一个页面断开时，通过关闭 stdin 释放 Core Audio。
export function speakerMiddleware(root: string): Connect.NextHandleFunction {
  const clients = new Set<ServerResponse>()
  let building: Promise<string> | undefined
  let child: ChildProcessByStdio<Writable, Readable, null> | undefined
  let hello = ''

  function finish(reason: string) {
    child = undefined
    hello = ''
    for (const client of clients) client.end(JSON.stringify({ error: reason }) + '\n')
    clients.clear()
  }

  async function start() {
    building ??= buildMeter(root).finally(() => { building = undefined })
    const file = await building
    if (child || !clients.size) return
    const proc = child = spawn(file, [], { stdio: ['pipe', 'pipe', 'ignore'] })
    proc.stdin.on('error', () => proc.stdin.destroy())
    const lines = createInterface({ input: proc.stdout })
    lines.on('line', line => {
      if (child !== proc) return
      if (line.startsWith('{')) hello = line
      for (const client of clients) {
        if (!client.destroyed && !client.writableNeedDrain) client.write(line + '\n')
      }
    })
    proc.once('error', () => {
      if (child === proc) finish('unavailable')
    })
    proc.once('close', code => {
      if (child === proc) finish(code === 2 ? 'missing' : code === 3 ? 'permission' : 'unavailable')
    })
  }

  return (req, res, next) => {
    if (req.url !== '/api/audio/speaker-levels') return next()
    if (req.method !== 'POST') return void res.writeHead(405).end()
    if (!isLocalStudio(req) || req.headers['x-studio-output'] !== 'built-in') return void res.writeHead(403).end()
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    })
    if (process.platform !== 'darwin') return void res.end('{"error":"unavailable"}\n')
    res.flushHeaders()
    clients.add(res)
    res.once('close', () => {
      clients.delete(res)
      if (clients.size || !child) return
      const proc = child
      child = undefined
      hello = ''
      proc.stdin.end()
      const timeout = setTimeout(() => proc.kill(), 2000)
      timeout.unref()
      proc.once('close', () => clearTimeout(timeout))
    })
    if (hello) res.write(hello + '\n')
    if (!child) void start().catch(() => finish('unavailable'))
  }
}
