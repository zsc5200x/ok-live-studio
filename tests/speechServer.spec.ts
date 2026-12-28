import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mock } from 'node:test'
import { tts } from 'tencentcloud-sdk-nodejs-tts'
import { speechMiddleware } from '../server/speech'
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
