import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { speakerMiddleware } from '../server/speaker'
import { defaults } from '../src/core/model'
import { displayPreferences, restorePreferences, withDisplay } from '../src/core/preferences'
import { readOutputs } from '../src/core/outputDevices'

test('原生输出电平回调识别静音、弱声、反相立体声和三个频段，忽略异常样本', async ({}, info) => {
  test.skip(process.platform !== 'darwin')
  const dir = info.outputPath('meter')
  await mkdir(dir, { recursive: true })
  const program = join(dir, 'check-output')
  execFileSync('/usr/bin/xcrun', ['clang', '-O2', '-Wall', '-Werror', '-fobjc-arc', '-mmacosx-version-min=14.2',
    '-framework', 'Foundation', '-framework', 'CoreAudio', 'tests/speakerMeter.m', '-o', program])
  expect(execFileSync(program).toString()).toContain('output meter passed')
})

test('本机设备偏好兼容旧的扬声器开关，不随工作台显示同步或切换到未知输出', () => {
  const local = defaults()
  local.voiceOrb.speaker = true
  expect(restorePreferences(local).voiceOrb).toEqual(local.voiceOrb)
  const output = { id: 'a'.repeat(32), name: '虚拟声卡' }
  local.voiceOrb.output = output
  const remote = defaults()
  remote.voiceOrb.sensitivity = 200
  const sync = withDisplay(restorePreferences(local), displayPreferences(remote))
  expect(sync.voiceOrb).toMatchObject({ speaker: true, output, sensitivity: 200 })
  expect(displayPreferences(sync).voiceOrb).not.toHaveProperty('output')
  expect(withDisplay(remote, displayPreferences(local)).voiceOrb.speaker).toBe(false)
  const legacy = { ...displayPreferences(local), voiceOrb: local.voiceOrb }
  expect(withDisplay(remote, legacy).voiceOrb).toMatchObject({ speaker: false })
  expect(withDisplay(remote, legacy).voiceOrb).not.toHaveProperty('output')
  local.voiceOrb.output = { ...output, id: 'default' }
  expect(restorePreferences(local).voiceOrb.speaker).toBe(false)
  const item = { ...output, kind: 'virtual', isDefault: false }
  expect(readOutputs([{ ...item, uid: '不应传到网页' }])).toEqual([item])
  expect(() => readOutputs([item, item])).toThrow()
})

// 用测试目录的电平程序代替原生二进制文件，只发送固定数字，不创建音频连接。
test('本机服务按输出设备隔离电平，同设备共用检测，最后一个页面退出后释放', async ({}, info) => {
  test.skip(process.platform !== 'darwin')
  const root = info.outputPath('studio')
  const native = join(root, 'server/speaker')
  const cache = join(root, 'node_modules/.cache/ok-live-studio')
  const log = join(root, 'subscriptions')
  await mkdir(native, { recursive: true })
  await mkdir(cache, { recursive: true })
  await writeFile(join(native, 'meter.m'), '')
  await writeFile(join(native, 'Info.plist'), '')
  await writeFile(join(cache, 'speaker-meter'), `#!/usr/bin/env node
const fs = require('node:fs')
const id = process.argv[3]
if (process.argv[2] !== '--device') process.exit(1)
if (id === 'f'.repeat(32)) process.exit(2)
const record = action => fs.appendFileSync(${JSON.stringify(log)}, action + ' ' + id + '\\n')
record('open')
console.log(JSON.stringify({ speaker: id, isDefault: id === 'built-in' }))
const timer = setInterval(() => console.log(id === 'built-in' ? '[100,1,2,3]' : '[200,4,5,6]'), 25)
process.stdin.on('end', () => { clearInterval(timer); record('close') }).resume()
`, { mode: 0o700 })
  const handle = speakerMiddleware(root)
  const server = createServer((req, res) => handle(req, res, () => res.writeHead(404).end()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('未取得测试端口')
    const origin = 'http://127.0.0.1:' + address.port
    async function subscribe(id: string) {
      const response = await fetch(origin + '/api/audio/speaker-levels', {
        method: 'POST', signal: AbortSignal.timeout(12000),
        headers: { origin, 'Content-Type': 'application/json', 'X-Studio-Output': id },
      })
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
      let pending = ''
      return {
        async next() {
          while (!pending.includes('\n')) {
            const value = await reader.read()
            if (value.done) throw Error('电平连接意外关闭')
            pending += value.value
          }
          const index = pending.indexOf('\n')
          const item = JSON.parse(pending.slice(0, index))
          pending = pending.slice(index + 1)
          return item
        },
        close: () => reader.cancel(),
      }
    }
    const events = async () => (await readFile(log, 'utf8')).trim().split('\n').sort()
    const virtual = 'a'.repeat(32)
    const first = await subscribe(virtual)
    expect((await first.next()).speaker).toBe(virtual)
    const [other, second] = await Promise.all([subscribe('built-in'), subscribe(virtual)])
    expect((await second.next()).speaker).toBe(virtual)
    expect((await other.next()).speaker).toBe('built-in')
    expect(await first.next()).toEqual([200, 4, 5, 6])
    expect(await other.next()).toEqual([100, 1, 2, 3])
    await first.close()
    expect(await second.next()).toEqual([200, 4, 5, 6])
    const missing = await subscribe('f'.repeat(32))
    expect(await missing.next()).toEqual({ error: 'missing' })
    expect(await events()).toEqual(['open ' + virtual, 'open built-in'])
    await second.close()
    await expect.poll(events).toEqual(['close ' + virtual, 'open ' + virtual, 'open built-in'])
    expect(await other.next()).toEqual([100, 1, 2, 3])
    await other.close()
    await expect.poll(events).toEqual(['close ' + virtual, 'close built-in', 'open ' + virtual, 'open built-in'])
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
