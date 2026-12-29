import { expect, test, type Page } from '@playwright/test'
import { button } from './liveFixtures'
import { manualMode, mockMicrophone } from './microphoneFixtures'
import { micEndpoint, micHeader } from '../src/core/microphoneTypes'
import { webIssue } from '../src/core/waveAccess'

declare global {
  interface Window {
    waveTest: {
      opened: number[]; active: number; stops: number; beats: number
      value: number | 'waiting' | 'permission' | 'invalid' | 'freeze' | 'busy'
    }
  }
}

const dialog = (page: Page) => page.getByRole('dialog', { name: '声音律动设置' })
const source = (page: Page) => page.locator('.visualizer')
const level = (page: Page) => page.locator('.wave-canvas').evaluate(el => Number(el.getAttribute('data-level')))
const start = (page: Page) => dialog(page).getByRole('button', { name: '用 Mac 收音', exact: true })
const observed = (page: Page) => page.evaluate(() => window.waveTest)
const input = (page: Page) => page.getByLabel('选择音频输入设备')
const choose = async (page: Page) => {
  await button(page, '声波设置').click()
  await button(page, 'Mac 本机').click()
  await expect(start(page)).toBeEnabled()
}

// 真实设备请求在页面和网络两层拦截。流分块返回数值，授权等待期间绝不报告连接成功。
async function setup(page: Page, manual = true) {
  if (manual) await manualMode(page)
  await mockMicrophone(page)
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }))
  await page.route('**/api/tts/**', r => r.abort())
  await page.goto('/')
  await page.evaluate(({ endpoint, header }) => {
    const test: Window['waveTest'] = window.waveTest = { opened: [], active: 0, stops: 0, beats: 0, value: 'waiting' }
    navigator.mediaDevices.enumerateDevices = async () => []
    navigator.mediaDevices.getUserMedia = async () => {
      window.mixTest.browserMic++
      throw new DOMException('Permission denied', 'NotAllowedError')
    }
    const original = window.fetch
    window.fetch = async (url, init) => {
      if (url === endpoint + 'meter-control') {
        if (new Headers(init?.headers).get(header) !== 'meter-fixture') throw Error('测量会话不匹配')
        const { action } = JSON.parse(String(init?.body))
        if (action === 'stop') test.stops++
        else if (action === 'beat') test.beats++
        else throw Error('非法命令')
        return Response.json({ ok: true })
      }
      if (url !== endpoint + 'meter') return original(url, init)
      const cmd = JSON.parse(String(init?.body))
      if (cmd.output || !cmd.input || ![4, 7].includes(cmd.input.id)) throw Error('不是单独实体输入')
      if (test.value === 'busy') return Response.json({ error: 'busy' }, { status: 409 })
      test.opened.push(cmd.input.id)
      let cleanup: () => void
      const stream = new ReadableStream({
        cancel() { cleanup() },
        start(controller) {
          test.active++
          let closed = false
          const enc = new TextEncoder()
          const send = () => {
            if (test.value === 'freeze') return
            const value = test.value === 'waiting' ? { type: 'waiting' } : test.value === 'permission'
              ? { error: 'permission' } : test.value === 'invalid' ? 65536 : test.value
            const frame = JSON.stringify(value) + '\n'
            controller.enqueue(enc.encode(frame.slice(0, 1)))
            controller.enqueue(enc.encode(frame.slice(1)))
          }
          const timer = setInterval(send, 50)
          cleanup = () => {
            if (closed) return
            closed = true
            test.active--
            clearInterval(timer)
          }
          init?.signal?.addEventListener('abort', cleanup, { once: true })
          send()
        },
      })
      return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson', [header]: 'meter-fixture' } })
    }
  }, { endpoint: micEndpoint, header: micHeader })
}

