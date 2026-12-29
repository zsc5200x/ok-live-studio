import { expect, test, type Page } from '@playwright/test'
import { openVoiceOrbSettings } from './helpers'
import { comment, connect, emit, setup, signal, status } from './liveFixtures'
import { mockMicrophone } from './microphoneFixtures'
import type { OutputDevice } from '../src/core/outputDevices'

const path = '/api/audio/speaker-levels'
const orb = (page: Page) => page.locator('.voice-orb-canvas')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const speaker = (page: Page) => page.getByRole('switch', { name: '跟随内置扬声器' })
const level = async (page: Page) => Number(await orb(page).getAttribute('data-level'))
const choices: OutputDevice[] = [
  { id: 'built-in', name: 'Mac mini扬声器', kind: 'speaker', isDefault: true },
  { id: 'a'.repeat(32), name: 'BlackHole 2ch', kind: 'virtual', isDefault: false },
  { id: 'b'.repeat(32), name: '27G1', kind: 'display', isDefault: false },
]

declare global {
  interface Window {
    meterTest: {
      active: number; requests: number; amplitude: number; deny: boolean; mics: number; sinks: string[]
      isDefault: boolean; disconnect: boolean
      deviceIds: string[]; devices: OutputDevice[]; error: boolean
    }
  }
}

// 模拟系统接口，不在自动化测试时申请电脑声音权限。模拟数据经过真实的流式解析和渲染。
async function prepare(page: Page, withComments = false) {
  await page.addInitScript(({ endpoint, choices }) => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel' })
    const t: Window['meterTest'] = window.meterTest = {
      active: 0, requests: 0, amplitude: 0, deny: false, mics: 0, sinks: [],
      isDefault: true, disconnect: false, devices: choices, deviceIds: [], error: false,
    }
    navigator.mediaDevices.getUserMedia = async () => { t.mics++; throw new Error('禁止自动开启麦克风') }
    navigator.mediaDevices.enumerateDevices = async () => [
      { kind: 'audiooutput', deviceId: 'hdmi', label: '27G1' },
      { kind: 'audioinput', deviceId: 'mic', label: 'Mac mini扬声器' },
      { kind: 'audiooutput', deviceId: 'builtin', label: 'Mac mini扬声器' },
    ] as MediaDeviceInfo[]
    Object.defineProperty(AudioContext.prototype, 'setSinkId', { value: async (id: string) => { t.sinks.push(id) } })
    const fetch = window.fetch
    window.fetch = (url, init) => {
      const id = new Headers(init?.headers).get('X-Studio-Output') ?? ''
      if (url === '/api/audio/outputs') {
        if (id !== 'list' || t.error) return Promise.resolve(new Response(null, { status: 503 }))
        return Promise.resolve(Response.json(t.devices))
      }
      if (url !== endpoint) return fetch(url, init)
      t.requests++
      t.deviceIds.push(id)
      const selected = t.devices.find(item => item.id === id)
      let cleanup: (() => void) | undefined
      const data = new ReadableStream({
        cancel() { cleanup?.() },
        start(controller) {
          const enc = new TextEncoder()
          if (t.deny || !selected) {
            controller.enqueue(enc.encode(t.deny ? '{"error":"permission"}\n' : '{"error":"missing"}\n'))
            controller.close()
            return
          }
          t.active++
          let isDefault = t.isDefault && selected.isDefault
          const device = () => enc.encode(JSON.stringify({ speaker: selected.name, isDefault }) + '\n')
          const meta = device()
          controller.enqueue(meta.slice(0, 22))
          controller.enqueue(meta.slice(22))
          function close() {
            cleanup?.()
            controller.close()
          }
          const timer = setInterval(() => {
            if (!t.devices.some(item => item.id === id)) {
              controller.enqueue(enc.encode('{"error":"missing"}\n'))
              return close()
            }
            if (t.disconnect) {
              t.disconnect = false
              return close()
            }
            if ((t.isDefault && selected.isDefault) !== isDefault) {
              isDefault = t.isDefault && selected.isDefault
              controller.enqueue(device())
            }
            if (t.amplitude < 0) return
            const n = t.amplitude
            controller.enqueue(enc.encode(JSON.stringify([n, n / 2, n / 2, n / 4]) + '\n'))
          }, 32)
          cleanup = () => {
            t.active--
            clearInterval(timer)
            init?.signal?.removeEventListener('abort', close)
            cleanup = undefined
          }
          init?.signal?.addEventListener('abort', close)
        },
      })
      return Promise.resolve(new Response(data, { headers: { 'Content-Type': 'application/x-ndjson' } }))
    }
  }, { endpoint: path, choices })
  if (withComments) await setup(page)
  else await page.goto('/')
}

