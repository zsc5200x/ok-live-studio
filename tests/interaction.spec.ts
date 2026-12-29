import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { openFromBrand, openFromControls, openScenes, openVoiceOrbSettings, selectScene } from './helpers'

const trigger = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const dialog = (page: Page) => page.locator('dialog[open]').last()
const inside = (page: Page, name: string) => dialog(page).getByRole('button', {name, exact:true})
const stateKey = 'ok-live-studio.preferences.v1'
const errors: string[] = []
test.beforeEach(async ({page}) => {
  errors.length = 0
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.goto('/', {waitUntil:'networkidle'})
})
test.afterEach(() => expect(errors).toEqual([]))

test('长标题、长公告、分类和五个标签不能扩大左栏', async ({page}) => {
  await openFromControls(page,'批量编辑')
  const form = dialog(page)
  await form.getByLabel('直播标题').fill('家庭智能设备新品介绍'.repeat(3).slice(0,24))
  await form.getByLabel('直播副标题').fill('副标题长文案'.repeat(6))
  await form.getByLabel('直播公告').fill('测评直播'.repeat(30))
  await form.getByLabel('直播分类').fill('智能家居电子设备新品展评')
  for (const t of ['直播间福利', '新品特别报道']) {
    await form.getByPlaceholder('输入新标签').fill(t)
    await inside(page,'添加').click()
  }
  await inside(page,'保存修改').click()
  await openFromControls(page,'批量编辑')
  await expect(form.locator('.tag-chips > span')).toHaveCount(5)
  await expect(form.getByLabel('直播公告')).toHaveValue('测评直播'.repeat(30))
  await inside(page,'取消').click()
  for (const [width,height] of [[1920,1080],[1600,900],[1440,900],[1366,768],[1024,768],[768,1024],[390,844],[320,700]]) {
    await page.setViewportSize({width,height})
    expect(await page.locator('.stream-info').evaluate(panel => {
      const b = panel.getBoundingClientRect()
      const headline = panel.querySelector('.headline-words')!.getBoundingClientRect()
      const subtitle = panel.querySelector('.subtitle')!.getBoundingClientRect()
      return [...panel.querySelectorAll('button, .headline-words span, .service-sheet')].every(el => {
        const r = el.getBoundingClientRect()
        return r.left >= b.left - 1 && r.right <= b.right + 1 && r.height > 1
      }) && panel.scrollWidth <= panel.clientWidth + 1 && headline.bottom <= subtitle.top + 1
    }), width + ' 像素宽度内容溢出').toBe(true)
  }
})

test('从旋钮中心拖动调节，单击只静音，双向拖动后仍可键盘微调', async ({page}) => {
  for (const name of ['主输出','麦克风','背景音乐']) {
    const slider = page.getByRole('slider',{name: name + '音量'})
    const start = Number(await slider.getAttribute('aria-valuenow'))
    const b = (await slider.boundingBox())!
    const x = b.x + b.width/2, y = b.y + b.height/2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x+20, y-30,{steps:8})
    await page.mouse.up()
    await expect(slider).toHaveAttribute('aria-valuenow', String(start + 35))
    await trigger(page,name + '静音').click()
    await expect(trigger(page,name + '取消静音')).toHaveAttribute('aria-pressed','true')
    await trigger(page,name + '取消静音').click()
    await slider.press('ArrowLeft')
    await expect(slider).toHaveAttribute('aria-valuenow',String(start + 34))
  }
})

test('语音球直播状态联动、场景切换响应与设置持久化', async ({page}) => {
  const canvas = page.locator('.voice-orb-canvas')
  await expect(canvas).toHaveAttribute('data-state','ready')
  await trigger(page,'开始直播').click()
  await expect(canvas).toHaveAttribute('data-pulse','1')
  await selectScene(page,'产品展示')
  await expect(canvas).toHaveAttribute('data-pulse','2')
  await openVoiceOrbSettings(page)
  await inside(page,'静默鹅卵石').click()
  await dialog(page).getByRole('switch',{name:'联动直播状态与收音'}).click()
  await inside(page,'完成').click()
  await page.reload()
  await expect(canvas).toHaveAttribute('data-mode','standby')
  await openVoiceOrbSettings(page)
  await expect(dialog(page).getByRole('switch',{name:'联动直播状态与收音'})).toHaveAttribute('aria-checked','false')
  await inside(page,'完成').click()
})