test('浏览器拒绝后给出明确选择，取消不打开本机麦，点击后只有输入电平且不需要 BlackHole', async ({ page }) => {
  await setup(page)
  await page.evaluate(() => {
    window.mixTest.devices.outputs = []
    window.mixTest.devices.safe = false
    window.mixTest.devices.inputs.push({ id: 8, name: 'BlackHole 2ch', channels: 2, rate: 48000 })
  })
  await button(page, '开启麦克风收音').click()
  await expect(dialog(page).getByRole('alert')).toContainText('麦克风权限')
  await expect(input(page)).toHaveValue('7')
  await expect(input(page).locator('option')).toHaveText(['外接麦克风', 'USBAudio1.0'])
  await button(page, '完成').click()
  expect((await observed(page)).opened).toHaveLength(0)
  await button(page, '点击接入真人麦克风').click()
  await expect(start(page)).toBeEnabled()
  expect((await observed(page)).opened).toHaveLength(0)
  await start(page).click()
  await expect(dialog(page).getByRole('button', { name: '取消麦克风收音' })).toBeVisible()
  await expect(source(page)).toHaveAttribute('data-source', 'idle')
  await page.evaluate(() => { window.waveTest.value = 0 })
  await expect(source(page)).toHaveAttribute('data-source', 'mac')
  expect(await level(page)).toBe(0)
  await page.evaluate(() => { window.waveTest.value = 16000 })
  await expect.poll(() => level(page)).toBeGreaterThan(88)
  await button(page, '镜像点阵').click()
  await button(page, '完成').click()
  await expect.poll(() => level(page)).toBeGreaterThan(88)
  await expect.poll(async () => (await observed(page)).beats).toBeGreaterThan(0)
  await button(page, '停止麦克风收音').click()
  await expect.poll(() => observed(page)).toMatchObject({ opened: [7], active: 0, stops: 1 })
  await expect.poll(() => level(page)).toBe(0)
  expect(await page.evaluate(() => window.mixTest)).toMatchObject({ open: 0, active: 0, plays: 0, browserMic: 2, commands: [] })
  await page.reload()
  await expect(button(page, '开启麦克风收音')).toBeVisible()
})

test('等待授权时可取消，系统拒绝能重试，切换输入、异常数据和离开页面都不会残留收音', async ({ page }) => {
  await setup(page)
  await choose(page)
  await input(page).selectOption('4')
  await start(page).click()
  await dialog(page).getByRole('button', { name: '取消麦克风收音' }).click()
  await expect.poll(() => observed(page)).toMatchObject({ opened: [4], active: 0 })
  await page.evaluate(() => { window.waveTest.value = 'permission' })
  await start(page).click()
  await expect(dialog(page).getByRole('alert')).toContainText('隐私与安全性')
  await expect(source(page)).toHaveAttribute('data-source', 'idle')
  await page.evaluate(() => { window.waveTest.value = 15000 })
  await input(page).selectOption('7')
  await start(page).click()
  await expect(source(page)).toHaveAttribute('data-source', 'mac')
  await page.evaluate(() => { window.waveTest.value = 'invalid' })
  await expect(dialog(page).getByRole('alert')).toContainText('连接已中断')
  expect((await observed(page)).active).toBe(0)
  await page.evaluate(() => { window.waveTest.value = 6000 })
  await start(page).click()
  await expect(source(page)).toHaveAttribute('data-source', 'mac')
  await button(page, '完成').click()
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
  await expect.poll(() => observed(page)).toMatchObject({ opened: [4, 4, 7, 7], active: 0 })
  expect(await page.evaluate(() => window.mixTest)).toMatchObject({ open: 0, browserMic: 0, plays: 0 })
})