test('语音球持续跟随本地播放，优先内置输出，静音和暂停后回落', async ({ page }) => {
  await prepare(page)
  await button(page, '音频来源设置').click()
  await page.getByLabel('导入本地音乐文件').setInputFiles(signal())
  await button(page, '播放').click()
  await expect(orb(page)).toHaveAttribute('data-source', 'local')
  await expect.poll(() => level(page)).toBeGreaterThan(20)
  await expect.poll(() => page.locator('.mixer audio').evaluate((a: HTMLAudioElement) => a.played.length && a.played.end(0))).toBeGreaterThan(.75)
  expect(await level(page)).toBeGreaterThan(20)
  await expect(orb(page)).not.toHaveAttribute('data-pulse')
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({ requests: 0, mics: 0, sinks: ['builtin'] })
  await button(page, '主输出静音切换').click()
  await expect.poll(() => level(page)).toBe(0)
  await button(page, '主输出静音切换').click()
  await expect.poll(() => level(page)).toBeGreaterThan(20)
  await button(page, '暂停').click()
  await expect.poll(() => level(page)).toBe(0)
  await expect(orb(page)).toHaveAttribute('data-listening', 'false')
})

test('内置扬声器检测区分安静、轻声、强声和断流，刷新恢复，暂停和结束释放', async ({ page }) => {
  await prepare(page)
  await openVoiceOrbSettings(page)
  expect(await page.evaluate(() => window.meterTest.requests)).toBe(0)
  await speaker(page).click()
  await expect(page.getByRole('dialog')).toContainText('已连接 · Mac mini扬声器')
  await button(page, '完成').click()
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  await expect.poll(() => level(page)).toBe(0)
  await page.evaluate(() => { window.meterTest.amplitude = 480 })
  await expect.poll(() => level(page)).toBeGreaterThan(12)
  expect(await level(page)).toBeLessThan(30)
  await page.evaluate(() => { window.meterTest.amplitude = 16000 })
  await expect.poll(() => level(page)).toBeGreaterThan(85)
  await page.evaluate(() => { window.meterTest.amplitude = -1 })
  await expect.poll(() => level(page)).toBe(0)
  await page.reload()
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({ requests: 1, active: 1, mics: 0 })
  await button(page, '开始直播').click()
  await button(page, '暂停直播').click()
  await expect.poll(() => page.evaluate(() => window.meterTest.active)).toBe(0)
  await button(page, '继续直播').click()
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  await button(page, '结束直播').click()
  await expect.poll(() => page.evaluate(() => window.meterTest.active)).toBe(0)
  await openVoiceOrbSettings(page)
  await button(page, '恢复检测').click()
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  await speaker(page).click()
  await expect.poll(() => page.evaluate(() => window.meterTest.active)).toBe(0)
  await expect(orb(page)).toHaveAttribute('data-listening', 'false')
})

test('默认输出变化时继续跟随内置扬声器，断线后恢复，权限受限时停止重连', async ({ page }) => {
  await prepare(page)
  await openVoiceOrbSettings(page)
  const dialog = page.getByRole('dialog')
  await speaker(page).click()
  await expect(dialog).toContainText('默认输出')
  await page.evaluate(() => {
    window.meterTest.isDefault = false
    window.meterTest.amplitude = 8000
  })
  await expect(dialog).toContainText('请将声音播放到此设备')
  await expect.poll(() => level(page)).toBeGreaterThan(40)
  await page.evaluate(() => { window.meterTest.disconnect = true })
  await expect.poll(() => page.evaluate(() => window.meterTest.requests)).toBe(2)
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  await expect.poll(() => level(page)).toBeGreaterThan(40)
  await page.evaluate(() => {
    window.meterTest.deny = true
    window.meterTest.disconnect = true
  })
  await expect(dialog).toContainText('允许系统音频录制', { timeout: 10000 })
  await expect(orb(page)).toHaveAttribute('data-listening', 'false')
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({ requests: 3, active: 0, mics: 0 })
})

