import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rename, stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import type { Connect } from 'vite'
import { isLocalStudio } from './local'
import { micEndpoint, micHeader, mixActivity, type MixControl, type SoundDevice } from '../src/core/microphoneTypes'
import type { StudioRuntime } from './runtime'

const exec = promisify(execFile)
async function build(root: string) {
  const dir = resolve(root, 'node_modules/.cache/ok-live-studio')
  const file = resolve(dir, 'microphone-bridge')
  const sources = ['bridge.m', 'devices.h', 'mix.h', 'Info.plist'].map(name => 'server/microphone/' + name)
  const built = await stat(file).catch(() => undefined)
  if (built && (await Promise.all(sources.map(path => stat(resolve(root, path)))))
    .every(source => source.mtimeMs <= built.mtimeMs)) return file
  await mkdir(dir, { recursive: true })
  const temp = file + '.' + randomUUID()
  await exec('/usr/bin/xcrun', [
    'clang', '-O2', '-fobjc-arc', '-mmacosx-version-min=12.0', '-framework', 'Foundation',
    '-framework', 'AudioToolbox', '-framework', 'CoreAudio', '-framework', 'AVFoundation',
    '-Wl,-sectcreate,__TEXT,__info_plist,' + sources[3], sources[0], '-o', temp,
  ], { cwd: root, timeout: 60000 })
  await rename(temp, file)
  return file
}

function positive(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 0xffffffff
}
function device(d: SoundDevice | undefined, output: boolean) {
  if (!d || !positive(d.id) || !positive(d.rate) || d.rate < 8000 || d.rate > 192000 ||
      ![1, 2].includes(d.channels) || typeof d.name !== 'string' || !d.name || d.name.length > 256) return false
  return output ? d.name === 'BlackHole 2ch' && d.channels === 2 : !/black\s*hole/i.test(d.name)
}

async function read(req: IncomingMessage, max: number) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > max) return null
    chunks.push(chunk)
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return data && typeof data === 'object' && !Array.isArray(data) ? data : null
}

// 本机 say 与腾讯云均返回 16 位 PCM。按 RIFF 块定位格式和数据，不假定固定的 44 字节头。
export function speechPCM(wav: Buffer) {
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') return null
  let rate = 0, channels = 0
  for (let i = 12; i + 8 <= wav.length;) {
    const name = wav.toString('ascii', i, i + 4), n = wav.readUInt32LE(i + 4)
    i += 8
    if (n > wav.length - i) return null
    if (name === 'fmt ') {
      if (n < 16 || wav.readUInt16LE(i + 14) !== 16) return null
      const type = wav.readUInt16LE(i)
      if (type !== 1 && !(type === 65534 && n >= 40 && wav.readUInt16LE(i + 24) === 1)) return null
      channels = wav.readUInt16LE(i + 2)
      rate = wav.readUInt32LE(i + 4)
      if (![1, 2].includes(channels) || rate < 8000 || rate > 192000) return null
    } else if (name === 'data' && rate && n && n % (2 * channels) === 0) {
      if (n > 120 * rate * 2 * channels) return null
      const pcm = wav.subarray(i, i + n)
      if (channels === 1) return { pcm: pcm.toString('base64'), rate }
      const mono = Buffer.alloc(n / 2)
      for (let j = 0; j < n; j += 4) mono.writeInt16LE((pcm.readInt16LE(j) + pcm.readInt16LE(j + 2)) >> 1, j / 2)
      return { pcm: mono.toString('base64'), rate }
    }
    i += n + (n & 1)
  }
  return null
}

// 三类命令独立排序。关麦、静音和取消不能被晚到的开麦请求或长音频覆盖。
export function commands() {
  let mic = 0, gain = 0, voice = 0
  return (cmd: MixControl): object | null | false => {
    switch (cmd.action) {
      case 'beat': return { action: 'beat' }
      case 'mic':
        if (!positive(cmd.request) || (cmd.input !== null && !device(cmd.input, false))) return null
        if (cmd.request <= mic) return false
        mic = cmd.request
        return { action: 'mic', input: cmd.input, request: mic }
      case 'gain':
        if (!positive(cmd.seq) || (cmd.request !== 0 && !positive(cmd.request)) ||
            !Number.isInteger(cmd.mic) || cmd.mic < 0 || cmd.mic > 100 ||
            !Number.isInteger(cmd.speech) || cmd.speech < 0 || cmd.speech > 10000 ||
            typeof cmd.priority !== 'boolean' || typeof cmd.speed !== 'number' || cmd.speed < .8 || cmd.speed > 1.5) return null
        if (cmd.seq <= gain) return false
        gain = cmd.seq
        return { action: 'gain', request: cmd.request, mic: cmd.mic, speech: cmd.speech, speed: cmd.speed, priority: cmd.priority }
      case 'play': {
        if (!positive(cmd.id) || typeof cmd.wav !== 'string') return null
        if (cmd.id <= voice) return false
        const audio = speechPCM(Buffer.from(cmd.wav, 'base64'))
        if (!audio) return null
        voice = cmd.id
        return { action: 'play', id: cmd.id, ...audio }
      }
      case 'cancel':
        if (!positive(cmd.id)) return null
        if (cmd.id < voice) return false
        voice = cmd.id
        return { action: 'cancel', id: cmd.id }
      default: return null
    }
  }
}