test('本机独立收音与评论转发分离，静音、暂停、结束及混音器接管立即释放', async ({ page }) => {
  await setup(page)
  await button(page, '麦克风配置').click()
  await page.getByRole('switch', { name: '转发评论朗读' }).click()
  await expect(page.getByRole('switch', { name: '转发评论朗读' })).toBeChecked()
  await button(page, '完成').click()
  await page.evaluate(() => { window.waveTest.value = 14000 })
  await choose(page)
  await start(page).click()
  await expect(source(page)).toHaveAttribute('data-source', 'mac')
  await button(page, '完成').click()
  await button(page, '麦克风静音').click()
  await expect.poll(() => observed(page)).toMatchObject({ active: 0, stops: 1 })
  await expect(page.locator('.mix-live')).toHaveText('评论转发中')
  await button(page, '麦克风取消静音').click()
  await button(page, '开始直播').click()
  const resume = async () => {
    await button(page, '用 Mac 收音').click()
    await expect(source(page)).toHaveAttribute('data-source', 'mac')
  }
  await resume()
  await button(page, '暂停直播').click()
  await expect.poll(() => observed(page)).toMatchObject({ active: 0, stops: 2 })
  await button(page, '继续直播').click()
  await resume()
  await button(page, '结束直播').click()
  await expect.poll(() => observed(page)).toMatchObject({ active: 0, stops: 3 })
  await resume()
  await button(page, '麦克风配置').click()
  await page.getByRole('switch', { name: '真人麦克风', exact: true }).click()
  await expect(source(page)).toHaveAttribute('data-source', 'mixer')
  await expect.poll(() => observed(page)).toMatchObject({ active: 0, stops: 4 })
  await button(page, '完成').click()
  await button(page, '停止全部转发').click()
  await expect(source(page)).toHaveAttribute('data-source', 'idle')
  expect((await observed(page)).opened).toEqual([7, 7, 7, 7])
})

test('小屏上浏览器无法收音时可选 Mac，设备重新连接后可刷新，未点击不会开麦', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await setup(page)
  await page.evaluate(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: undefined })
    window.mixTest.devices.inputs = []
  })
  await button(page, '开启麦克风收音').click()
  await expect(dialog(page).getByRole('alert')).toContainText('未找到实体麦克风')
  await page.evaluate(() => { window.mixTest.devices.inputs.push({ id: 7, name: 'USBAudio1.0', channels: 1, rate: 48000 }) })
  await button(page, '刷新设备').click()
  await expect(input(page)).toHaveValue('7')
  await expect(start(page)).toBeEnabled()
  expect(await dialog(page).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await button(page, '浏览器').click()
  await expect(dialog(page).getByRole('button', { name: '开启麦克风收音' })).toBeEnabled()
  expect(await observed(page)).toMatchObject({ opened: [], active: 0 })
  expect(await page.evaluate(() => window.mixTest.browserMic)).toBe(0)
})

test('已阻止麦克风的内置窗口直接提供恢复选项，持续零输入与断开分开处理', async ({ page }) => {
  await page.addInitScript(() => {
    const status = Object.assign(new EventTarget(), { name: 'microphone', state: 'denied', onchange: null })
    navigator.permissions.query = async () => status as PermissionStatus
  })
  await setup(page)
  await button(page, '声波设置').click()
  await expect(page.locator('.wave-permission')).toHaveText('权限被阻止')
  await button(page, '完成').click()
  await button(page, '开启麦克风收音').click()
  await expect(dialog(page).getByRole('alert')).toContainText('麦克风权限已被阻止')
  await expect(input(page)).toHaveValue('7')
  expect(await page.evaluate(() => window.mixTest.browserMic)).toBe(0)
  expect((await observed(page)).opened).toHaveLength(0)
  await page.evaluate(() => { window.waveTest.value = 0 })
  await start(page).click()
  await expect(source(page)).toHaveAttribute('data-source', 'mac')
  await expect(dialog(page)).toContainText('暂未检测到输入信号', { timeout: 8500 })
  await page.evaluate(() => { window.waveTest.value = 12000 })
  await expect(dialog(page)).not.toContainText('暂未检测到输入信号')
  await expect.poll(() => level(page)).toBeGreaterThan(70)
  await page.evaluate(() => { window.waveTest.value = 'freeze' })
  await expect.poll(() => level(page)).toBe(0)
  await expect(dialog(page).getByRole('alert')).toContainText('连接已中断', { timeout: 9000 })
  expect(await observed(page)).toMatchObject({ opened: [7], active: 0, stops: 1 })
})

