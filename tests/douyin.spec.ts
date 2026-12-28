import { expect, test } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { parseDouyinRoom } from '../src/core/douyinRoom'
import { button, comment, connect, emit, endpoint, input, mode, rows, setup, status } from './liveFixtures'

test('只识别抖音直播间、分享文案和短链，去掉分享参数并保留长数字', () => {
  for (const [input, id] of [
    [' 00123456 ', '00123456'],
    ['长按复制 https://live.douyin.com/123456?source=abc&x=1 看直播', '123456'],
    ['[https://live.douyin.com/123456](https://live.douyin.com/123456)', '123456'],
    ['live.douyin.com/abc_45-6/', 'abc_45-6'],
    ['https://www.douyin.com/root/live/23456?x=2', '23456'],
    ['https://www.douyin.com/live/23456', '23456'],
    ['https://live.douyin.com/?web_rid=00765', '00765'],
    ['进直播间 https://v.douyin.com/Ab_CD-3/?share=1 ，一起看', 'https://v.douyin.com/Ab_CD-3/'],
    ['1234567891234567891', '1234567891234567891'],
  ]) expect(parseDouyinRoom(input), input).toBe(id)
  for (const value of ['', '测试链接', 'javascript:alert(1)', 'https://example.org/123', 'https://live.douyin.com/',
    'https://example.org/?next=https://live.douyin.com/123', 'https://live.douyin.com.bad.example/123',
    'https://bad.example@live.douyin.com/123', 'https://live.douyin.com:9001/123', 'https://live.douyin.com/../123',
    'file:///abc', 'ftp://live.douyin.com/123', 'https://v.douyin.com/../../123', 'https://www.douyin.com/video/345',
    'https://live.douyin.com/%2Fabc', 'https://live.douyin.com/abc/123', 'https://live.douyin.com/1\\2',
    'https://live.douyin.com/' + 'a'.repeat(129)]) expect(parseDouyinRoom(value), value).toBeNull()
})

test('本机接口拒绝其他来源、不支持的载荷与非直播间地址', async ({ request, baseURL }) => {
  const origin = new URL(baseURL!).origin
  const headers = { origin }
  expect((await request.get(endpoint)).status()).toBe(405)
  expect((await request.post(endpoint, { data: { room: '123' }, headers: { origin: 'https://example.org' } })).status()).toBe(403)
  expect((await request.post(endpoint, { data: 'abc', headers })).status()).toBe(403)
  for (const room of [null, ['123456'], 'a'.repeat(800), 'http://127.0.0.1/', 'https://v.douyin.com/abc?x=1',
    'https://live.douyin.com/123', 'https://v.douyin.com.other/abc/', 'a/b']) {
    const result = await request.post(endpoint, { data: { room }, headers })
    expect(result.status()).toBe(400)
  }
})

test('设置可取消，粘贴即识别，连接时隐藏排练并只显示只读文字评论', async ({ page }) => {
  await setup(page)
  await page.getByLabel('输入评论').fill('本地草稿')
  await button(page, '直播评论设置').click()
  await expect(input(page)).toBeFocused()
  await input(page).fill('https://example.com/123456')
  await expect(button(page, '连接直播间')).toBeDisabled()
  await expect(input(page)).toHaveAttribute('aria-invalid', 'true')
  await page.keyboard.press('Escape')
  expect(await page.evaluate(() => window.testStreams.length)).toBe(0)
  await connect(page, '看直播 https://live.douyin.com/123456?share_id=extra 参数不转发')
  await expect(mode(page)).toHaveText('连接中')
  await expect(rows(page)).toHaveCount(0)
  await expect(page.getByLabel('输入评论')).toHaveCount(0)
  await expect(button(page, '发送评论')).toHaveCount(0)
  expect(await page.evaluate(() => window.testStreams[0].room)).toBe('123456')
  await emit(page, comment('1', '尚未确认上线'), status('offline'))
  await expect(mode(page)).toHaveText('未开播')
  await expect(rows(page)).toHaveCount(0)
  await emit(page, status('online'), { type: 'gift' }, { type: 'like' }, { type: 'comment', text: '无昵称' },
    comment('1', ' '), comment('18446744073709551613', '你好🙂<b>测试</b>'),
    comment('18446744073709551613', '重复推送'), comment('18446744073709551614', '你好🙂<b>测试</b>'))
  await expect(mode(page)).toHaveText('抖音')
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).first().locator('.comment-text')).toHaveText('你好🙂<b>测试</b>')
  await expect(rows(page).locator('b, img, .avatar')).toHaveCount(0)
  await expect(page.locator('.comment-room')).toContainText('只读')
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(/访客甲|测试主播|你好|本地草稿|share_id/)
  await button(page, '直播评论设置').click()
  await button(page, '切回模拟').click()
  await expect(page.getByLabel('输入评论')).toHaveValue('本地草稿')
  expect(await page.evaluate(() => window.testStreams[0].closed)).toBe(true)
  await expect(page.getByRole('log')).not.toContainText('访客甲')
})

