import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tts } from 'tencentcloud-sdk-nodejs-tts'
import type { Connect } from 'vite'
import { speechLimit, speechText, voices } from '../src/core/speechOptions'
import { isLocalStudio } from './local'
import { validCredentials, type Credentials } from './keychain'
import type { StudioRuntime } from './runtime'

type Keys = Credentials & { token?: string }
type CloudClient = InstanceType<typeof tts.v20190823.Client>
const local = process.platform === 'darwin'

function cloudClient(credential: Keys) {
  return new tts.v20190823.Client({ credential, profile: { httpProfile: { reqTimeout: 12 } } })
}

async function cloudAudio(client: CloudClient, text: string, voice: string, signal: AbortSignal) {
  const request: Parameters<CloudClient['TextToVoice']>[0] = {
    Text: text, VoiceType: Number(voice), SessionId: randomUUID(), Codec: 'wav', SampleRate: 16000,
  }
  // SDK 的通用请求入口支持 AbortSignal，换房时可直接取消进行中的合成。
  const result: Awaited<ReturnType<CloudClient['TextToVoice']>> =
    await client.request('TextToVoice', request, { signal })
  return Buffer.from(result.Audio ?? '', 'base64')
}

async function macAudio(text: string, voice: string, signal: AbortSignal) {
  // say 需要可寻址的输出文件。每次使用独立私有临时目录，正文只走标准输入。
  const dir = await mkdtemp(join(tmpdir(), 'ok-live-speech-'))
  const output = join(dir, 'voice.wav')
  try {
    signal.throwIfAborted()
    await new Promise<void>((resolve, reject) => {
      const child = execFile('/usr/bin/say', ['-v', voice, '-o', output, '--data-format=LEI16@22050', '-f', '-'],
        { signal, timeout: 12000 }, error => error ? reject(error) : resolve())
      child.stdin?.on('error', reject)
      child.stdin?.end(text)
    })
    return await readFile(output, { signal })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function readInput(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 4096) return null
    chunks.push(chunk)
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return body && typeof body === 'object' && !Array.isArray(body) ? body : null
}

// 正式版 Mac 使用钥匙串。独立预览和旧版的临时句柄仍按原行为释放，不影响共享密钥。
export function speechMiddleware(keys?: Keys, runtime?: StudioRuntime): Connect.NextHandleFunction {
  const configured = keys && cloudClient(keys)
  let writing = false
  const sessions = new Map<string, { client: CloudClient; timer: NodeJS.Timeout }>()
  let pending = 0
  function release(id: string) {
    clearTimeout(sessions.get(id)?.timer)
    sessions.delete(id)
  }
  return (req, res, next) => {
    const path = req.url
    if (!path?.startsWith('/api/tts/')) return next()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    const json = (status: number, data: object) => {
      if (!res.destroyed) res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
    }
    if (req.method !== 'POST') return json(405, { error: 'method' })
    if (!isLocalStudio(req)) return json(403, { error: 'origin' })
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    async function handle() {
      const body = await readInput(req).catch(() => null)
      if (!body) return json(400, { error: 'invalid' })
      const id = typeof body.session === 'string' ? body.session : ''
      const shared = body.workspace === true && req.headers['x-studio-preview'] !== '1' ? runtime : undefined
      const store = !configured && shared?.keychain
      if (body.workspace === true && (!shared || body.session !== undefined)) return json(400, { error: 'invalid' })
      if (path === '/api/tts/status') {
        if (shared) {
          const keyRevision = shared.keyRevision
          try {
            const cloud = configured ? 'server' : store && await store.has() ? 'keychain' : 'none'
            if (writing || keyRevision !== shared.keyRevision) return json(409, { error: 'changed' })
            return json(200, { local, cloud, keychain: !!store, keyRevision })
          } catch { return json(503, { error: 'keychain' }) }
        }
        return json(200, { local, cloud: sessions.has(id) ? 'session' : configured ? 'server' : 'none' })
      }
      if (shared && (path === '/api/tts/credentials' || path === '/api/tts/forget')) {
        if (!store) return json(403, { error: 'keychain' })
        if (writing || shared.keyRevision !== body.keyRevision) return json(409, { error: 'changed' })
        const erase = path === '/api/tts/forget'
        if (erase && body.confirm !== true) return json(400, { error: 'invalid' })
        const credentials = validCredentials(body.secretId, body.secretKey)
        if (!erase && !credentials) return json(400, { error: 'keys' })
        writing = true
        try {
          if (erase) await store.remove()
          else if (!await store.add(credentials!)) return json(409, { error: 'changed' })
          shared.keyRevision = randomUUID()
          return json(200, { ok: true })
        } catch { return json(503, { error: 'keychain' }) }
        finally { writing = false }
      }
      if (path === '/api/tts/forget') {
        release(id)
        return json(200, { ok: true })
      }
      if (path === '/api/tts/credentials') {
        const credentials = validCredentials(body.secretId, body.secretKey)
        if (!credentials) return json(400, { error: 'keys' })
        if (sessions.size >= 16 && !sessions.has(id)) return json(429, { error: 'busy' })
        release(id)
        const session = randomUUID()
        const timer = setTimeout(() => release(session), 3600_000).unref()
        sessions.set(session, { client: cloudClient(credentials), timer })
        return json(200, { session })
      }
      if (path !== '/api/tts/synthesize') return json(404, { error: 'missing' })
      const { voice, text } = body
      if (typeof text !== 'string' || typeof voice !== 'string' || !text ||
          Array.from(text).length > speechLimit || speechText(text) !== text) {
        return json(400, { error: 'invalid' })
      }
      const cloud = Object.hasOwn(voices.tencent, voice)
      if (!cloud && !Object.hasOwn(voices.local, voice)) return json(400, { error: 'invalid' })
      if (!cloud && !local) return json(503, { error: 'local' })
      if (cloud && body.consent !== true) return json(403, { error: 'consent' })
      const saved = sessions.get(id)
      let client = id ? saved?.client : configured
      if (cloud && shared && (writing || body.keyRevision !== shared.keyRevision)) return json(409, { error: 'changed' })
      if (pending >= 4) return json(429, { error: 'busy' })
      if (res.destroyed) return
      pending++
      try {
        // 查询状态只读属性。仅在当前页面已同意且确实请求合成时取值，不在服务里长期缓存。
        if (cloud && store && shared) {
          let credentials
          try { credentials = await store.read() }
          catch { return json(503, { error: 'keychain' }) }
          if (res.destroyed || controller.signal.aborted) return
          if (writing || body.keyRevision !== shared.keyRevision) return json(409, { error: 'changed' })
          if (credentials) client = cloudClient(credentials)
        }
        if (cloud && !client) return json(409, { error: 'unconfigured' })
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
        if (cloud) saved?.timer.refresh()
        const audio = cloud ? await cloudAudio(client!, text, voice, signal) : await macAudio(text, voice, signal)
        if (audio.length <= 44 || audio.toString('ascii', 0, 4) !== 'RIFF' || audio.toString('ascii', 8, 12) !== 'WAVE') {
          return json(502, { error: 'audio' })
        }
        if (!res.destroyed) res.writeHead(200, { 'Content-Type': 'audio/wav' }).end(audio)
      } catch (error) {
        // 不透传供应商报错，避免其中的请求参数、正文或凭证出现在浏览器与日志中。
        const code = String((error as { code?: string })?.code ?? '')
        const reason = !cloud ? 'local' : /AuthFailure|Unauthorized|AuthenticationFailed/.test(code) ? 'auth'
          : /LimitExceeded|ResourceInsufficient|FailedOperation.Service|Arrears|NotActivated|NotOpen/.test(code) ? 'quota' : 'cloud'
        json(502, { error: reason })
      } finally { pending-- }
    }
    void handle().catch(() => json(500, { error: 'service' }))
  }
}

export function speechFromEnv(env: Record<string, string | undefined>, runtime?: StudioRuntime) {
  const secretId = env.TENCENTCLOUD_SECRET_ID, secretKey = env.TENCENTCLOUD_SECRET_KEY
  return speechMiddleware(secretId && secretKey ? { secretId, secretKey, token: env.TENCENTCLOUD_TOKEN || undefined } : undefined, runtime)
}
