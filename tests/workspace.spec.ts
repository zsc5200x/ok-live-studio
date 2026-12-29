import { test as base, expect, type Page } from '@playwright/test'
import { once } from 'node:events'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { defaults, newScene, type Preferences } from '../src/core/model'
import { displayPreferences, mergeEdits, restorePreferences, type WorkspaceSnapshot } from '../src/core/preferences'
import { openFromBrand } from './helpers'
import { comment, connect, emit, setup, signal, status } from './liveFixtures'
import { mockMicrophone } from './microphoneFixtures'
import { StudioRuntime } from '../server/runtime'
import type { Credentials, SpeechKeychain } from '../server/keychain'

const endpoint = '/api/studio/workspace'
const legacy = 'ok-live-studio.preferences.v1'
const cache = 'ok-live-studio.workspace.v1'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const title = (page: Page) => page.locator('.header-artwork-title')
const footer = (page: Page) => page.locator('.studio-footer .footer-copy')
const slider = (page: Page, name: string) => page.getByRole('slider', { name: name + '音量', exact: true })

type Site = {
  url: string
  file: string
  visit: (prefs?: Preferences) => Promise<Page>
  restart: () => Promise<void>
  saved: () => Promise<WorkspaceSnapshot>
  runtime: StudioRuntime
}

class TestKeychain implements SpeechKeychain {
  private keys?: Credentials
  async has() { return !!this.keys }
  async add(keys: Credentials) {
    if (this.keys) return false
    this.keys = keys
    return true
  }
  async read(): Promise<Credentials> { throw Error('此组界面测试禁止读取密钥及真实合成') }
  async remove() { this.keys = undefined }
}

// 每项测试单独启动构建出来的正式服务，不使用用户的端口、工作台文件、媒体设备或云端接口。
const test = base.extend<{ site: Site }>({
  site: async ({ browser }, use, info) => {
    const dir = info.outputPath('workspace')
    const file = join(dir, 'display.json')
    const host = '127.0.0.1'
    const reservation = createServer().listen(0, host)
    await once(reservation, 'listening')
    const address = reservation.address()
    if (!address || typeof address === 'string') throw Error('未取得临时端口')
    const { port } = address
    const url = 'http://' + host + ':' + port
    await new Promise<void>(ok => reservation.close(() => ok()))
    const bundle = JSON.parse(await readFile('.studio/release.json', 'utf8'))
    const { createStudioServer }: typeof import('../server/production') =
      await import(pathToFileURL(resolve('.studio/server.mjs')).href)
    const keychain = new TestKeychain()
    let runtime = new StudioRuntime(keychain)
    const start = () => createStudioServer(process.cwd(), bundle, port, dir, runtime, {}).listen(port, host)
    let server = start()
    await once(server, 'listening')
    const stop = () => new Promise<void>(ok => {
      server.close(() => ok())
      server.closeAllConnections()
    })
    const pages: Page[] = []
    const errors: string[] = []
    const visit = async (prefs?: Preferences) => {
      const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
      pages.push(page)
      page.on('pageerror', e => errors.push(e.message))
      await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname
        if (path === endpoint || ['/api/tts/status', '/api/tts/credentials', '/api/tts/forget'].includes(path)) return route.continue()
        errors.push(path)
        return route.abort()
      })
      await mockMicrophone(page)
      if (prefs) await page.addInitScript(({ key, value }) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, value)
      }, { key: legacy, value: JSON.stringify(prefs) })
      await page.goto(url)
      await expect(title(page)).toBeVisible()
      return page
    }
    try {
      await use({ url, file, visit, get runtime() { return runtime }, saved: async () => JSON.parse(await readFile(file, 'utf8')),
        restart: async () => { await stop(); runtime = new StudioRuntime(keychain); server = start(); await once(server, 'listening') } })
      expect(errors).toEqual([])
    } finally {
      await Promise.all(pages.filter(page => !page.isClosed()).map(page => page.close()))
      await stop()
    }
  },
})

test.use({ extraHTTPHeaders: {} })