test('换房隔离旧订阅，断开、刷新不继续收集，也不回退到模拟', async ({ page }) => {
  await setup(page)
  await connect(page)
  await emit(page, status('online'), comment('1', '原房间'))
  await expect(rows(page)).toHaveCount(1)
  await button(page, '查看或更换抖音直播间').click()
  await input(page).fill('https://live.douyin.com/987654')
  await button(page, '更换直播间').click()
  await expect(rows(page)).toHaveCount(0)
  expect(await page.evaluate(() => window.testStreams.map(s => [s.room, s.closed]))).toEqual([['123456', true], ['987654', false]])
  await emit(page, status('online', '987654'), comment('1', '新房间'))
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first()).toContainText('新房间')
  await button(page, '直播评论设置').click()
  await button(page, '断开连接').click()
  await expect(mode(page)).toHaveText('已断开')
  await expect(rows(page)).toHaveCount(0)
  expect(await page.evaluate(() => window.testStreams[1].closed)).toBe(true)
  await page.reload()
  await expect(mode(page)).toHaveText('已断开')
  expect(await page.evaluate(() => window.testStreams.length)).toBe(0)
  await button(page, '重新连接直播间').click()
  await expect(mode(page)).toHaveText('连接中')
  expect(await page.evaluate(() => window.testStreams[0].room)).toBe('987654')
  await button(page, '断开直播间').click()
  expect(await page.evaluate(() => window.testStreams[0].closed)).toBe(true)
})

test('流意外中断后可重连，消息跨连接去重，主动取消会停止重试', async ({ page }) => {
  await page.clock.install()
  await setup(page)
  await connect(page)
  await emit(page, status('online'), comment('8'))
  await expect(rows(page)).toHaveCount(1)
  await page.evaluate(() => window.testStreams[0].finish())
  await expect(mode(page)).toHaveText('重连中')
  await page.clock.fastForward(3100)
  await expect.poll(() => page.evaluate(() => window.testStreams.length)).toBe(2)
  await emit(page, status('online'), comment('8'), comment('9'))
  await expect(rows(page)).toHaveCount(2)
  await page.evaluate(() => window.testStreams[1].finish())
  await expect(mode(page)).toHaveText('重连中')
  await button(page, '断开直播间').click()
  await page.clock.fastForward(10000)
  await expect(mode(page)).toHaveText('已断开')
  expect(await page.evaluate(() => window.testStreams.length)).toBe(2)
})

