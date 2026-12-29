import { manualMode } from './microphoneFixtures'
import { test, expect, type Page } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { selectScene } from './helpers'

type Choice = 'both' | 'silent' | 'cancel' | 'deny' | 'later' | 'audio'
type Probe = {
  choice: Choice
  streams: MediaStream[]
  requests: DisplayMediaStreamOptions[]
  micCount: number
  draw: (color: string) => void
  gain?: GainNode
  finish?: () => void
}
declare global {
  interface Window { probe: Probe }
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const video = (page: Page) => page.locator('.stage video.active')
const choose = (page: Page, value: Choice) => page.evaluate(v => { window.probe.choice = v }, value)
const tracks = (page: Page, index: number) => page.evaluate(i =>
  window.probe.streams[i].getTracks().map(t => t.kind + '-' + t.readyState).sort(), index)

// 只替换权限选择器，后面使用浏览器真实的 MediaStream、Web Audio、视频解码和录制。
async function installPicker(page: Page) {
  await page.addInitScript(() => {
    const probe: Probe = window.probe = { choice: 'both', streams: [], requests: [], micCount: 0, draw: () => {} }
    function makeStream(choice: Choice) {
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 360
      const ctx = canvas.getContext('2d')!
      const stream = choice === 'audio' ? new MediaStream() : canvas.captureStream(25)
      if (choice !== 'audio') probe.draw = color => {
        ctx.fillStyle = color
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ;(stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack)?.requestFrame()
      }
      if (choice !== 'audio') probe.draw('#de1332')
      if (choice !== 'silent') {
        const ac = new AudioContext()
        const gain = probe.gain = ac.createGain()
        const oscillator = ac.createOscillator()
        oscillator.frequency.value = 520
        const audio = ac.createMediaStreamDestination()
        oscillator.connect(gain).connect(audio)
        gain.gain.value = .55
        oscillator.start()
        stream.addTrack(audio.stream.getAudioTracks()[0])
      }
      probe.streams.push(stream)
      return stream
    }
    navigator.mediaDevices.getDisplayMedia = async options => {
      probe.requests.push(options ?? {})
      const { choice } = probe
      if (choice === 'cancel') throw new DOMException('取消', 'AbortError')
      if (choice === 'deny') throw new DOMException('拒绝', 'NotAllowedError')
      const stream = makeStream(choice)
      if (choice === 'later') await new Promise<void>(done => { probe.finish = done })
      return stream
    }
    navigator.mediaDevices.enumerateDevices = async () => []
    navigator.mediaDevices.getUserMedia = async () => {
      probe.micCount++
      return makeStream('audio')
    }
  })
}

function previewColor(page: Page, selector = '.stage video.active') {
  return page.locator(selector).evaluate((element: HTMLVideoElement) => {
    if (!element.videoWidth || element.readyState < 2) return 'empty'
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(element, 0, 0, 1, 1)
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
    return r > 160 && g < 70 ? 'red' : b > 160 && r < 70 ? 'blue' : 'other'
  })
}
const orb = (page: Page) => page.locator('.voice-orb-canvas')
const orbLevel = async (page: Page) => Number(await orb(page).getAttribute('data-level'))
const wave = (page: Page) => page.locator('.wave-canvas')
async function systemSound(page: Page, action: '接入系统音频' | '停止系统收音') {
  await button(page, '语音球互动').dblclick()
  await button(page, action).click()
  await button(page, '完成').click()
}

test.beforeEach(async ({ page }) => { await manualMode(page); await installPicker(page) })

test('只有桌面捕获卡片提供窗口操作，锁定和取消不会改变场景', async ({ page }) => {
  await page.setViewportSize({ width: 1725, height: 1223 })
  await page.goto('/')
  const tile = page.locator('.source-tile.desktop')
  const original = () => page.evaluate(() => JSON.parse(localStorage.getItem('ok-live-studio.preferences.v1')!).scenes)
  const before = await original()
  const start = tile.getByRole('button', { name: '捕获窗口', exact: true })
  await expect(start).toHaveText('捕获窗口')
  await expect(page.locator('.preview .capture-actions, .sources .module-heading [aria-label*="捕获"]')).toHaveCount(0)
  await button(page, '锁定桌面捕获').click()
  await start.click()
  await expect(page.getByRole('status')).toHaveText('请先解锁桌面捕获')
  expect(await page.evaluate(() => window.probe.requests.length)).toBe(0)
  await button(page, '解锁桌面捕获').click()
  await choose(page, 'cancel')
  await start.click()
  await expect(start).toBeEnabled()
  await expect(page.locator('.stage img.active')).toHaveAttribute('src', /anchor.webp/)
  await choose(page, 'silent')
  await start.press('Enter')
  await expect.poll(() => previewColor(page)).toBe('red')
  await expect(page.locator('.preview, .sources .module-heading').getByRole('button', { name: /捕获|更换窗口/ })).toHaveCount(0)
  await expect(tile).toHaveClass(/current/)
  await tile.getByRole('button', { name: '更换窗口' }).click()
  expect(await tracks(page, 0)).toEqual(['video-ended'])
  await tile.getByRole('button', { name: '停止捕获' }).click()
  expect(await tracks(page, 1)).toEqual(['video-ended'])
  await expect(start).toBeVisible()
  await expect(page.locator('.stage img.active')).toHaveAttribute('src', /anchor.webp/)
  expect(await original()).toEqual(before)
})

test('自定义桌面来源的更换和停止留在原卡片，翻页后仍能控制', async ({ page }) => {
  await page.goto('/')
  await button(page, '添加素材来源').click()
  const editor = page.getByRole('dialog')
  await editor.getByRole('button', { name: '桌面捕获', exact: true }).click()
  await editor.getByLabel('素材名称').fill('课件')
  await editor.getByRole('switch', { name: '启用素材' }).click()
  await button(page, '添加素材').click()
  const custom = button(page, '捕获窗口 · 课件')
  await expect(custom).toHaveText('课件')
  await custom.click()
  await expect.poll(() => previewColor(page)).toBe('red')
  await button(page, '上一页素材').click()
  await expect(button(page, '编辑桌面捕获')).toBeVisible()
  await expect(page.locator('.sources .capture-window, .sources .stop-window')).toHaveCount(0)
  await button(page, '下一页素材').click()
  await choose(page, 'later')
  await button(page, '更换窗口').click()
  await expect(button(page, '更换窗口')).toHaveText('选择中')
  await button(page, '停止捕获').click()
  await page.evaluate(() => window.probe.finish!())
  await expect.poll(() => tracks(page, 1)).toEqual(['audio-ended', 'video-ended'])
  expect(await tracks(page, 0)).toEqual(['audio-ended', 'video-ended'])
  await expect(custom).toHaveText('课件')
  await expect(page.locator('.stage img.active')).toHaveAttribute('src', /anchor.webp/)
  await button(page, '修改课件').click()
  await expect(editor.getByLabel('素材名称')).toHaveValue('课件')
  await button(page, '取消').click()
})

test('窗口共享声音驱动语音球，真人麦粒子保持静止，停止收音不影响画面', async ({ page }) => {
  await page.setViewportSize({ width: 1725, height: 1223 })
  await page.goto('/')
  await selectScene(page, '游戏画面')
  await expect.poll(() => orbLevel(page)).toBe(0)
  expect(await page.evaluate(() => [window.probe.micCount, window.probe.requests.length])).toEqual([0, 0])
  await button(page, '捕获窗口').click()
  await expect(page.getByRole('status')).toHaveText('已捕获窗口和共享音频')
  await expect.poll(() => previewColor(page)).toBe('red')
  await expect(video(page)).toHaveCSS('object-fit', 'contain')
  expect(await video(page).evaluate((el: HTMLVideoElement) =>
    [el.muted, (el.srcObject as MediaStream).getAudioTracks().length])).toEqual([true, 0])
  await page.evaluate(() => window.probe.draw('#1244ef'))
  await expect.poll(() => previewColor(page)).toBe('blue')
  await expect.poll(() => orbLevel(page)).toBeGreaterThan(35)
  await expect(page.locator('.wave-card')).toHaveText('')
  await expect(wave(page)).toHaveAttribute('data-level', '0')
  await expect(button(page, '点击接入真人麦克风')).toBeVisible()
  expect(await page.evaluate(() => window.probe.requests)).toMatchObject([{
    audio: true, video: { displaySurface: 'window' }, systemAudio: 'include', selfBrowserSurface: 'exclude',
  }])
  await page.evaluate(() => { window.probe.gain!.gain.value = 0 })
  await expect.poll(() => orbLevel(page)).toBe(0)
  await page.evaluate(() => { window.probe.gain!.gain.value = .5 })
  await expect.poll(() => orbLevel(page)).toBeGreaterThan(35)
  await page.locator('.preview').hover()
  await button(page, '填满画面').click()
  await expect(video(page)).toHaveCSS('object-fit', 'cover')
  await button(page, '水平镜像').click()
  await expect(video(page)).toHaveAttribute('data-mirror', 'true')
  await systemSound(page, '停止系统收音')
  expect(await tracks(page, 0)).toEqual(['audio-ended', 'video-live'])
  await expect.poll(() => previewColor(page)).toBe('blue')
  await button(page, '停止捕获').click()
  expect(await tracks(page, 0)).toEqual(['audio-ended', 'video-ended'])
  await expect(page.locator('.stage img.active')).toHaveAttribute('src', /racing.webp/)
})

test('声音单独接入时丢弃画面，跨场景保留收音，麦克风需要主动开启', async ({ page }) => {
  await page.goto('/')
  await systemSound(page, '接入系统音频')
  await expect.poll(() => orbLevel(page)).toBeGreaterThan(35)
  expect(await tracks(page, 0)).toEqual(['audio-live', 'video-ended'])
  await expect(page.locator('.stage img.active')).toBeVisible()
  await choose(page, 'silent')
  await button(page, '捕获窗口').click()
  await expect.poll(() => previewColor(page)).toBe('red')
  expect(await page.evaluate(() => window.probe.requests[1].audio)).toBe(false)
  await selectScene(page, '虚拟主播')
  expect(await tracks(page, 1)).toEqual(['video-ended'])
  expect(await tracks(page, 0)).toEqual(['audio-live', 'video-ended'])
  await button(page, '声波设置').click()
  expect(await page.evaluate(() => window.probe.micCount)).toBe(0)
  await expect(wave(page)).toHaveAttribute('data-level', '0')
  await page.getByRole('dialog').getByRole('button', { name: '开启麦克风收音' }).click()
  await button(page, '完成').click()
  expect(await page.evaluate(() => window.probe.micCount)).toBe(1)
  await expect.poll(async () => Number(await wave(page).getAttribute('data-level'))).toBeGreaterThan(35)
  await expect(orb(page)).toHaveAttribute('data-source', 'system')
  expect(await tracks(page, 0)).toEqual(['audio-live', 'video-ended'])
  await button(page, '停止麦克风收音').click()
  expect(await tracks(page, 2)).toEqual(['audio-ended'])
  await expect.poll(() => orbLevel(page)).toBeGreaterThan(35)
  await systemSound(page, '停止系统收音')
  expect(await tracks(page, 0)).toEqual(['audio-ended', 'video-ended'])
})

test('共享无音轨时正常预览，取消更换与拒绝授权保留原画面，结束共享恢复场景', async ({ page }) => {
  await page.goto('/')
  await choose(page, 'silent')
  await button(page, '捕获窗口').click()
  await expect.poll(() => previewColor(page)).toBe('red')
  await expect(page.getByRole('status')).toContainText('勾选共享音频')
  await systemSound(page, '接入系统音频')
  expect(await tracks(page, 1)).toEqual(['video-ended'])
  expect(await page.evaluate(() => window.probe.micCount)).toBe(0)
  await page.evaluate(() => window.probe.draw('#1244ef'))
  for (const value of ['cancel', 'deny', 'audio'] as const) {
    await choose(page, value)
    await button(page, '更换窗口').click()
    await expect(button(page, '更换窗口')).toBeEnabled()
    expect(await tracks(page, 0)).toEqual(['video-live'])
    await expect.poll(() => previewColor(page)).toBe('red')
  }
  expect(await tracks(page, 2)).toEqual(['audio-ended'])
  await choose(page, 'both')
  await button(page, '更换窗口').click()
  await expect(orb(page)).toHaveAttribute('data-source', 'window')
  expect(await tracks(page, 0)).toEqual(['video-ended'])
  await page.evaluate(() => window.probe.streams[3].getVideoTracks()[0].dispatchEvent(new Event('ended')))
  await expect(page.locator('.stage img.active')).toHaveAttribute('src', /anchor.webp/)
  expect(await tracks(page, 3)).toEqual(['audio-ended', 'video-ended'])
  await expect(orb(page)).toHaveAttribute('data-source', 'idle')
})

test('切景使未完成的请求失效，暂停时不显示或录入窗口，结束直播释放资源', async ({ page }) => {
  await page.goto('/')
  await choose(page, 'later')
  await button(page, '捕获窗口').click()
  await expect(button(page, '捕获窗口')).toBeDisabled()
  await selectScene(page, '产品展示')
  await page.evaluate(() => window.probe.finish!())
  await expect.poll(() => tracks(page, 0)).toEqual(['audio-ended', 'video-ended'])
  await expect(page.locator('.stage img.active')).toHaveAttribute('src', /product.webp/)
  await choose(page, 'both')
  await button(page, '捕获窗口').click()
  await expect.poll(() => previewColor(page)).toBe('red')
  await button(page, '开始直播').click()
  await button(page, '暂停直播').click()
  await expect(video(page)).toBeHidden()
  await expect(page.locator('.stage [data-feed]')).toHaveCount(0)
  expect(await page.evaluate(() => window.probe.streams[1].getTracks().every(t => !t.enabled))).toBe(true)
  await expect.poll(() => orbLevel(page)).toBe(0)
  await button(page, '继续直播').click()
  await page.evaluate(() => window.probe.draw('#1244ef'))
  await expect.poll(() => previewColor(page)).toBe('blue')
  await expect.poll(() => orbLevel(page)).toBeGreaterThan(35)
  await button(page, '结束直播').click()
  expect(await tracks(page, 1)).toEqual(['audio-ended', 'video-ended'])
  await expect(page.locator('.stage img.active')).toHaveAttribute('src', /product.webp/)
})

test('在无共享能力的浏览器中明确提示，不会转而开启麦克风', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => { Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: undefined }) })
  await button(page, '捕获窗口').click()
  await expect(page.getByRole('status')).toContainText('桌面版 Chrome')
  await systemSound(page, '接入系统音频')
  await expect(page.getByRole('status')).toContainText('桌面版 Chrome')
  expect(await page.evaluate(() => window.probe.micCount)).toBe(0)
  await expect(page.locator('.stage img.active')).toBeVisible()
})