test('合并不同说明和场景修改，不复活删除项，不混入旧资料里的额外字段', () => {
  const original = defaults()
  const a = structuredClone(original)
  const b = structuredClone(original)
  a.services.cards.chatgpt.lines[0] = '第一行'
  b.services.cards.chatgpt.lines[1] = '第二行'
  a.scenes[0].name = '新标题'
  b.scenes[1].name = '其他标题'
  const removed = b.scenes.splice(3, 1)[0]
  a.scenes.push(newScene('新增一'))
  b.scenes.push(newScene('新增二'))
  const merged = mergeEdits(original, a, b)
  expect(merged.services.cards.chatgpt.lines.slice(0, 2)).toEqual(['第一行', '第二行'])
  expect(merged.scenes.map(s => s.name)).toEqual(expect.arrayContaining(['新增一', '新增二', '新标题', '其他标题']))
  expect(merged.scenes.some(s => s.id === removed.id)).toBe(false)
  expect(restorePreferences(merged)).toEqual(merged)
  const dirty = structuredClone(original)
  for (const item of [dirty.header, dirty.info, dirty.services.cards.uu, dirty.scenes[0],
    dirty.scenes[0].sources[0], dirty.profile, dirty.voiceOrb, dirty.channels.master]) {
    Object.assign(item, { privateField: '不要迁移' })
  }
  dirty.voiceOrb.speaker = true
  expect(displayPreferences(restorePreferences(dirty))).toEqual(displayPreferences(original))
})

test('迁移首个浏览器的显示与朗读配置，保留两端原设置和本地音乐，重启后新浏览器也一致', async ({ site }) => {
  const first = defaults()
  first.header = { title: '第一间工作室', subtitle: '开播预告' }
  first.footer = { text: '下次见', note: '晚安' }
  first.info.title = '一号厅'
  first.services.selected = 'uu'
  first.services.cards.uu.lines[3] = '第四条'
  first.current = first.scenes[0].id
  first.channels.master.volume = 61
  first.channels.mic.volume = 37
  first.channels.music.volume = 19
  first.transition = 'slide'
  first.ratio = '4:3'
  first.motion = false
  first.running = false
  first.speech.engine = 'tencent'
  first.musicId = 'local-only'
  first.talk = { mode: 'mix', key: 'KeyV' }
  const second = defaults()
  second.header.title = '浏览器二'
  second.speech.speed = 1.2
  const a = await site.visit(first)
  const b = await site.visit(second)
  const initial = await site.saved()
  expect(initial.prefs).toEqual(displayPreferences(first))
  expect(initial.prefs.speech).toEqual(first.speech)
  expect(initial.prefs).not.toHaveProperty('musicId')
  expect(initial.prefs).not.toHaveProperty('talk')
  expect(initial.prefs.voiceOrb).not.toHaveProperty('speaker')
  await site.restart()
  await a.reload()
  const checkDisplay = async (p: Page) => {
    await expect(title(p)).toHaveText(first.header.title)
    await expect(p.locator('.header-artwork-subtitle')).toHaveText(first.header.subtitle)
    await expect(p.locator('.headline-words')).toHaveText(first.info.title)
    await expect(footer(p)).toHaveText(first.footer.text)
    await expect(p.locator('.service-line').last()).toHaveText('第四条')
    await expect(p.locator('.preview .feed.active')).toHaveAttribute('src', './media/racing.webp')
    await expect(button(p, '调整预览比例')).toHaveText('4:3')
    await expect(p.getByLabel('切换效果')).toHaveValue('slide')
    for (const [name, volume] of [['主输出', '61'], ['麦克风', '37'], ['背景音乐', '19']]) {
      await expect(slider(p, name)).toHaveAttribute('aria-valuenow', volume)
    }
    await expect(button(p, '开启评论朗读')).toHaveAttribute('aria-pressed', 'false')
    await expect(p.locator('.studio-desktop')).toHaveAttribute('data-motion', 'off')
    expect(await p.evaluate(() => [window.mixTest.open, window.mixTest.browserMic])).toEqual([0, 0])
  }
  for (const [page, original] of [[a, first], [b, second]] as const) {
    await checkDisplay(page)
    expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)!), legacy)).toEqual(original)
    const cached = await page.evaluate(k => JSON.parse(localStorage.getItem(k)!), cache)
    expect(cached.speech).toEqual(first.speech)
    expect(cached.musicId).toBe(original.musicId)
    expect(cached.talk).toEqual(original.talk)
  }
  await openFromBrand(b, '工作台设置')
  await expect(b.getByRole('dialog')).toContainText('已在本机浏览器间同步')
  await Promise.all([a.close(), b.close()])
  await checkDisplay(await site.visit())
  expect((await site.saved()).revision).toBe(initial.revision)
})