test('另一页正在用 Mac 收音时不抢占、不代关，释放后可在原设置中手动重试', async ({ page }) => {
  await setup(page)
  await choose(page)
  await page.evaluate(() => { window.waveTest.value = 'busy' })
  await start(page).click()
  await expect(dialog(page).getByRole('alert')).toContainText('另一页正在用 Mac 收音')
  await expect(source(page)).toHaveAttribute('data-source', 'idle')
  await expect(start(page)).toBeEnabled()
  expect(await observed(page)).toMatchObject({ opened: [], active: 0, beats: 0, stops: 0 })
  await page.evaluate(() => { window.waveTest.value = 14000 })
  await start(page).click()
  await expect(source(page)).toHaveAttribute('data-source', 'mac')
  await expect(dialog(page).getByRole('alert')).toHaveCount(0)
  await expect.poll(() => level(page)).toBeGreaterThan(70)
  await dialog(page).getByRole('button', { name: '停止麦克风收音' }).click()
  await expect.poll(() => observed(page)).toMatchObject({ opened: [7], active: 0, stops: 1 })
  expect(await page.evaluate(() => window.mixTest)).toMatchObject({ browserMic: 0, open: 0, plays: 0, commands: [] })
})

test('区分网站权限、系统权限、暂时占用、设备缺失', () => {
  const deny = new DOMException('Permission denied', 'NotAllowedError')
  expect(webIssue(deny, 'denied').title).toContain('权限已被阻止')
  expect(webIssue(deny, 'granted').title).toContain('系统')
  expect(webIssue(deny, 'prompt').title).toContain('未获得')
  expect(webIssue(new DOMException('Permission denied by system', 'NotAllowedError')).title).toContain('系统')
  expect(webIssue(new DOMException('', 'NotReadableError')).title).toContain('无法读取')
  expect(webIssue(new DOMException('', 'NotFoundError')).title).toContain('未找到')
})

test('默认按住左右 Command 仅采集本机音量，短按、组合键、松开、失焦均安全', async ({ page }) => {
  await setup(page, false)
  await expect(page.locator('.wave-listen-btn')).toHaveText('按住 ⌘')
  await page.evaluate(() => { window.waveTest.value = 15000 })
  await page.keyboard.press('Meta')
  await page.keyboard.press('Meta+c')
  await page.waitForTimeout(260)
  expect((await observed(page)).opened).toEqual([])
  await page.keyboard.down('MetaLeft')
  await expect(source(page)).toHaveAttribute('data-source', 'mac')
  await expect.poll(() => level(page)).toBeGreaterThan(60)
  await page.keyboard.down('MetaLeft')
  await page.keyboard.up('MetaLeft')
  await expect(source(page)).toHaveAttribute('data-source', 'idle')
  expect(await observed(page)).toMatchObject({ opened: [7], stops: 1, active: 0 })
  await page.keyboard.down('MetaRight')
  await expect(source(page)).toHaveAttribute('data-source', 'mac')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(source(page)).toHaveAttribute('data-source', 'idle')
  await page.keyboard.up('MetaRight')
  expect(await observed(page)).toMatchObject({ opened: [7, 7], stops: 2, active: 0 })
  expect(await page.evaluate(() => window.mixTest)).toMatchObject({ open: 0, browserMic: 0, plays: 0 })
})

test('改键、录入取消、等待本机授权松键、静音和恢复默认', async ({ page }) => {
  await setup(page, false)
  await button(page, '声波设置').click()
  await expect(page.getByLabel('开麦方式')).toHaveValue('local')
  await button(page, '修改开麦键').click()
  await page.keyboard.press('Escape')
  await expect(button(page, '修改开麦键')).toContainText('Command')
  await button(page, '修改开麦键').click()
  await page.keyboard.press('KeyV')
  await expect(button(page, '修改开麦键')).toContainText('V')
  await button(page, '完成').click()
  expect((await observed(page)).opened).toEqual([])
  await page.keyboard.down('v')
  await expect.poll(async () => (await observed(page)).active).toBe(1)
  await page.keyboard.up('v')
  await page.evaluate(() => { window.waveTest.value = 15000 })
  await expect(source(page)).toHaveAttribute('data-source', 'idle')
  await button(page,'麦克风静音').click()
  await page.keyboard.press('v')
  expect(await observed(page)).toMatchObject({ opened: [7], stops: 1, active: 0 })
  await page.reload()
  await expect(page.locator('.wave-listen-btn')).toHaveText('按住 V')
  await button(page, '麦克风配置').click()
  await button(page, '恢复默认按键').click()
  await expect(button(page, '修改开麦键')).toContainText('Command')
  await button(page, '完成').click()
  await expect(page.locator('.wave-listen-btn')).toHaveText('按住 ⌘')
})