test('无声窗口单独接入电脑声音，音频被停止时继续预览，离开页面释放新旧轨道', async ({ page }) => {
  await page.goto('/')
  await choose(page, 'silent')
  await button(page, '捕获窗口').click()
  await expect.poll(() => previewColor(page)).toBe('red')
  await choose(page, 'both')
  await systemSound(page, '接入系统音频')
  await expect.poll(() => orbLevel(page)).toBeGreaterThan(35)
  expect(await tracks(page, 0)).toEqual(['video-live'])
  expect(await tracks(page, 1)).toEqual(['audio-live', 'video-ended'])
  await page.evaluate(() => window.probe.streams[1].getAudioTracks()[0].dispatchEvent(new Event('ended')))
  await expect(orb(page)).toHaveAttribute('data-source', 'idle')
  await expect.poll(() => previewColor(page)).toBe('red')
  await button(page, '更换窗口').click()
  await expect(orb(page)).toHaveAttribute('data-source', 'window')
  expect(await tracks(page, 0)).toEqual(['video-ended'])
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
  expect(await tracks(page, 1)).toEqual(['audio-ended', 'video-ended'])
  expect(await tracks(page, 2)).toEqual(['audio-ended', 'video-ended'])
  await expect(page.locator('.stage img.active')).toBeVisible()
})