test('两端双向更新，打开编辑器期间保留另一页保存的副标题和卡片选择', async ({ site }) => {
  const a = await site.visit()
  const b = await site.visit()
  await button(a, '编辑顶部文字').click()
  await a.getByLabel('主标题', { exact: true }).fill('从第一端编辑')
  await button(b, '编辑顶部文字').click()
  await b.getByLabel('副标题', { exact: true }).fill('第二端的新副标题')
  await button(b, '保存文字').click()
  await expect(a.locator('.header-artwork-subtitle')).toHaveText('第二端的新副标题')
  await button(a, '保存文字').click()
  await expect(title(b)).toHaveText('从第一端编辑')
  await expect(b.locator('.header-artwork-subtitle')).toHaveText('第二端的新副标题')
  await button(a, '编辑ChatGPT文案').click()
  await a.getByLabel('卡片标题').fill('定制服务')
  await button(b, 'Claude').click()
  await expect(button(a, 'Claude')).toHaveAttribute('aria-pressed', 'true')
  await button(a, '保存文案').click()
  await expect.poll(async () => (await site.saved()).prefs.services.cards.chatgpt.title).toBe('定制服务')
  await button(b, 'ChatGPT').click()
  await expect(b.locator('.service-heading')).toHaveText('定制服务')
  await button(a, '切换场景').click()
  await expect(b.locator('.preview .feed.active')).toHaveAttribute('src', './media/racing.webp')
  await slider(b, '背景音乐').press('PageUp')
  await expect(slider(a, '背景音乐')).toHaveAttribute('aria-valuenow', '56')
})

test('同一旧版本并发保存时合并不同字段，断开后重新加载仍可重试', async ({ site }) => {
  const a = await site.visit()
  const b = await site.visit()
  // 将第二个标签页的写入挂起，确保请求中的版本在第一端写入后过期。
  let release!: () => void
  const block = new Promise<void>(ok => { release = ok })
  let paused = false
  let offline = false
  const responses: number[] = []
  b.on('response', r => { if (r.url().endsWith(endpoint)) responses.push(r.status()) })
  await b.route('**' + endpoint, async route => {
    if (offline) return route.abort()
    if (route.request().postDataJSON().action === 'save') {
      paused = true
      await block
    }
    await route.continue()
  })
  try {
    await button(b, '编辑底部文字').click()
    await b.getByLabel('底部主文案').fill('保留我的底部文案')
    await button(b, '保存文字').click()
    await expect.poll(() => paused).toBe(true)
    await a.getByLabel('切换效果').selectOption('slide')
    await expect.poll(async () => (await site.saved()).prefs.transition).toBe('slide')
  } finally { release() }
  await expect(footer(a)).toHaveText('保留我的底部文案')
  await expect(b.getByLabel('切换效果')).toHaveValue('slide')
  expect(responses).toContain(409)
  offline = true
  await button(b, '编辑顶部文字').click()
  await b.getByLabel('主标题', { exact: true }).fill('断线时保存的标题')
  await button(b, '保存文字').click()
  await expect(b.locator('.toast')).toContainText('本机同步暂时中断')
  await a.getByLabel('切换效果').selectOption('zoom')
  await expect.poll(async () => (await site.saved()).prefs.transition).toBe('zoom')
  await b.reload()
  await expect(title(b)).toHaveText('断线时保存的标题')
  offline = false
  await expect(title(a)).toHaveText('断线时保存的标题', { timeout: 10000 })
  await expect(b.getByLabel('切换效果')).toHaveValue('zoom')
  expect(await b.evaluate(() => sessionStorage.getItem('ok-live-studio.pending.v1'))).toBeNull()
})

test('保存后立刻刷新，另一端能收到最后的文字和图层变化，导入的文件不会跨浏览器', async ({ site }) => {
  const a = await site.visit()
  const b = await site.visit()
  await button(a, '编辑底部文字').click()
  await a.getByLabel('底部主文案').fill('立即刷新')
  await button(a, '保存文字').click()
  await a.reload()
  await expect(footer(a)).toHaveText('立即刷新')
  await expect(footer(b)).toHaveText('立即刷新')
  await button(b, '下一页素材').click()
  await button(b, '隐藏摄像头').click()
  await expect(a.locator('.preview .feed.active')).toHaveAttribute('src', './media/dusk.webp')
  await openFromBrand(a, '打开素材库')
  await a.getByLabel('上传图片或视频文件').setInputFiles('public/media/racing-sm.webp')
  await expect(a.locator('.preview .feed.active')).toHaveAttribute('src', /^blob:/)
  await expect(b.locator('.no-source')).toContainText('当前浏览器没有这份素材')
  expect(JSON.stringify(await site.saved())).not.toMatch(/blob:|data:image|racing-sm.webp/)
  await button(b, '切换场景').click()
  await expect(a.locator('.preview .feed.active')).toHaveAttribute('src', './media/racing.webp')
})

