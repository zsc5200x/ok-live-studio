import { test, expect, type Page } from '@playwright/test'
import { mockMicrophone } from './microphoneFixtures'
import { button } from './liveFixtures'

const wave = (page: Page) => page.locator('.wave-canvas')
const source = (page: Page) => page.locator('.visualizer')
const level = async (page: Page) => Number(await wave(page).getAttribute('data-level'))
const mixer = async (page: Page) => {
  await button(page, '麦克风配置').click()
  await page.getByRole('switch', { name: '真人麦克风', exact: true }).click()
  await button(page, '完成').click()
}
const setPeak = (page: Page, peak: number) => page.evaluate(n => { window.mixTest.mic = n }, peak)
const idle = async (page: Page) => expect(wave(page)).toHaveAttribute('data-level', '0')
const pixels = (page: Page) => wave(page).evaluate((canvas: HTMLCanvasElement) => {
  const values = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
  let sum = 0
  for (let i = 3; i < values.length; i += 4) sum += values[i]
  return sum
})

async function setup(page: Page) {
  await mockMicrophone(page)
  await page.route('**/api/tts/status', r => r.fulfill({ json: { local: true, cloud: 'none' } }))
  await page.route('**/api/tts/synthesize', r => r.abort())
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await idle(page)
}

test('只跟随混音器真人麦，忽略朗读和混音，轻声、强声与静音分别响应', async ({ page }) => {
  await setup(page)
  const still = await pixels(page)
  expect(still).toBeGreaterThan(0)
  await page.evaluate(() => { window.mixTest.mic = 0; window.mixTest.voice = 24000 })
  await button(page, '麦克风配置').click()
  await page.getByRole('switch', { name: '转发评论朗读' }).click()
  await expect(page.getByRole('switch', { name: '转发评论朗读' })).toBeChecked()
  await button(page, '完成').click()
  await expect(source(page)).toHaveAttribute('data-source', 'idle')
  await idle(page)
  await mixer(page)
  await expect(source(page)).toHaveAttribute('data-source', 'mixer')
  await expect(page.locator('.mix-live')).toHaveText('人声 + 评论')
  await idle(page)
  expect(Math.abs((await pixels(page)) / still - 1)).toBeLessThan(.08)
  await setPeak(page, 600)
  await expect.poll(() => level(page)).toBeGreaterThan(10)
  expect(await level(page)).toBeLessThan(25)
  await setPeak(page, 15000)
  await expect.poll(() => level(page)).toBeGreaterThan(88)
  const loud = await pixels(page)
  expect(loud).toBeGreaterThan(still)
  await expect.poll(() => pixels(page)).not.toBe(loud)
  await button(page, '麦克风静音').click()
  await idle(page)
  await expect(page.locator('.wave-listen-btn')).toHaveText('已静音')
  await button(page, '麦克风取消静音').click()
  await expect.poll(() => level(page)).toBeGreaterThan(80)
  await button(page, '暂停麦克风律动').click()
  await idle(page)
  await expect(page.locator('.mix-live')).toHaveText('人声 + 评论')
  await button(page, '恢复麦克风律动').click()
  await expect.poll(() => level(page)).toBeGreaterThan(80)
  const mix = await page.evaluate(() => window.mixTest)
  expect(mix).toMatchObject({ browserMic: 0, open: 1, active: 1, plays: 0 })
  expect(mix.commands.filter(c => c.action === 'mic')).toHaveLength(1)
  await mixer(page)
  await expect(page.locator('.mix-live')).toHaveText('评论转发中')
  await idle(page)
  expect(Math.abs((await pixels(page)) / still - 1)).toBeLessThan(.08)
})