test('内置扬声器连接没有新数据时可恢复，离开页面后取消待重连任务', async ({ page }) => {
  await page.clock.install()
  await prepare(page)
  await openVoiceOrbSettings(page)
  await speaker(page).click()
  await page.evaluate(() => { window.meterTest.amplitude = 4000 })
  await expect.poll(() => level(page)).toBeGreaterThan(30)
  await page.evaluate(() => { window.meterTest.amplitude = -1 })
  await expect.poll(() => level(page)).toBe(0)
  await page.clock.fastForward(7100)
  await expect.poll(() => page.evaluate(() => window.meterTest.requests)).toBe(2)
  await page.evaluate(() => { window.meterTest.amplitude = 4000 })
  await expect.poll(() => level(page)).toBeGreaterThan(30)
  // 在页面内紧跟断线事件离开，避免两次测试进程往返之间已经完成重连。
  await page.evaluate(() => new Promise<void>(resolve => {
    window.meterTest.disconnect = true
    const timer = window.setInterval(() => {
      if (window.meterTest.active !== 0) return
      window.clearInterval(timer)
      window.dispatchEvent(new PageTransitionEvent('pagehide'))
      resolve()
    }, 16)
  }))
  await page.clock.fastForward(10000)
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({ requests: 2, active: 0, mics: 0 })
})

test('系统音频权限受限时可重试，不会自动打开麦克风，离开页面释放检测', async ({ page }) => {
  await prepare(page)
  await page.evaluate(() => { window.meterTest.deny = true })
  await button(page, '语音球互动').dblclick()
  await speaker(page).click()
  await expect(page.getByRole('dialog')).toContainText('允许系统音频录制')
  await expect(orb(page)).toHaveAttribute('data-listening', 'false')
  await page.evaluate(() => { window.meterTest.deny = false })
  await button(page, '重新连接').click()
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({ active: 0, mics: 0 })
})

test('扬声器电平只允许来自本机工作台的专用请求', async ({ request, baseURL }) => {
  expect((await request.get(path)).status()).toBe(405)
  const headers = { origin: baseURL!, 'content-type': 'application/json' }
  expect((await request.post(path, { headers })).status()).toBe(403)
  expect((await request.post(path, { headers: { ...headers, origin: 'https://example.org', 'x-studio-output': 'built-in' } })).status()).toBe(403)
})

test('手动共享的音频优先，停止收音后恢复扬声器检测', async ({ page }) => {
  await prepare(page)
  await openVoiceOrbSettings(page)
  await speaker(page).click()
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const ctx = new AudioContext()
      const oscillator = ctx.createOscillator()
      const destination = ctx.createMediaStreamDestination()
      oscillator.connect(destination)
      oscillator.start()
      return destination.stream
    }
  })
  await button(page, '接入系统音频').click()
  await expect(orb(page)).toHaveAttribute('data-source', 'system')
  await expect.poll(() => level(page)).toBeGreaterThan(80)
  expect(await page.evaluate(() => window.meterTest.active)).toBe(0)
  await button(page, '停止系统收音').click()
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  await expect.poll(() => level(page)).toBe(0)
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({ requests: 2, active: 1, mics: 0 })
})