test('远端恢复音量不会使已静音的麦克风和评论朗读重新转发', async ({ site }) => {
  const a = await site.visit()
  const b = await site.visit()
  await button(a, '麦克风配置').click()
  await a.getByLabel('开麦方式').selectOption('manual')
  await a.getByRole('switch', { name: '真人麦克风', exact: true }).click()
  await a.getByRole('switch', { name: '转发评论朗读', exact: true }).click()
  await expect(a.getByRole('dialog')).toContainText('两路已连接')
  await button(a, '完成').click()
  await button(a, '麦克风静音').click()
  await button(a, '主输出静音').click()
  await expect(button(b, '主输出取消静音')).toBeVisible()
  expect(await b.evaluate(() => window.mixTest.open)).toBe(0)
  const before = await a.evaluate(() => window.mixTest.commands.length)
  await button(b, '麦克风取消静音').click()
  await expect(a.locator('.mix-live')).toContainText('评论转发中')
  await button(b, '主输出取消静音').click()
  await expect(a.locator('.mix-live')).toHaveCount(0)
  await expect(button(a, '主输出静音')).toBeVisible()
  await expect.poll(() => a.evaluate(() => window.mixTest.active)).toBe(0)
  const sent = await a.evaluate(start => window.mixTest.commands.slice(start), before)
  expect(sent.some(c => c.action === 'gain' && (c.mic || c.speech))).toBe(false)
})

test('只接受同源 JSON 和合法显示字段，初始化冲突、相同保存和文件权限符合预期', async ({ site, request }) => {
  const url = site.url + endpoint
  const post = (data: object, origin = site.url) => request.post(url, { headers: { origin }, data })
  const preview = { 'X-Studio-Preview': '1', origin: site.url }
  expect(await (await request.get(site.url)).text()).toContain('studio-workspace')
  expect(await (await request.get(site.url, { headers: preview })).text()).not.toContain('studio-workspace')
  expect((await request.post(url, { headers: preview, data: { action: 'read' } })).status()).toBe(404)
  expect((await request.get(url)).status()).toBe(405)
  expect((await post({ action: 'read' }, 'https://example.invalid')).status()).toBe(403)
  expect((await request.post(url, { headers: { origin: site.url }, data: 'text' })).status()).toBe(403)
  expect((await post({ action: 'save' })).status()).toBe(400)
  expect(await (await post({ action: 'read' })).json()).toEqual({ revision: null })
  const prefs = displayPreferences(defaults())
  const save = { action: 'save', revision: null, prefs }
  const both = await Promise.all([post(save), post({ ...save, prefs: displayPreferences(defaults()) })])
  expect(both.map(r => r.status()).sort()).toEqual([200, 409])
  const current = await site.saved()
  for (const response of both) expect(await response.json()).toEqual(current)
  const { revision } = current
  expect((await post({ action: 'read', revision })).status()).toBe(204)
  expect(await (await post({ action: 'save', ...current })).json()).toEqual(current)
  for (const fields of [
    { speech: { consent: true } }, { speech: { ...prefs.speech, consent: true } }, { speech: { ...prefs.speech, enabled: true } },
    { speech: { ...prefs.speech, secretId: 'private' } }, { speech: { ...prefs.speech, secretKey: 'private' } },
    { speech: { ...prefs.speech, session: 'private' } }, { speech: { ...prefs.speech, speed: 99 } },
    { recording: true }, { comments: [] }, { musicId: 'private' },
    { header: { ...prefs.header, secret: 'private' } }, { voiceOrb: { ...prefs.voiceOrb, speaker: true } },
    { current: 'missing' }, { ratio: ['16:9'] }, { channels: { ...prefs.channels, mic: { ...prefs.channels.mic, device: 'private' } } },
  ]) {
    expect((await post({ action: 'save', revision, prefs: { ...current.prefs, ...fields } })).status()).toBe(400)
  }
  expect(await site.saved()).toEqual(current)
  expect((await request.get(site.url + '/.studio/workspace/display.json')).status()).toBe(404)
  if (process.platform !== 'win32') {
    expect((await stat(site.file)).mode & 0o777).toBe(0o600)
    expect((await stat(join(site.file, '..'))).mode & 0o777).toBe(0o700)
  }
})