test('短暂断流后粒子回落，恢复电平无需重连，长时间中断则释放混音器', async ({ page }) => {
  // 分开验证 400 毫秒的画面衰减与 5 秒的混音服务超时，避免受测试机器调度影响。
  await page.clock.install({ time: new Date('2026-01-01T11:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T11:01:00Z'))
  await setup(page)
  const still = await pixels(page)
  await setPeak(page, 15000)
  await mixer(page)
  await expect(source(page)).toHaveAttribute('data-source', 'mixer')
  await page.clock.runFor(280)
  expect(await level(page)).toBeGreaterThan(80)
  await page.evaluate(() => { window.mixTest.freezeLevels = true })
  await page.clock.runFor(240)
  expect(await level(page)).toBeGreaterThan(80)
  await page.clock.runFor(1000)
  await idle(page)
  const settled = await pixels(page)
  expect(Math.abs(settled / still - 1)).toBeLessThan(.08)
  await page.clock.runFor(160)
  expect(await pixels(page)).toBe(settled)
  await page.evaluate(() => { window.mixTest.freezeLevels = false })
  await page.clock.runFor(280)
  expect(await level(page)).toBeGreaterThan(80)
  expect(await page.evaluate(() => window.mixTest)).toMatchObject({ open: 1, active: 1, browserMic: 0 })
  await page.evaluate(() => { window.mixTest.freezeLevels = true })
  await page.clock.fastForward(6500)
  await expect(source(page)).toHaveAttribute('data-source', 'idle')
  expect(await page.evaluate(() => window.mixTest.active)).toBe(0)
  await idle(page)
})

declare global {
  interface Window {
    particleTest: {
      devices: [string, string][]
      ids: string[]
      tracks: MediaStreamTrack[]
      reject: boolean
      hold: boolean
      release?: () => void
      hidden: boolean
      override?: string
      gain?: GainNode
    }
  }
}

// 只把合成信号送进音频分析器。浏览器测试和本机桥均已拦截，绝不访问真实输入。
async function browserInputs(page: Page) {
  await page.evaluate(() => {
    const t: Window['particleTest'] = window.particleTest = {
      devices: [['default', '默认 - BlackHole 2ch'], ['bh', 'BlackHole 2ch'], ['loop', 'Loopback Audio'],
        ['usb', 'USBAudio1.0'], ['other', '内置麦克风']],
      ids: [], tracks: [], reject: false, hold: false, hidden: false,
    }
    const context = new AudioContext()
    const signal = context.createOscillator()
    const gain = t.gain = context.createGain()
    signal.connect(gain)
    signal.start()
    navigator.mediaDevices.enumerateDevices = async () => (t.hidden ? [['','']] : t.devices)
      .map(([deviceId, label]) => ({ deviceId, label, kind: 'audioinput' }) as MediaDeviceInfo)
    navigator.mediaDevices.getUserMedia = async options => {
      const constraints = options?.audio as MediaTrackConstraints
      const requested = (constraints?.deviceId as { exact?: string })?.exact
      t.ids.push(requested ?? 'default')
      if (t.reject) throw new DOMException('拒绝', 'NotAllowedError')
      t.hidden = false
      const id = t.override || requested || 'default'
      const dest = context.createMediaStreamDestination()
      gain.connect(dest)
      const [track] = dest.stream.getAudioTracks()
      t.tracks.push(track)
      Object.defineProperty(track, 'label', { value: t.devices.find(d => d[0] === id)?.[1] ?? '' })
      track.getSettings = () => ({ deviceId: id })
      if (t.hold) await new Promise<void>(ok => { t.release = ok })
      return dest.stream
    }
  })
}
const states = (page: Page) => page.evaluate(() => window.particleTest.tracks.map(t => t.readyState))
const requests = (page: Page) => page.evaluate(() => window.particleTest.ids)

test('单独收音滤掉微弱底噪，调节灵敏度可实时预览，混音器静音时不申请新音轨', async ({ page }) => {
  await setup(page)
  await browserInputs(page)
  const amplitude = (value: number) => page.evaluate(n => { window.particleTest.gain!.gain.value = n }, value)
  await amplitude(.00017)
  await button(page, '麦克风静音').click()
  await button(page, '开启麦克风收音').click()
  await expect(page.getByRole('status')).toContainText('麦克风音量')
  expect(await requests(page)).toEqual([])
  await button(page, '麦克风取消静音').click()
  await button(page, '点击接入真人麦克风').click()
  await expect(source(page)).toHaveAttribute('data-source', 'local')
  await amplitude(.014)
  await expect.poll(() => level(page)).toBeGreaterThan(25)
  await button(page, '声波设置').click()
  const gain = page.getByLabel('起伏灵敏度')
  await gain.press('Home')
  await expect.poll(() => level(page)).toBeGreaterThan(5)
  await expect.poll(() => level(page)).toBeLessThan(17)
  await gain.press('End')
  await expect.poll(() => level(page)).toBeGreaterThan(42)
  await amplitude(.00017)
  await idle(page)
  await button(page, '完成').click()
  await button(page, '麦克风静音').click()
  expect(await page.evaluate(() => window.particleTest.tracks[0].enabled)).toBe(false)
  await amplitude(.06)
  await idle(page)
  await button(page, '麦克风取消静音').click()
  await expect.poll(() => level(page)).toBeGreaterThan(60)
  await button(page, '停止麦克风收音').click()
  expect(await states(page)).toEqual(['ended'])
  expect(await requests(page)).toEqual(['usb'])
})

test('单独收音优先真麦，可以换麦，切换样式和灵敏度无需重开，混音器接管后释放单独的音轨', async ({ page }) => {
  await setup(page)
  await browserInputs(page)
  await button(page, '声波设置').click()
  const select = page.getByLabel('选择音频输入设备')
  await expect(select.locator('option')).toHaveText(['USBAudio1.0', '内置麦克风'])
  expect(await requests(page)).toEqual([])
  await page.getByRole('dialog').getByRole('button', { name: '开启麦克风收音' }).click()
  await expect.poll(() => level(page)).toBeGreaterThan(70)
  await select.selectOption('other')
  await expect.poll(() => states(page)).toEqual(['ended', 'live'])
  await page.getByLabel('起伏灵敏度').press('Home')
  await button(page, '镜像点阵').click()
  await button(page, '完成').click()
  await expect(source(page)).toHaveAttribute('data-source', 'local')
  await expect(page.locator('.wave-card')).toHaveText('')
  await expect.poll(() => level(page)).toBeGreaterThan(70)
  await button(page, '切换声波样式').press('Enter')
  await button(page, '声波设置').click()
  await expect(button(page, '双重流光')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('起伏灵敏度')).toHaveValue('50')
  await button(page, '完成').click()
  expect(await requests(page)).toEqual(['usb', 'other'])
  expect(await page.evaluate(() => window.mixTest)).toMatchObject({ open: 0, active: 0, plays: 0 })
  await mixer(page)
  await expect(source(page)).toHaveAttribute('data-source', 'mixer')
  expect(await states(page)).toEqual(['ended', 'ended'])
  await button(page, '停止全部转发').click()
  await idle(page)
  expect(await requests(page)).toEqual(['usb', 'other'])
  await page.reload()
  await button(page, '声波设置').click()
  await expect(button(page, '双重流光')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('起伏灵敏度')).toHaveValue('50')
  expect(await page.evaluate(() => window.mixTest.browserMic)).toBe(0)
})

test('权限前名称隐藏，授权后锁定具体实体设备，虚拟输入立即释放', async ({ page }) => {
  await setup(page)
  await browserInputs(page)
  await page.evaluate(() => { window.particleTest.hidden = true })
  await button(page, '点击接入真人麦克风').click()
  await expect.poll(() => states(page)).toEqual(['ended', 'live'])
  expect(await requests(page)).toEqual(['default', 'usb'])
  await expect.poll(() => level(page)).toBeGreaterThan(70)
  await button(page, '停止麦克风收音').click()
  await page.evaluate(() => {
    window.particleTest.hidden = true
    window.particleTest.devices[0][1] = '默认 - USBAudio1.0'
  })
  await button(page, '开启麦克风收音').click()
  await expect(source(page)).toHaveAttribute('data-source', 'local')
  expect(await requests(page)).toEqual(['default', 'usb', 'default', 'usb'])
  await button(page, '停止麦克风收音').click()
  await page.evaluate(() => { window.particleTest.override = 'bh' })
  await button(page, '开启麦克风收音').click()
  await expect(page.getByRole('status')).toContainText('未找到实体麦克风')
  await idle(page)
  expect(await states(page)).toEqual(Array(5).fill('ended'))
  await page.evaluate(() => { window.particleTest.devices = window.particleTest.devices.slice(1, 3) })
  await button(page, '开启麦克风收音').click()
  await expect(button(page, '开启麦克风收音')).toBeEnabled()
  expect(await requests(page)).toEqual(['default', 'usb', 'default', 'usb', 'usb'])
  await idle(page)
})

test('拒绝权限、延迟授权后取消、设备断开、暂停、结束与离开页面都不会残留音轨', async ({ page }) => {
  await setup(page)
  await browserInputs(page)
  const start = () => button(page, '开启麦克风收音').click()
  await page.evaluate(() => { window.particleTest.reject = true })
  await start()
  await expect(page.getByRole('alert')).toContainText('麦克风权限')
  await idle(page)
  await button(page, '完成').click()
  await page.evaluate(() => { window.particleTest.reject = false; window.particleTest.hold = true })
  await start()
  await expect.poll(() => states(page)).toEqual(['live'])
  await button(page, '取消麦克风收音').click()
  await page.evaluate(() => { window.particleTest.release!(); window.particleTest.hold = false })
  await expect.poll(() => states(page)).toEqual(['ended'])
  await start()
  await expect.poll(() => level(page)).toBeGreaterThan(70)
  await page.evaluate(() => window.particleTest.tracks[1].dispatchEvent(new Event('ended')))
  await expect(page.getByRole('status')).toHaveText('麦克风已断开')
  await idle(page)
  await start()
  await button(page, '开始直播').click()
  await button(page, '暂停直播').click()
  await idle(page)
  expect(await page.evaluate(() => window.particleTest.tracks[2].enabled)).toBe(false)
  await button(page, '继续直播').click()
  await expect.poll(() => level(page)).toBeGreaterThan(70)
  await button(page, '结束直播').click()
  await expect.poll(() => states(page)).toEqual(['ended', 'ended', 'ended'])
  await start()
  await expect.poll(() => level(page)).toBeGreaterThan(70)
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
  await expect.poll(() => states(page)).toEqual(['ended', 'ended', 'ended', 'ended'])
})

test('语音球接入实体麦克风时复用分析器，接入虚拟设备时不跟随', async ({ page }) => {
  await setup(page)
  await browserInputs(page)
  const orb = button(page, '语音球互动')
  await page.evaluate(() => { window.particleTest.override = 'usb' })
  await orb.dblclick()
  await button(page, '开启麦克风驱动').click()
  await button(page, '完成').click()
  await expect(source(page)).toHaveAttribute('data-source', 'shared')
  await expect.poll(() => level(page)).toBeGreaterThan(70)
  await button(page, '暂停麦克风律动').click()
  await idle(page)
  expect(await states(page)).toEqual(['live'])
  await orb.dblclick()
  await button(page, '停止麦克风收音').click()
  await page.evaluate(() => { window.particleTest.override = 'bh' })
  await button(page, '开启麦克风驱动').click()
  await button(page, '完成').click()
  await expect(page.locator('.voice-orb-canvas')).toHaveAttribute('data-source', 'mic')
  await expect(source(page)).toHaveAttribute('data-source', 'idle')
  await idle(page)
  expect(await requests(page)).toHaveLength(2)
})

test('手机上减少动态效果时电平可读，静音不跳动，恢复动效后视觉随真人麦变化', async ({ page }) => {
  await setup(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mixer(page)
  await wave(page).scrollIntoViewIfNeeded()
  await setPeak(page, 17000)
  await expect.poll(() => level(page)).toBe(100)
  const reduced = await pixels(page)
  await page.waitForTimeout(200)
  expect(await pixels(page)).toBe(reduced)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect.poll(() => pixels(page)).not.toBe(reduced)
  await setPeak(page, 0)
  await idle(page)
  const still = await pixels(page)
  await page.waitForTimeout(250)
  expect(await pixels(page)).toBe(still)
})