test('视频默认静音，开启原声后驱动球体，停止或切换后回落', async ({ page }) => {
  await prepare(page)
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 135
    const stream = canvas.captureStream(12)
    const ctx = new AudioContext()
    const target = ctx.createMediaStreamDestination()
    const tone = ctx.createOscillator()
    const gain = ctx.createGain()
    gain.gain.value = .12
    tone.connect(gain).connect(target)
    tone.start()
    stream.addTrack(target.stream.getAudioTracks()[0])
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' })
    const chunks: Blob[] = []
    const done = new Promise<void>(resolve => { recorder.onstop = () => resolve() })
    recorder.ondataavailable = e => chunks.push(e.data)
    recorder.start()
    const draw = setInterval(() => canvas.getContext('2d')!.fillRect(0, 0, 240, 135), 80)
    await new Promise(resolve => setTimeout(resolve, 950))
    clearInterval(draw)
    recorder.stop()
    await done
    stream.getTracks().forEach(t => t.stop())
    await ctx.close()
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))
  })
  await page.locator('.preview input[type=file]').setInputFiles({
    name: '带声音的视频.webm', mimeType: 'video/webm', buffer: Buffer.from(bytes),
  })
  await expect(page.locator('.stage video.active')).toBeVisible()
  await expect(orb(page)).toHaveAttribute('data-source', 'idle')
  await page.locator('.preview').hover()
  await button(page, '开启视频原声').click()
  await expect(orb(page)).toHaveAttribute('data-source', 'local')
  await expect.poll(() => level(page)).toBeGreaterThan(20)
  await button(page, '暂停视频').click()
  await expect.poll(() => level(page)).toBe(0)
  await button(page, '播放视频').click()
  await expect.poll(() => level(page)).toBeGreaterThan(20)
  await button(page, '切换到下一场景').click()
  await expect(orb(page)).toHaveAttribute('data-source', 'idle')
  await expect.poll(() => level(page)).toBe(0)
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({ mics: 0, requests: 0 })
})

test('声音来源在第二格，选择虚拟声卡后翻页、切景和刷新都跟随同一输出', async ({ page }) => {
  await page.setViewportSize({ width: 865, height: 682 })
  await prepare(page)
  const tile = button(page, '声音来源')
  await expect(page.locator('.source-grid > :nth-child(2)')).toContainText('声音来源')
  await expect(page.locator('.source-grid > :nth-child(6)')).toContainText('TTS 配置')
  await expect(tile).toContainText('自动跟随')
  await tile.press('Enter')
  const dialog = page.getByRole('dialog', { name: '声音来源' })
  const virtual = dialog.getByRole('button', { name: /BlackHole 2ch/ })
  await expect(virtual).toContainText('虚拟声卡')
  expect(await page.evaluate(() => window.meterTest.requests)).toBe(0)
  await virtual.press('Enter')
  await expect(virtual).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog).toContainText('已连接 · BlackHole 2ch')
  await expect(dialog).toContainText('暂无声音')
  await page.evaluate(() => { window.meterTest.amplitude = 8000 })
  await expect.poll(() => level(page)).toBeGreaterThan(40)
  await expect(dialog).toContainText('有声音')
  await button(page, '完成').click()
  await expect(tile).toContainText('BlackHole 2ch')
  await button(page, '下一页素材').click()
  await expect(button(page, '编辑摄像头')).toBeVisible()
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  await button(page, '切换场景').click()
  await expect(tile).toContainText('BlackHole 2ch')
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({
    active: 1, requests: 1, mics: 0, sinks: [], deviceIds: [choices[1].id],
  })
  await page.reload()
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  expect(await page.evaluate(() => window.meterTest.deviceIds)).toEqual([choices[1].id])
  await button(page, '语音球互动').dblclick()
  await expect(page.getByRole('switch', { name: '跟随所选设备' })).toBeChecked()
  await button(page, '选择声音来源').click()
  await expect(virtual).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('button', { name: /27G1/ }).click()
  await expect(dialog).toContainText('已连接 · 27G1')
  await expect.poll(() => level(page)).toBe(0)
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({
    active: 1, requests: 2, mics: 0, sinks: [], deviceIds: [choices[1].id, choices[2].id],
  })
  await dialog.getByRole('button', { name: /自动跟随/ }).click()
  await page.keyboard.press('Escape')
  await expect(tile).toContainText('自动跟随')
  await expect.poll(() => page.evaluate(() => window.meterTest.active)).toBe(0)
  await page.reload()
  await expect(tile).toContainText('自动跟随')
  expect(await page.evaluate(() => window.meterTest.requests)).toBe(0)
})