const reading = (page: Page) => page.getByRole('switch', { name: '自动朗读新评论' })
const consent = (page: Page) => page.getByRole('checkbox', { name: /本页.*腾讯云合成/ })
const openSpeech = (page: Page) => button(page, 'TTS 配置').click()

test('旧工作台只迁移首个新版页面的 TTS，保存旧页面的显示设置也不会覆盖它', async ({ site, request }) => {
  const post = (data: object) => request.post(site.url + endpoint, { headers: { origin: site.url }, data })
  const { speech: _old, ...legacyPrefs } = displayPreferences(defaults())
  legacyPrefs.header.title = '共享标题保留'
  const original = await post({ action: 'save', revision: null, prefs: legacyPrefs })
  expect(original.status()).toBe(200)
  await site.restart()
  const preferences = defaults()
  Object.assign(preferences.speech, { engine: 'tencent', speed: 1.2, volume: 100 })
  const a = await site.visit(preferences)
  const b = await site.visit(defaults())
  const migrated = await site.saved()
  expect(migrated.prefs).toEqual({ ...legacyPrefs, speech: preferences.speech })
  for (const page of [a, b]) {
    await openSpeech(page)
    await expect(button(page, '腾讯云')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('朗读音色')).toHaveValue(preferences.speech.tencent)
    await expect(page.getByLabel('朗读语速')).toHaveValue('1.2')
    await expect(page.getByLabel('朗读音量')).toHaveValue('100')
    await expect(reading(page)).not.toBeChecked()
    await expect(page.getByRole('dialog')).toContainText('朗读参数已在本机同步')
  }
  const old = await (await post({ action: 'read' })).json()
  expect(old.prefs).not.toHaveProperty('speech')
  old.prefs.header.title = '旧页更新'
  const response = await post({ ...old, action: 'save' })
  expect(response.status()).toBe(200)
  expect((await response.json()).prefs).not.toHaveProperty('speech')
  await expect(title(b)).toHaveText('旧页更新')
  await b.getByLabel('朗读语速').press('ArrowRight')
  await a.getByLabel('朗读音色').selectOption('101004')
  await expect(a.getByLabel('朗读语速')).toHaveValue('1.3')
  await expect(b.getByLabel('朗读音色')).toHaveValue('101004')
  await b.getByLabel('朗读音量').press('ArrowLeft')
  await expect(a.getByLabel('朗读音量')).toHaveValue('99')
  await button(a, '本机合成').click()
  await a.getByLabel('朗读音色').selectOption('Sinji')
  await expect(b.getByLabel('朗读音色')).toHaveValue('Sinji')
  await button(b, '腾讯云').click()
  await expect(a.getByLabel('朗读音色')).toHaveValue('101004')
  await a.reload()
  await openSpeech(a)
  await expect(a.getByLabel('朗读音量')).toHaveValue('99')
  expect((await site.saved()).prefs.speech).toEqual({
    engine: 'tencent', local: 'Sinji', tencent: '101004', speed: 1.3, volume: 99,
  })
})