test('小屏捕获、直播计时与录制状态互不遮挡，隐藏当前素材后释放窗口', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/')
  await button(page, '修改桌面捕获').click()
  await expect(page.getByRole('dialog', { name: '编辑素材来源' })).toBeVisible()
  await button(page, '取消').click()
  expect(await page.evaluate(() => window.probe.requests.length)).toBe(0)
  await button(page, '捕获窗口').click()
  await expect.poll(() => previewColor(page)).toBe('red')
  await button(page, '开始直播').click()
  await button(page, '开始录制').click()
  await page.locator('.preview').scrollIntoViewIfNeeded()
  await expect(page.locator('.preview-status')).toContainText('录制中')
  for (const width of [320, 390, 550, 610, 1163, 1725]) {
    await page.setViewportSize({ width, height: width > 1000 ? 980 : 700 })
    const badges = page.locator('.preview-status .stage-badge')
    await expect(badges).toHaveCount(2)
    const [a, b] = await badges.evaluateAll(labels => labels.map(label => label.getBoundingClientRect().toJSON()))
    expect(a.right <= b.left || a.bottom <= b.top, '状态重叠，视口宽度 ' + width).toBe(true)
    const tile = page.locator('.source-tile.desktop')
    await tile.scrollIntoViewIfNeeded()
    for (const name of ['更换窗口', '停止捕获']) {
      const action = tile.getByRole('button', { name, exact: true })
      await expect(action).toHaveText(name)
      await action.click({ trial: true })
      expect(await action.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight),
        name + '显示不全，视口宽度 ' + width).toBe(true)
    }
  }
  await button(page, '下一页素材').click()
  await button(page, '隐藏摄像头').click()
  expect(await tracks(page, 0)).toEqual(['audio-ended', 'video-ended'])
  await expect(page.locator('.stage img.active')).toHaveAttribute('src', /dusk.webp/)
  await button(page, '停止录制').click()
})