test('未开播、下播、链接解析失败和访问受限均给出独立状态，可重试', async ({ page }) => {
  await setup(page)
  await connect(page, '分享 https://v.douyin.com/a1b2C3/ 直播间')
  expect(await page.evaluate(() => window.testStreams[0].room)).toBe('https://v.douyin.com/a1b2C3/')
  await emit(page, { type: 'status', status: 'short_link' })
  await expect(mode(page)).toHaveText('解析失败')
  await button(page, '重新连接直播间').click()
  await emit(page, status('connecting'), status('offline'))
  await expect(mode(page)).toHaveText('未开播')
  await expect(page.locator('.comment-room')).toHaveAttribute('title', '123456')
  await emit(page, status('online'))
  await expect(mode(page)).toHaveText('抖音')
  await expect(page.getByRole('log')).toContainText('等待观众发言')
  await button(page, '暂停显示评论').click()
  await emit(page, comment('6', '下播前的发言'))
  await expect(page.locator('.comment-room')).toContainText('待显示 1')
  await emit(page, status('ended'))
  await expect(mode(page)).toHaveText('已下播')
  await expect(rows(page).last()).toContainText('下播前的发言')
  for (const [code, label] of [['not_found', '未找到'], ['restricted', '受限'], ['unknown', '待确认'],
    ['timeout', '超时'], ['unavailable', '服务异常'], ['busy', '繁忙']]) {
    await button(page, '重新连接直播间').click()
    await emit(page, status(code))
    await expect(mode(page)).toHaveText(label)
    await expect(rows(page)).toHaveCount(0)
    await expect(button(page, '发送评论')).toHaveCount(0)
  }
})

test('暂停显示时缓存发言，翻阅历史时按实际批量条数提示，最多显示 120 条', async ({ page }) => {
  await setup(page)
  await connect(page)
  const batch = (start: number, n: number) =>
    Array.from({ length: n }, (_, i) => comment(String(start + i), '消息 ' + (start + i)))
  await emit(page, status('online'), ...batch(1, 12))
  await expect(rows(page)).toHaveCount(12)
  await button(page, '暂停显示评论').click()
  await emit(page, ...batch(13, 3))
  await expect(page.locator('.comment-room')).toContainText('待显示 3')
  await expect(rows(page)).toHaveCount(12)
  await button(page, '继续显示评论').click()
  await expect(rows(page)).toHaveCount(15)
  await page.getByRole('log').press('Home')
  await emit(page, ...batch(16, 7))
  await expect(button(page, '7 条新评论')).toBeVisible()
  await button(page, '7 条新评论').click()
  await emit(page, ...batch(23, 160))
  await expect(rows(page)).toHaveCount(120)
  await expect(rows(page).first()).toContainText('消息 63')
  await expect(rows(page).last()).toContainText('消息 182')
  await expect.poll(() => page.getByRole('log').evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2)
})

test('小屏设置、长昵称和长评论可读，切回模拟按钮可达', async ({ page }) => {
  await setup(page)
  await connect(page)
  await emit(page, { ...status('online'), anchor: '工作台'.repeat(28) },
    { ...comment('8', '评论'.repeat(128)), name: '用户'.repeat(60) })
  await expect(rows(page)).toHaveCount(1)
  for (const [width, height] of [[1816,1223],[1725,1223],[1024,768],[390,844],[320,700]]) {
    await page.setViewportSize({ width, height })
    await expect.poll(() => page.locator('.comments').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(5)
    await expect.poll(() => page.getByRole('log').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await button(page, '直播评论设置').click()
    const dialog = page.getByRole('dialog')
    await expect(input(page)).toBeInViewport()
    await expect(button(page, '切回模拟')).toBeInViewport()
    await expect(button(page, '断开连接')).toBeInViewport()
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await button(page, '完成').click()
  }
})

test('离线单文件提示本机服务，不发起联网请求', async ({ page, context }) => {
  const urls: string[] = []
  page.on('request', req => { if (/^https?:/.test(req.url())) urls.push(req.url()) })
  await context.setOffline(true)
  await page.goto(pathToFileURL(resolve('交付', '智能直播工作台.html')).href)
  await button(page, '直播评论设置').click()
  await expect(page.getByRole('dialog')).toContainText('单文件版可以继续使用模拟评论')
  await expect(page.getByRole('link', { name: '打开本机工作台' })).toHaveAttribute('href', 'http://127.0.0.1:5173/')
  await button(page, '关闭设置').click()
  await expect(mode(page)).toHaveText('模拟')
  expect(urls).toEqual([])
})