test('保存到隔离钥匙串后另一页直接识别，刷新和重启仍可用，授权独立，移除需确认', async ({ site }) => {
  const prefs = defaults()
  prefs.speech.engine = 'tencent'
  const a = await site.visit(prefs)
  const b = await site.visit()
  await openSpeech(a)
  await openSpeech(b)
  await expect(button(b, '保存到钥匙串')).toBeVisible()
  await a.getByLabel('SecretId').fill('dummy-cloud-id')
  await a.getByLabel('SecretKey').fill('dummy-cloud-credential')
  await button(a, '保存到钥匙串').click()
  for (const page of [a, b]) {
    await expect(page.getByRole('dialog')).toContainText('密钥已存入本机钥匙串')
    await expect(page.getByLabel('SecretKey')).toHaveCount(0)
    await expect(consent(page)).not.toBeChecked()
    await expect(reading(page)).toBeDisabled()
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(/dummy-cloud|keyRevision|secretKey|secretId/)
  }
  expect(await readFile(site.file, 'utf8')).not.toMatch(/dummy-cloud|secretId|secretKey|keyRevision|consent/)
  await consent(a).check()
  await expect(reading(a)).toBeEnabled()
  await expect(consent(b)).not.toBeChecked()
  await a.close()
  await site.restart()
  await b.reload()
  await openSpeech(b)
  await expect(button(b, '移除密钥')).toBeVisible()
  await consent(b).check()
  const c = await site.visit()
  await openSpeech(c)
  await expect(consent(c)).not.toBeChecked()
  await button(c, '移除密钥').click()
  await button(c, '取消').click()
  expect(await site.runtime.keychain?.has()).toBe(true)
  await button(c, '移除密钥').click()
  await button(c, '确认移除').click()
  for (const page of [b, c]) {
    await expect(button(page, '保存到钥匙串')).toBeVisible()
    await expect(consent(page)).not.toBeChecked()
    await expect(consent(page)).toBeDisabled()
    expect(await page.evaluate(() => window.mixTest.open)).toBe(0)
  }
  expect(await site.runtime.keychain?.has()).toBe(false)
})