test('虚拟声卡静音、拔出或授权失败不会改用正在播放的本地声音，重新接入后可恢复', async ({ page }) => {
  await prepare(page)
  await button(page, '音频来源设置').click()
  await page.getByLabel('导入本地音乐文件').setInputFiles(signal())
  await button(page, '播放').click()
  await expect.poll(() => level(page)).toBeGreaterThan(20)
  await button(page, '完成').click()
  await button(page, '声音来源').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /BlackHole/ }).click()
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  await expect.poll(() => level(page)).toBe(0)
  await page.evaluate(() => { window.meterTest.amplitude = 15000 })
  await expect.poll(() => level(page)).toBeGreaterThan(70)
  await page.evaluate(() => { window.meterTest.devices.splice(1, 1) })
  await expect(dialog).toContainText('找不到「BlackHole 2ch」')
  await expect(orb(page)).toHaveAttribute('data-listening', 'false')
  await expect.poll(() => level(page)).toBe(0)
  await button(page, '刷新输出设备').click()
  await expect(dialog.getByRole('button', { name: /BlackHole/ })).toHaveCount(0)
  await page.evaluate(devices => {
    window.meterTest.devices = devices
    window.meterTest.deny = true
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
  }, choices)
  await expect(dialog.getByRole('button', { name: /BlackHole/ })).toHaveAttribute('aria-pressed', 'true')
  await button(page, '重新连接').click()
  await expect(dialog).toContainText('允许系统音频录制')
  await expect(orb(page)).toHaveAttribute('data-source', 'idle')
  await page.evaluate(() => { window.meterTest.deny = false })
  await button(page, '重新连接').click()
  await expect.poll(() => level(page)).toBeGreaterThan(70)
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({
    active: 1, mics: 0, requests: 3, deviceIds: Array(3).fill(choices[1].id),
  })
  await dialog.getByRole('button', { name: /自动跟随/ }).click()
  await expect(orb(page)).toHaveAttribute('data-source', 'local')
  await expect.poll(() => level(page)).toBeGreaterThan(20)
})

test('旧设备断线等待重连时切换输出，过期连接不能抢回语音球', async ({ page }) => {
  await page.clock.install()
  await prepare(page)
  await button(page, '声音来源').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /BlackHole/ }).click()
  await page.evaluate(() => { window.meterTest.amplitude = 16000 })
  await expect.poll(() => level(page)).toBeGreaterThan(70)
  // 固定时钟，让切换一定发生在断线和第一次自动重连之间。
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 300))
  await page.evaluate(() => { window.meterTest.disconnect = true })
  await page.clock.runFor(80)
  await expect(dialog).toContainText('正在连接「BlackHole 2ch」')
  await page.evaluate(() => { window.meterTest.amplitude = 0 })
  await dialog.getByRole('button', { name: /27G1/ }).press('Enter')
  await expect(dialog).toContainText('已连接 · 27G1')
  await page.clock.runFor(1700)
  await expect(dialog).toContainText('暂无声音')
  expect(await level(page)).toBe(0)
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({
    active: 1, mics: 0, sinks: [], deviceIds: [choices[1].id, choices[2].id],
  })
})

test('设备列表支持空状态、刷新、同名输出和窄屏长名称', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await prepare(page)
  await page.evaluate(() => { window.meterTest.error = true })
  await button(page, '声音来源').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('无法读取设备')
  await page.evaluate(() => { window.meterTest.error = false; window.meterTest.devices = [] })
  await button(page, '刷新输出设备').click()
  await expect(dialog).toContainText('没有检测到输出设备')
  const name = '客厅扬声器' + 'LongAudioName'.repeat(6)
  await page.evaluate(devices => { window.meterTest.devices = devices }, choices.slice(1).map(value => ({ ...value, name })))
  await button(page, '刷新输出设备').click()
  const second = dialog.getByRole('button', { name: / · 2/ })
  await second.click()
  await expect(second).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog).toContainText('已连接')
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await button(page, '完成').click()
  expect(await page.evaluate(() => window.meterTest.deviceIds)).toEqual([choices[2].id])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('固定设备后捕获窗口只取画面，手动接入共享音频后可返回指定设备', async ({ page }) => {
  await prepare(page)
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async options => {
      const canvas = document.createElement('canvas')
      const stream = canvas.captureStream(10)
      if (options?.audio) {
        const context = new AudioContext()
        const oscillator = context.createOscillator()
        const audio = context.createMediaStreamDestination()
        oscillator.connect(audio)
        oscillator.start()
        stream.addTrack(audio.stream.getAudioTracks()[0])
      }
      return stream
    }
  })
  await button(page, '声音来源').click()
  await page.getByRole('button', { name: /BlackHole 2ch/ }).click()
  await button(page, '完成').click()
  await button(page, '捕获窗口').click()
  await expect(button(page, '停止捕获')).toBeVisible()
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  await button(page, '语音球互动').dblclick()
  await button(page, '接入系统音频').click()
  await expect(orb(page)).toHaveAttribute('data-source', 'system')
  await expect.poll(() => level(page)).toBeGreaterThan(50)
  await button(page, '选择声音来源').click()
  await page.getByRole('button', { name: /BlackHole 2ch/ }).click()
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
  await expect.poll(() => level(page)).toBe(0)
  await button(page, '完成').click()
  await expect(button(page, '停止捕获')).toBeVisible()
  await button(page, '停止捕获').click()
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({
    active: 1, mics: 0, sinks: [], deviceIds: [choices[1].id, choices[1].id],
  })
})

