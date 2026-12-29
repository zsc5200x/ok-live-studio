import { execFile, spawn, type ChildProcessByStdio } from 'node:child_process'
import { mkdir, rename, stat } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import { promisify } from 'node:util'
import type { Connect } from 'vite'
import { isLocalStudio } from './local'
import { outputId, readOutputs } from '../src/core/outputDevices'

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

type Meter = {
  clients: Set<ServerResponse>
  child?: ChildProcessByStdio<Writable, Readable, null>
  hello?: string
}

// 同一输出的所有页面共用一个只读 tap。不同设备的连接、首帧、重试和释放彼此独立。
export function speakerMiddleware(root: string): Connect.NextHandleFunction {
  const meters = new Map<string, Meter>()
  let building: Promise<string> | undefined
  const binary = () => building ??= buildMeter(root).finally(() => { building = undefined })

  function finish(id: string, meter: Meter, reason: string) {
    if (meters.get(id) !== meter) return
    meters.delete(id)
    for (const client of meter.clients) client.end(JSON.stringify({ error: reason }) + '\n')
  }

  async function start(id: string, meter: Meter) {
    const file = await binary()
    if (meters.get(id) !== meter) return
    const proc = meter.child = spawn(file, ['--device', id], { stdio: ['pipe', 'pipe', 'ignore'] })
    proc.stdin.on('error', () => proc.stdin.destroy())
    const lines = createInterface({ input: proc.stdout })
    lines.on('line', line => {
      if (meters.get(id) !== meter) return
      if (line.startsWith('{')) meter.hello = line
      for (const client of meter.clients) {
        if (!client.destroyed && !client.writableNeedDrain) client.write(line + '\n')
      }
    })
    proc.once('error', () => finish(id, meter, 'unavailable'))
    proc.once('close', code => finish(id, meter, code === 2 ? 'missing' : code === 3 ? 'permission' : 'unavailable'))
  }

  async function list(res: ServerResponse) {
    const file = await binary()
    if (res.destroyed) return
    const { stdout } = await promisify(execFile)(file, ['--devices'], { timeout: 5000 })
    const outputs = readOutputs(JSON.parse(stdout))
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(outputs))
  }

  return (req, res, next) => {
    const devices = req.url === '/api/audio/outputs'
    if (!devices && req.url !== '/api/audio/speaker-levels') return next()
    if (req.method !== 'POST') return void res.writeHead(405).end()
    const id = req.headers['x-studio-output']
    if (!isLocalStudio(req)) return void res.writeHead(403).end()
    res.setHeader('Cache-Control', 'no-store, no-transform')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    if (devices) {
      if (id !== 'list') return void res.writeHead(403).end()
      if (process.platform !== 'darwin') return void res.writeHead(503).end()
      void list(res).catch(() => { if (!res.destroyed) res.writeHead(503).end() })
      return
    }
    if (!outputId(id)) return void res.writeHead(403).end()
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' })
    if (process.platform !== 'darwin') return void res.end('{"error":"unavailable"}\n')
    res.flushHeaders()
    const meter: Meter = meters.get(id) ?? { clients: new Set() }
    meter.clients.add(res)
    res.once('close', () => {
      meter.clients.delete(res)
      if (meter.clients.size || meters.get(id) !== meter) return
      meters.delete(id)
      const proc = meter.child
      if (!proc) return
      proc.stdin.end()
      const timeout = setTimeout(() => proc.kill(), 2000)
      timeout.unref()
      proc.once('close', () => clearTimeout(timeout))
    })
    if (meter.hello) res.write(meter.hello + '\n')
    if (!meters.has(id)) {
      meters.set(id, meter)
      void start(id, meter).catch(() => finish(id, meter, 'unavailable'))
    }
  }
}