test('单文件版断网可预览共享画面，录像回放包含实际捕获帧', async ({ page, context }) => {
  await context.setOffline(true)
  await page.goto(pathToFileURL(resolve('交付', '智能直播工作台.html')).href)
  await button(page, '捕获窗口').click()
  await expect.poll(() => previewColor(page)).toBe('red')
  await expect.poll(() => orbLevel(page)).toBeGreaterThan(35)
  await expect(wave(page)).toHaveAttribute('data-level', '0')
  await button(page, '点击接入真人麦克风').click()
  await expect(page.locator('.visualizer')).toHaveAttribute('data-source', 'local')
  await expect.poll(async () => Number(await wave(page).getAttribute('data-level'))).toBeGreaterThan(35)
  await button(page, '停止麦克风收音').click()
  expect(await tracks(page, 1)).toEqual(['audio-ended'])
  await button(page, '开始录制').click()
  await expect(page.locator('.preview-status')).toContainText('录制中')
  await page.waitForTimeout(850)
  await page.evaluate(() => window.probe.draw('#1244ef'))
  await expect.poll(() => previewColor(page)).toBe('blue')
  await page.waitForTimeout(1150)
  await button(page, '停止录制').click()
  await page.locator('.record-entry button').first().click()
  // 回放会自动开始。分别检查片头和片尾，避免机器负载或自动播放进度影响取帧时机。
  const player = page.locator('.playback')
  await expect.poll(() => player.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(0)
  await player.evaluate((video: HTMLVideoElement) => { video.pause(); video.currentTime = 0 })
  await expect.poll(() => previewColor(page, '.playback')).toBe('red')
  await player.evaluate((video: HTMLVideoElement) => {
    if (Number.isFinite(video.duration)) video.currentTime = Math.max(0, video.duration - .2)
    return video.play()
  })
  await expect.poll(() => previewColor(page, '.playback')).toBe('blue')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.locator('.stage img.active')).toBeVisible()
  expect(await page.evaluate(() => window.probe.requests)).toHaveLength(0)
})