test('设备清单只供本机专用请求读取，不接受设备名称作为输出标识', async ({ request, baseURL }) => {
  const url = '/api/audio/outputs'
  const headers = { origin: baseURL!, 'content-type': 'application/json' }
  expect((await request.get(url)).status()).toBe(405)
  expect((await request.post(url, { headers })).status()).toBe(403)
  expect((await request.post(url, { headers: { ...headers, 'x-studio-output': 'built-in' } })).status()).toBe(403)
  expect((await request.post(url, { headers: { ...headers, origin: 'https://example.org', 'x-studio-output': 'list' } })).status()).toBe(403)
  for (const id of ['list', 'BlackHole 2ch', 'default', '--probe', '0000']) {
    expect((await request.post(path, { headers: { ...headers, 'x-studio-output': id } })).status()).toBe(403)
  }
})

test('朗读评论时切换语音球来源不改变转发，其他输出静音时不跟随虚拟混音', async ({ page }) => {
  // 所有接口在本测试页内模拟，即使模拟失效也禁止请求真实评论、合成或声卡。
  await page.route('**/api/**', r => r.abort())
  await mockMicrophone(page)
  await page.route('**/api/tts/synthesize', r => r.fulfill({ body: signal().buffer, contentType: 'audio/wav' }))
  await prepare(page, true)
  await connect(page)
  await emit(page, status('online'))
  await button(page, '开启评论朗读').click()
  await expect(page.locator('.speech-tile')).toContainText('等评论')
  await emit(page, comment('1'))
  await expect(page.locator('.speech-tile')).toContainText('朗读中')
  await expect(orb(page)).toHaveAttribute('data-source', 'virtual')
  await expect.poll(() => level(page)).toBeGreaterThan(5)
  await button(page, '声音来源').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /27G1/ }).click()
  await expect(dialog).toContainText('已连接 · 27G1')
  await expect.poll(() => level(page)).toBe(0)
  await dialog.getByRole('button', { name: /BlackHole/ }).click()
  await expect(dialog).toContainText('已连接 · BlackHole 2ch')
  await page.evaluate(() => { window.meterTest.amplitude = 8000 })
  await expect.poll(() => level(page)).toBeGreaterThan(40)
  await button(page, '完成').click()
  await page.evaluate(() => window.mixTest.message({ type: 'done', id: 1 }))
  await emit(page, comment('2'))
  await expect.poll(() => page.evaluate(() => window.mixTest.commands.filter(c => c.action === 'play').length)).toBe(2)
  expect(await page.evaluate(() => window.mixTest)).toMatchObject({ open: 1, active: 1, browserMic: 0, plays: 0 })
  expect(await page.evaluate(() => window.meterTest)).toMatchObject({ active: 1, mics: 0, sinks: [] })
  await button(page, '关闭评论朗读').click()
  await expect.poll(() => page.evaluate(() => window.mixTest.active)).toBe(0)
  await expect(orb(page)).toHaveAttribute('data-source', 'speaker')
})