test('钥匙串暂不可用时可重试，版本未同步时不误显示空表单，窄屏按钮完整可见', async ({ site }) => {
  const prefs = defaults()
  prefs.speech.engine = 'tencent'
  const page = await site.visit(prefs)
  await page.setViewportSize({ width: 320, height: 700 })
  const modal = page.getByRole('dialog')
  const store = site.runtime.keychain!
  const available = store.has.bind(store)
  store.has = async () => { throw Error('dummy-keychain-locked') }
  await openSpeech(page)
  await expect(page.getByRole('alert')).toContainText('无法访问 Mac 钥匙串')
  await expect(page.getByLabel('SecretKey')).toHaveCount(0)
  store.has = available
  await button(page, '重试').click()
  await expect(button(page, '保存到钥匙串')).toBeVisible()
  await expect(button(page, '完成')).toBeInViewport({ ratio: 1 })
  expect(await modal.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await button(page, '完成').click()
  await page.route('**' + endpoint, route => route.abort())
  await store.add({ secretId: 'dummy-id', secretKey: 'dummy-value' })
  await site.restart()
  const status = page.waitForResponse(response => response.url().endsWith('/api/tts/status') && response.ok())
  await openSpeech(page)
  await status
  await expect(modal).toContainText('正在检查本机密钥')
  await expect(page.getByLabel('SecretKey')).toHaveCount(0)
  await expect(button(page, '本机试听')).toBeDisabled()
  await page.unroute('**' + endpoint)
  await expect(modal).toContainText('密钥已存入本机钥匙串')
  await expect(consent(page)).not.toBeChecked()
})

test('共享腾讯云参数由发起页确认，另一页移除密钥后控制页停止朗读，不补发旧评论', async ({ site }) => {
  const prefs = defaults()
  prefs.speech.engine = 'tencent'
  await site.runtime.keychain!.add({ secretId: 'dummy-id', secretKey: 'dummy-value' })
  const a = await site.visit(prefs)
  const b = await site.visit()
  const calls: object[] = []
  await a.route('**/api/tts/synthesize', route => {
    calls.push(route.request().postDataJSON())
    return route.fulfill({ contentType: 'audio/wav', body: signal().buffer })
  })
  await setup(a, site.url)
  await connect(a)
  await emit(a, status('online'), comment('1', '旧消息'))
  await openSpeech(a)
  await openSpeech(b)
  await b.getByLabel('朗读音色').selectOption('101004')
  await expect(a.getByLabel('朗读音色')).toHaveValue('101004')
  await consent(a).check()
  await reading(a).click()
  await expect(reading(a)).toBeChecked()
  await expect(consent(b)).not.toBeChecked()
  await emit(a, comment('2', '新消息'))
  await expect.poll(() => a.evaluate(() => window.mixTest.commands.filter(c => c.action === 'play').length)).toBe(1)
  expect(calls).toEqual([{ workspace: true, keyRevision: site.runtime.keyRevision, voice: '101004',
    text: '访客甲说，新消息', consent: true }])
  await button(b, '移除密钥').click()
  await button(b, '确认移除').click()
  await expect(button(a, '保存到钥匙串')).toBeVisible()
  await expect(reading(a)).not.toBeChecked()
  await expect(consent(a)).not.toBeChecked()
  await expect.poll(() => a.evaluate(() => window.mixTest.active)).toBe(0)
  await emit(a, comment('3', '停读后的消息'))
  await expect(a.locator('.comment-row').last()).toContainText('停读后的消息')
  expect(calls).toHaveLength(1)
  expect(await a.evaluate(() => window.mixTest)).toMatchObject({ open: 1, plays: 0, browserMic: 0 })
  expect(await b.evaluate(() => window.mixTest)).toMatchObject({ open: 0, plays: 0, browserMic: 0 })
})

test('两端显示同一条 BlackHole 转发，旁观页面调速调音量不会再次打开设备或外放', async ({ site }) => {
  const a = await site.visit()
  const b = await site.visit()
  await button(a, '开启评论朗读').click()
  await expect.poll(() => a.evaluate(() => window.mixTest.activity)).toEqual({ mic: false, reading: 'waiting' })
  const owner = await a.evaluate(() => window.mixTest.owner)
  expect(owner).toBeTruthy()
  site.runtime.output = { page: owner, activity: (await a.evaluate(() => window.mixTest.activity))! }
  await expect(b.locator('.speech-state')).toHaveText('待连接')
  await expect(button(b, '查看其他页面的转发状态')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(a, '关闭评论朗读')).toBeEnabled()
  await expect(b.locator('.mix-live')).toHaveText('评论转发中')
  await openSpeech(b)
  await expect(reading(b)).toBeChecked()
  await expect(reading(b)).toBeDisabled()
  await expect(button(b, '本机试听')).toBeDisabled()
  await expect(button(b, '腾讯云')).toBeDisabled()
  await expect(b.getByRole('dialog')).toContainText('另一页控制转发')
  await b.getByLabel('朗读语速').press('ArrowRight')
  await b.getByLabel('朗读音量').press('End')
  await expect.poll(() => a.evaluate(() => window.mixTest.commands.filter(c => c.action === 'gain').at(-1)))
    .toMatchObject({ speed: 1.1, speech: 3400 })
  site.runtime.output.activity = { mic: true, reading: 'playing' }
  await expect(b.locator('.speech-state')).toHaveText('朗读中')
  await button(b, '完成').click()
  await button(b, '麦克风配置').click()
  await expect(b.getByRole('switch', { name: '真人麦克风' })).toBeChecked()
  await expect(b.getByRole('switch', { name: '转发评论朗读' })).toBeDisabled()
  await expect(button(b, '停止全部转发')).toHaveCount(0)
  await button(b, '完成').click()
  site.runtime.output.activity = { mic: true, reading: 'off' }
  await expect(b.locator('.speech-state')).toHaveText('已关闭')
  await expect(b.locator('.mix-live')).toHaveText('已开麦')
  await button(a, '关闭评论朗读').click()
  site.runtime.output = undefined
  await expect(button(b, '开启评论朗读')).toBeEnabled()
  await expect(b.locator('.mix-live')).toHaveCount(0)
  expect(await b.evaluate(() => window.mixTest)).toMatchObject({ plays: 0, active: 0, open: 0, browserMic: 0 })
  expect(await a.evaluate(() => window.mixTest)).toMatchObject({ plays: 0, active: 0, open: 1, browserMic: 0 })
  expect(await readFile(site.file, 'utf8')).not.toContain(owner)
})

test('其他页面恢复朗读音量时不会把原来静音的评论送到设备', async ({ site }) => {
  const a = await site.visit()
  const b = await site.visit()
  await button(a, '开启评论朗读').click()
  await expect(a.locator('.mix-live')).toContainText('评论转发中')
  await openSpeech(a)
  await openSpeech(b)
  await a.getByLabel('朗读音量').press('Home')
  await expect(b.getByLabel('朗读音量')).toHaveValue('0')
  await b.getByLabel('朗读音量').press('End')
  await expect(a.getByLabel('朗读音量')).toHaveValue('100')
  await expect(reading(a)).not.toBeChecked()
  await expect.poll(() => a.evaluate(() => window.mixTest.active)).toBe(0)
  expect(await a.evaluate(() => window.mixTest.commands.filter(c => c.action === 'gain').at(-1)?.speech)).toBe(0)
})
