import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { commands, speechPCM } from '../server/microphone'
import { micEndpoint } from '../src/core/microphoneTypes'
import { signal } from './liveFixtures'

test('原生混音验证两路合并、单独静音、双声道、限幅、丢弃旧代、优先级和多采样率', () => {
  test.skip(process.platform !== 'darwin', '本机开发环境为 macOS')
  const dir = resolve('node_modules/.cache/ok-live-studio')
  mkdirSync(dir, { recursive: true })
  const testProgram = resolve(dir, 'check-mix')
  execFileSync('/usr/bin/xcrun', ['clang', '-std=c11', '-O2', '-Wall', '-Werror', 'tests/microphoneMix.c', '-o', testProgram])
  expect(execFileSync(testProgram).toString()).toContain('mix passed')
})

test('独立输入回调能识别静音、微弱底噪和强声，清空样本且不送往输出', () => {
  test.skip(process.platform !== 'darwin')
  const dir = resolve('node_modules/.cache/ok-live-studio')
  mkdirSync(dir, { recursive: true })
  const program = resolve(dir, 'check-meter')
  execFileSync('/usr/bin/xcrun', ['clang', '-O2', '-Wall', '-Werror', '-fobjc-arc', '-mmacosx-version-min=12.0',
    '-framework', 'Foundation', '-framework', 'AudioToolbox', '-framework', 'CoreAudio', '-framework', 'AVFoundation',
    'tests/microphoneMeter.m', '-o', program])
  expect(execFileSync(program).toString()).toContain('meter passed')
})

test('语音解析支持带附加块的 WAV，拒绝截断、异常长度、无效格式', () => {
  const wav = signal().buffer
  const junk = Buffer.from([74,85,78,75,1,0,0,0,2,0])
  const padded = Buffer.concat([wav.subarray(0,12), junk, wav.subarray(12)])
  padded.writeUInt32LE(padded.length - 8, 4)
  const voice = speechPCM(padded)
  expect(voice?.rate).toBe(48000)
  expect(Buffer.from(voice!.pcm, 'base64').equals(wav.subarray(44))).toBe(true)
  for (const cut of [0, 4, 11, 20, 39, wav.length - 1]) expect(speechPCM(wav.subarray(0, cut))).toBeNull()
  for (const [offset, value] of [[16, 65535], [20, 3], [22, 0], [22, 6], [24, 0], [34, 8], [40, 1]]) {
    const invalid = Buffer.from(wav)
    invalid.writeUInt16LE(value, offset)
    expect(speechPCM(invalid)).toBeNull()
  }
})

test('迟到的设备、音量、语音不能推翻已执行的关麦、静音与停止', () => {
  const run = commands()
  const input = { id: 10, rate: 48000, channels: 1, name: 'USB' }
  expect(run({ action: 'mic', input: null, request: 2 })).toBeTruthy()
  expect(run({ action: 'mic', input, request: 1 })).toBe(false)
  expect(run({ action: 'mic', input: { ...input, name: 'BlackHole 2ch' }, request: 3 })).toBeNull()
  expect(run({ action: 'cancel', id: 4 })).toBeTruthy()
  const wav = signal().buffer.toString('base64')
  expect(run({ action: 'play', id: 4, wav })).toBe(false)
  expect(run({ action: 'play', id: 5, wav })).toMatchObject({ action: 'play', rate: 48000, id: 5 })
  expect(run({ action: 'play', id: 5, wav })).toBe(false)
  const gain = { action: 'gain', request: 2, mic: 0, speech: 5000, speed: 1, priority: true, seq: 9 } as const
  expect(run(gain)).toBeTruthy()
  expect(run({ ...gain, seq: 8, mic: 100 })).toBe(false)
  expect(run({ ...gain, seq: 10, speed: 0 })).toBeNull()
  expect(run({ ...gain, seq: 10, speech: 10001 })).toBeNull()
})

test('本机服务限制同源请求、拒绝没有所属页面的指令与扬声器目标，只读枚举设备', async ({ request, baseURL }) => {
  const headers = { origin: new URL(baseURL!).origin }
  const post = (path: string, data: object) => request.post(micEndpoint + path, { headers, data })
  expect((await request.get(micEndpoint + 'devices')).status()).toBe(405)
  expect((await request.post(micEndpoint + 'devices', { data: {}, headers: { origin: 'https://example.org' } })).status()).toBe(403)
  expect((await request.post(micEndpoint + 'control', { data: 'text', headers })).status()).toBe(403)
  const response = await post('devices', {})
  if (process.platform !== 'darwin') {
    expect(response.status()).toBe(503)
    return
  }
  expect(response.status()).toBe(200)
  expect(response.headers()['cache-control']).toContain('no-store')
  const devices = await response.json()
  expect(devices).toMatchObject({ inputs: expect.any(Array), outputs: expect.any(Array), safe: expect.any(Boolean) })
  for (const device of devices.inputs) expect(device.name).not.toMatch(/blackhole|virtual|回送/i)
  for (const device of devices.outputs) expect(device).toMatchObject({ name: 'BlackHole 2ch', channels: 2 })
  expect((await post('control', { action: 'beat' })).status()).toBe(409)
  expect((await post('open', { output: { name: 'Mac mini扬声器', rate: 48000, channels: 2, id: 5 } })).status()).toBe(400)
  expect((await post('open', { output: { name: 'BlackHole 2ch', channels: 2, rate: 0, id: 6 } })).status()).toBe(400)
})

test('独立电平只接受本机同源的实体输入，拒绝无主控制和虚拟设备，不申请真实麦克风', async ({ request, baseURL }) => {
  const headers = { origin: new URL(baseURL!).origin }
  const post = (path: string, data: object) => request.post(micEndpoint + path, { headers, data })
  expect((await request.get(micEndpoint + 'meter')).status()).toBe(405)
  expect((await request.post(micEndpoint + 'meter', { data: {}, headers: { origin: 'https://example.org' } })).status()).toBe(403)
  if (process.platform !== 'darwin') return
  const fake = { id: 0xffffffff, name: 'Missing test input', channels: 1, rate: 48000 }
  expect((await post('meter-control', { action: 'beat' })).status()).toBe(409)
  expect((await post('meter', { input: { ...fake, name: 'BlackHole 2ch' } })).status()).toBe(400)
  expect((await post('meter', { input: fake, output: fake })).status()).toBe(400)
  expect((await post('meter', { input: { ...fake, id: -1 } })).status()).toBe(400)
  const missing = await post('meter', { input: fake })
  expect(missing.headers()['cache-control']).toContain('no-store')
  expect(missing.headers()['content-type']).toContain('application/x-ndjson')
  expect(await missing.json()).toEqual({ error: 'input' })
})

test('本机 TTS 的实际 WAV 可被虚拟麦克风读取，全程不播放', async ({ request, baseURL }) => {
  test.skip(process.platform !== 'darwin')
  const response = await request.post('/api/tts/synthesize', {
    headers: { origin: new URL(baseURL!).origin }, data: { text: '声音测试', voice: 'Tingting' },
  })
  expect(response.ok()).toBeTruthy()
  const audio = speechPCM(await response.body())
  expect(audio?.rate).toBe(22050)
  expect(audio!.pcm.length).toBeGreaterThan(10000)
})
