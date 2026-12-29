import { test, expect } from '@playwright/test'
import { setup, emit, status, comment, connect, button, signal } from './liveFixtures'
import { micEndpoint } from '../src/core/microphoneTypes'

// 仅经操作者确认后手动运行。隔离的接收页只允许打开唯一匹配的 BlackHole 输入。
// 普通回归不访问任何真实麦克风，也不向实体或虚拟设备写入测试信号。
if (process.env.STUDIO_CHECK_BLACKHOLE === '1') test('单次短测试音经评论链路到达 BlackHole 2ch 输入端', async ({ browser, page, baseURL }) => {
  const origin = new URL(baseURL!).origin
  expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
  const probe = await browser.newContext()
  try {
    await probe.grantPermissions(['microphone'], { origin })
    await probe.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<title>BlackHole 电平</title>' }))
    const receiver = await probe.newPage()
    await receiver.goto(origin + '/level')
    const meter = await receiver.evaluateHandle(async () => {
      const matches = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' &&
        !['default', 'communications', ''].includes(d.deviceId) && /^BlackHole 2ch(?: \(Virtual\))?$/.test(d.label))
      if (matches.length !== 1) throw Error('无法唯一确定 BlackHole 2ch，不申请任何输入流')
      const [device] = matches
      const stream = await navigator.mediaDevices.getUserMedia({ video: false, audio: {
        deviceId: { exact: device.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false,
      } })
      const [track] = stream.getAudioTracks()
      if (track.getSettings().deviceId !== device.deviceId || track.label !== device.label) {
        stream.getTracks().forEach(t => t.stop())
        throw Error('未选中指定虚拟设备')
      }
      const ctx = new AudioContext()
      const analyser = ctx.createAnalyser()
      ctx.createMediaStreamSource(stream).connect(analyser)
      analyser.fftSize = 2048
      await ctx.resume()
      const data = new Float32Array(analyser.fftSize)
      let peak = 0, tone = 0, frames = 0
      const timer = window.setInterval(() => {
        if (track.readyState !== 'live' || ctx.state !== 'running') return
        analyser.getFloatTimeDomainData(data)
        let sum = 0, x = 0, y = 0
        for (let i = 0; i < data.length; i++) {
          const phase = 2 * Math.PI * i * 440 / ctx.sampleRate
          sum += data[i] ** 2
          x += Math.cos(phase) * data[i]
          y += Math.sin(phase) * data[i]
        }
        peak = Math.max(peak, Math.sqrt(sum / data.length))
        tone = Math.max(tone, 2 * Math.hypot(x, y) / data.length)
        frames++
      }, 20)
      return {
        read() {
          const result = { peak, tone, frames }
          peak = tone = frames = 0
          return result
        },
        close() { clearInterval(timer); track.stop(); return ctx.close() },
      }
    })
    const read = () => meter.evaluate(p => p.read())
    await receiver.waitForTimeout(500)
    const before = await read()
    expect(before.frames).toBeGreaterThan(5)
    expect(before.peak, '已有其他声音进入 BlackHole，未发送测试信号').toBeLessThan(.002)
    const tone = signal().buffer.subarray(0, 44 + 48000)
    tone.writeUInt32LE(tone.length - 8, 4)
    tone.writeUInt32LE(tone.length - 44, 40)
    let plays = 0
    await page.route('**/api/tts/synthesize', route => route.fulfill({ contentType: 'audio/wav', body: tone }))
    await page.route('**' + micEndpoint + 'control', route => {
      const cmd = route.request().postDataJSON()
      if (cmd.action === 'mic' || (cmd.action === 'play' && ++plays > 1)) return route.abort()
      return route.continue()
    })
    await page.addInitScript(() => {
      HTMLAudioElement.prototype.play = async () => {
        document.documentElement.dataset.localPlayback = 'attempted'
        throw Error('测试禁止本地播放')
      }
    })
    await setup(page)
    await connect(page)
    await emit(page, status('online'))
    await button(page, '麦克风配置').click()
    await expect(page.getByLabel('虚拟麦克风输出')).toContainText('BlackHole 2ch')
    await page.getByRole('switch', { name: '转发评论朗读' }).click()
    await expect(page.getByRole('switch', { name: '转发评论朗读' })).toBeChecked({ timeout: 12000 })
    await expect(page.getByLabel('开麦方式')).toHaveValue('local')
    await expect(page.locator('.visualizer')).toHaveAttribute('data-source', 'idle')
    await expect(page.getByRole('switch', { name: '本机监听评论' })).toHaveCount(0)
    const baseline = await read()
    expect(baseline.peak).toBeLessThan(.002)
    await emit(page, comment('1', '仅测试音'))
    await expect.poll(() => plays).toBe(1)
    await expect(page.locator('.speech-tile')).toContainText('等评论', { timeout: 10000 })
    await receiver.waitForTimeout(300)
    const during = await read()
    await page.getByRole('dialog').getByRole('button', { name: '停止全部转发' }).click()
    await receiver.waitForTimeout(550)
    const after = await read()
    await meter.evaluate(p => p.close())
    console.log('BlackHole 2ch 测试前、测试中、停止后', JSON.stringify({ before, during, after }))
    expect(during.peak).toBeGreaterThan(.01)
    expect(during.tone).toBeGreaterThan(.02)
    expect(after.frames).toBeGreaterThan(5)
    expect(after.peak).toBeLessThan(.002)
    expect(plays).toBe(1)
    expect(await page.locator('html').getAttribute('data-local-playback')).toBeNull()
  } finally {
    await page.close()
    await probe.clearPermissions()
    await probe.close()
  }
})
