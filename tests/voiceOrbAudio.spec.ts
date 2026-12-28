import { expect, test, type Page } from '@playwright/test'
import { openVoiceOrbSettings } from './helpers'
import { signal } from './liveFixtures'

const path = '/api/audio/speaker-levels'
const orb = (page: Page) => page.locator('.voice-orb-canvas')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const speaker = (page: Page) => page.getByRole('switch', { name: '跟随内置扬声器' })
const level = async (page: Page) => Number(await orb(page).getAttribute('data-level'))

declare global {
  interface Window {
    meterTest: {
      active: number; requests: number; amplitude: number; deny: boolean; mics: number; sinks: string[]
      isDefault: boolean; disconnect: boolean
    }
  }
}

// 模拟系统接口，不在自动化测试时申请电脑声音权限。模拟数据经过真实的流式解析和渲染。
async function prepare(page: Page) {
  await page.addInitScript(endpoint => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel' })
    const t: Window['meterTest'] = window.meterTest = {
      active: 0, requests: 0, amplitude: 0, deny: false, mics: 0, sinks: [],
      isDefault: true, disconnect: false,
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
      if (url !== endpoint) return fetch(url, init)
      t.requests++
      let cleanup: (() => void) | undefined
      const data = new ReadableStream({
        cancel() { cleanup?.() },
        start(controller) {
          const enc = new TextEncoder()
          if (t.deny) {
            controller.enqueue(enc.encode('{"error":"permission"}\n'))
            controller.close()
            return
          }
          t.active++
          let isDefault = t.isDefault
          const device = () => enc.encode(JSON.stringify({ speaker: 'Mac mini扬声器', isDefault }) + '\n')
          const meta = device()
          controller.enqueue(meta.slice(0, 22))
          controller.enqueue(meta.slice(22))
          function close() {
            cleanup?.()
            controller.close()
          }
          const timer = setInterval(() => {
            if (t.disconnect) {
              t.disconnect = false
              return close()
            }
            if (t.isDefault !== isDefault) {
              isDefault = t.isDefault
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
  }, path)
  await page.goto('/')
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