test('主播资料、预设封面、转场速度和系统开关刷新恢复', async ({page}) => {
  await openFromBrand(page,'主播资料')
  await dialog(page).getByRole('textbox').fill('晚间主播')
  await inside(page,'头像 5').click()
  await inside(page,'保存资料').click()
  await openScenes(page)
  await inside(page,'编辑主直播间').click()
  await inside(page,'选择预设封面').click()
  await inside(page,'预设封面 6').click()
  await inside(page,'保存修改').click()
  const cover = trigger(page,'主直播间').locator('.avatar')
  await expect(cover).toBeVisible()
  await inside(page,'完成').click()
  await page.getByRole('combobox',{name:'切换效果'}).selectOption('slide')
  await page.getByRole('combobox',{name:'切换时长'}).selectOption('1000 毫秒')
  await selectScene(page,'产品展示')
  await expect(page.locator('.stage')).toHaveClass(/effect-slide/)
  await expect(page.locator('.stage .previous')).toHaveCount(1)
  await expect(page.locator('.stage .previous')).toHaveCount(0)
  await trigger(page,'查看系统监测').click()
  await dialog(page).getByRole('switch',{name:'自动更新模拟数据'}).click()
  await inside(page,'完成').click()
  await page.reload()
  await openFromBrand(page,'主播资料')
  await expect(dialog(page).getByRole('textbox')).toHaveValue('晚间主播')
  await inside(page,'取消').click()
  await openScenes(page)
  await expect(cover).toBeVisible()
  await inside(page,'完成').click()
  await expect(page.getByRole('combobox',{name:'切换时长'})).toHaveValue('1000 毫秒')
  const monitor = await page.locator('.monitor-grid').innerText()
  await page.waitForTimeout(3000)
  expect(await page.locator('.monitor-grid').innerText()).toEqual(monitor)
})

test('素材停用后可直接显示，已占用文件不可误删，解除占用后才能移除', async ({page}) => {
  await trigger(page,'下一页素材').click()
  await trigger(page,'停用摄像头').click()
  await trigger(page,'显示摄像头').click()
  await expect(page.locator('.source-tile.current')).toContainText('摄像头')
  const file = page.locator('.preview input[type=file]')
  await file.setInputFiles({name:'封面测试.webp',mimeType:'image/webp',buffer:await readFile('public/media/anchor-sm.webp')})
  await expect(page.locator('.stage .active')).toHaveAttribute('src', /^blob:/)
  await openFromBrand(page,'打开素材库')
  await inside(page,'删除封面测试.webp').click()
  await expect(dialog(page).getByRole('status')).toContainText('中使用')
  await inside(page,'应用紫雾山景').click()
  await openFromBrand(page,'打开素材库')
  await inside(page,'删除封面测试.webp').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog[open]')).toHaveCount(1)
  await inside(page,'删除封面测试.webp').click()
  await inside(page,'确认删除').click()
  await expect(page.getByText('封面测试.webp',{exact:true})).toHaveCount(0)
})

test('损坏的设置分区单独恢复，仍能编辑和使用正常的资料', async ({page}) => {
  await page.evaluate(key => {
    const p = JSON.parse(localStorage.getItem(key)!)
    p.info.title = '保留资料'
    p.channels.mic.volume = -100
    p.ratio = '坏数据'
    p.scenes[2].sources[0].kind = '丢失'
    p.current = p.scenes[2].id
    localStorage.setItem(key,JSON.stringify(p))
  },stateKey)
  await page.reload()
  await expect(page.locator('.headline-words')).toHaveText('保留资料')
  await expect(page.getByRole('slider',{name:'麦克风音量'})).toHaveAttribute('aria-valuenow','23')
  await expect(page.locator('.ratio-button')).toHaveText('16:9')
  await selectScene(page,'主直播间')
  await expect(page.locator('.stage .active')).toHaveAttribute('src',/anchor.webp/)
  await page.evaluate(key => localStorage.setItem(key,'{'), stateKey)
  await page.reload()
  await expect(page.locator('.headline-words')).toHaveText('热点新闻')
  await openScenes(page)
  await expect(page.locator('.scene-list-title')).toHaveCount(5)
})
