import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mock } from 'node:test'
import { tts } from 'tencentcloud-sdk-nodejs-tts'
import { speechMiddleware } from '../server/speech'
import { StudioRuntime } from '../server/runtime'
import type { Credentials } from '../server/keychain'
import { signal } from './liveFixtures'

test('腾讯云请求参数、音频解码、密钥隔离、错误脱敏和清除均经过本机接口验证', async ({ request }) => {
  const wave = signal().buffer
  const sent: Record<string, unknown>[] = []
  // 替换 SDK 的传输入口，全程不发起腾讯云请求。
  const stub = mock.method(tts.v20190823.Client.prototype, 'request',
    async (action: string, body: Record<string, unknown>, options: { signal: AbortSignal }) => {
      sent.push({ ...body, action, cancellable: options.signal instanceof AbortSignal })
      if (sent.length === 2) throw Object.assign(new Error('dummy-value-do-not-return'), { code: 'AuthFailure.SignatureFailure' })
      return { Audio: wave.toString('base64') }
    })
  const middleware = speechMiddleware()
  const server = createServer((req, res) => middleware(req, res, () => res.writeHead(404).end()))
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('本机测试服务未启动')
    const origin = 'http://127.0.0.1:' + address.port
    const post = (path: string, data: object) => request.post(origin + '/api/tts/' + path, { headers: { origin }, data })
    const response = await post('credentials', { secretId: 'dummy-identifier', secretKey: 'dummy-value-do-not-return' })
    const keys = await response.json()
    expect(keys).toEqual({ session: expect.any(String) })
    expect(await response.text()).not.toContain('dummy-')
    expect((await (await post('status', keys)).json()).cloud).toBe('session')
    expect((await (await post('status', {})).json()).cloud).toBe('none')
    const payload = { ...keys, text: '测试观众说，看到了', voice: '101004' }
    expect((await post('synthesize', payload)).status()).toBe(403)
    expect(sent).toEqual([])
    const audio = await post('synthesize', { ...payload, consent: true })
    expect(audio.status()).toBe(200)
    expect(audio.headers()['content-type']).toBe('audio/wav')
    expect((await audio.body()).equals(wave)).toBeTruthy()
    expect(sent).toEqual([{ action: 'TextToVoice', Text: payload.text, SessionId: expect.any(String),
      VoiceType: 101004, Codec: 'wav', SampleRate: 16000, cancellable: true }])
    const error = await post('synthesize', { ...payload, consent: true })
    expect(await error.json()).toEqual({ error: 'auth' })
    expect(sent[0].SessionId).not.toBe(sent[1].SessionId)
    await post('forget', keys)
    expect((await (await post('status', keys)).json()).cloud).toBe('none')
    expect((await post('synthesize', { ...payload, consent: true })).status()).toBe(409)
    expect(sent).toHaveLength(2)
  } finally {
    server.close()
    server.closeAllConnections()
    stub.mock.restore()
  }
})

test('共享密钥只返回状态，授权仅适用于当前版本，移除时丢弃尚未完成的读取', async () => {
  const dummy = { secretId: 'dummy-cloud-id', secretKey: 'dummy-cloud-secret' }
  let stored: Credentials | undefined
  let reads = 0
  let hold: Promise<void> | undefined
  let release: (() => void) | undefined
  const runtime = new StudioRuntime({
    async has() { return !!stored },
    async add(keys) {
      if (stored) return false
      stored = keys
      return true
    },
    async read() {
      reads++
      const value = stored
      await hold
      return value
    },
    async remove() { stored = undefined },
  })
  // 用隔离的内存存储和模拟的 SDK 传输，绝不连接系统钥匙串或腾讯云。
  const wave = signal().buffer
  const stub = mock.method(tts.v20190823.Client.prototype, 'request', async () => ({ Audio: wave.toString('base64') }))
  const middleware = speechMiddleware(undefined, runtime)
  const server = createServer((req, res) => middleware(req, res, () => res.writeHead(404).end()))
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('本机测试服务未启动')
    const origin = 'http://127.0.0.1:' + address.port
    const post = (path: string, data: object = {}, headers: Record<string, string> = {}) => fetch(origin + '/api/tts/' + path, {
      method: 'POST', headers: { origin, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ workspace: true, ...data }),
    })
    const before = await (await post('status')).json()
    expect(before).toEqual({ local: process.platform === 'darwin', cloud: 'none', keychain: true, keyRevision: expect.any(String) })
    const add = { keyRevision: before.keyRevision, ...dummy }
    expect((await post('credentials', add, { 'X-Studio-Preview': '1' })).status).toBe(400)
    expect((await post('credentials', add, { origin: 'https://example.invalid' })).status).toBe(403)
    expect((await post('credentials', { ...add, session: 'test' })).status).toBe(400)
    expect(stored).toBeUndefined()
    const result = await post('credentials', add)
    expect(await result.json()).toEqual({ ok: true })
    const status = await post('status')
    expect(status.headers.get('cache-control')).toBe('no-store')
    const current = await status.json()
    expect(current).toEqual({ ...before, cloud: 'keychain', keyRevision: expect.any(String) })
    const { keyRevision } = current
    expect(keyRevision).not.toBe(before.keyRevision)
    expect((await (await post('status', { workspace: false })).json()).cloud).toBe('none')
    expect((await post('credentials', add)).status).toBe(409)
    expect((await post('credentials', { ...add, keyRevision, secretKey: 'dummy-other-key' })).status).toBe(409)
    expect((await post('forget', { keyRevision })).status).toBe(400)
    expect((await post('forget', { keyRevision: before.keyRevision, confirm: true })).status).toBe(409)
    expect(stored).toEqual(dummy)
    const payload = { text: '测试观众说，早上好', voice: '101004', keyRevision, consent: true }
    expect((await post('synthesize', { ...payload, consent: false })).status).toBe(403)
    expect((await post('synthesize', { ...payload, keyRevision: before.keyRevision })).status).toBe(409)
    expect((await post('synthesize', payload, { 'X-Studio-Preview': '1' })).status).toBe(400)
    expect(reads).toBe(0)
    expect(stub.mock.callCount()).toBe(0)
    const ok = await post('synthesize', payload)
    expect(ok.status).toBe(200)
    expect(Buffer.from(await ok.arrayBuffer()).equals(wave)).toBe(true)
    expect(reads).toBe(1)
    hold = new Promise(resolve => { release = resolve })
    const pending = post('synthesize', payload)
    await expect.poll(() => reads).toBe(2)
    expect(await (await post('forget', { keyRevision, confirm: true })).json()).toEqual({ ok: true })
    release!()
    expect((await pending).status).toBe(409)
    expect(stored).toBeUndefined()
    expect((await post('synthesize', payload)).status).toBe(409)
    const end = await (await post('status')).json()
    expect(end.cloud).toBe('none')
    expect(end.keyRevision).not.toBe(keyRevision)
    expect(reads).toBe(2)
    expect(stub.mock.callCount()).toBe(1)
  } finally {
    release?.()
    server.close()
    server.closeAllConnections()
    stub.mock.restore()
  }
})