function session(file: string, mode: '--output' | '--meter', selected: SoundDevice, res: ServerResponse, release: () => void) {
  const id = randomUUID()
  const child = spawn(file, [mode, JSON.stringify(selected)], { stdio: ['pipe', 'pipe', 'ignore'] })
  const command = commands()
  let ended = false
  const watchdog = setTimeout(stop, 7000).unref()
  function stop() {
    if (ended) return
    ended = true
    clearTimeout(watchdog)
    release()
    child.stdout.unpipe(res)
    child.stdin.end()
    if (child.exitCode === null) child.kill()
    if (!res.destroyed) res.end()
  }
  child.stdin.on('error', stop)
  child.once('error', stop)
  child.once('close', stop)
  res.once('close', stop)
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', [micHeader]: id })
  res.flushHeaders()
  child.stdout.pipe(res, { end: false })
  return {
    id, stop,
    send(data: MixControl) {
      if (data.action === 'stop') { stop(); return true }
      if (mode === '--meter' && data.action !== 'beat') return false
      const msg = command(data)
      if (!msg) return msg === false
      if (data.action === 'beat') watchdog.refresh()
      if (child.stdin.writableLength > 12 * 1024 * 1024) { stop(); return false }
      child.stdin.write(JSON.stringify(msg) + '\n')
      return true
    },
  }
}

export function microphoneMiddleware(root: string, runtime?: StudioRuntime): Connect.NextHandleFunction {
  let building: Promise<string> | undefined
  let live: ReturnType<typeof session> | undefined
  let meter: ReturnType<typeof session> | undefined
  return (req, res, next) => {
    if (!req.url?.startsWith(micEndpoint)) return next()
    const path = req.url.slice(micEndpoint.length)
    res.setHeader('Cache-Control', 'no-store, no-transform')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const reply = (status: number, data: object) => {
      if (!res.destroyed && !res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
    }
    if (req.method !== 'POST') return reply(405, { error: 'method' })
    if (!isLocalStudio(req)) return reply(403, { error: 'origin' })
    if (process.platform !== 'darwin') return reply(503, { error: 'platform' })
    async function handle() {
      const control = path === 'control' || path === 'meter-control'
      const current = () => path === 'meter-control' ? meter : live
      const client = current()
      if (control && (!client || req.headers[micHeader.toLowerCase()] !== client.id)) {
        return reply(409, { error: 'interrupted' })
      }
      const body = await read(req, path === 'control' ? 10 * 1024 * 1024 : 2048).catch(() => null)
      if (!body) return reply(400, { error: 'invalid' })
      if (control) {
        if (!client || client !== current()) return reply(409, { error: 'interrupted' })
        if (!client.send(body)) return reply(400, { error: 'invalid' })
        if (client === live && runtime?.output && body.action === 'beat') {
          const activity = mixActivity(body.activity)
          if (activity) runtime.output.activity = activity
        }
        return reply(200, { ok: true })
      }
      if (path !== 'devices' && path !== 'open' && path !== 'meter') return reply(404, { error: 'missing' })
      if (path === 'open' && !device(body.output, true)) return reply(400, { error: 'invalid' })
      if (path === 'meter' && (!device(body.input, false) || Object.keys(body).length !== 1)) {
        return reply(400, { error: 'invalid' })
      }
      building ??= build(root).finally(() => { building = undefined })
      const file = await building
      if (res.destroyed) return
      if (path === 'devices') {
        const { stdout } = await exec(file, ['--devices'], { timeout: 5000 })
        return reply(200, JSON.parse(stdout))
      }
      // 单独测量不占用转发会话。只有这个连接自己的心跳和停止命令有效。
      if (path === 'meter') {
        if (meter) return reply(409, { error: 'busy' })
        meter = session(file, '--meter', body.input, res, () => { meter = undefined })
        return
      }
      if (live) return reply(409, { error: 'busy' })
      live = session(file, '--output', body.output, res, () => {
        live = undefined
        if (runtime) runtime.output = undefined
      })
      if (runtime) {
        const page = typeof body.page === 'string' && body.page.length <= 64 ? body.page : undefined
        runtime.output = { page, activity: { mic: false, reading: 'off' } }
      }
    }
    void handle().catch(() => reply(503, { error: 'service' }))
  }
}
