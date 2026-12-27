import { expect, test } from '@playwright/test'
import { expectBond, openFromBrand, openFromControls, openRecordings } from './helpers'

test.use({ hasTouch: true, isMobile: true, viewport: {width: 390,height:844} })

test('触屏可切换场景、改比例、与双猫精灵互动、静音与开播', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', err => errors.push(err.message))
  await page.goto('/',{waitUntil:'networkidle'})
  const button = (name: string) => page.getByRole('button',{name,exact:true})
  await button('调整预览比例').tap()
  await button('9:16').tap()
  const stage = await page.locator('.stage').boundingBox()
  expect(stage!.width / stage!.height).toBeCloseTo(9/16,2)
  await button('更多直播控制').tap()
  await button('批量编辑').tap()
  await page.getByRole('dialog').getByLabel('直播公告').fill('来自触屏的测试')
  await button('保存修改').tap()
  await openFromControls(page,'批量编辑')
  await expect(page.getByRole('dialog').getByLabel('直播公告')).toHaveValue('来自触屏的测试')
  await button('取消').tap()
  await button('与生菜🥬互动').tap()
  await expectBond(page, 70)
  await button('双猫共鸣').tap()
  await expectBond(page, 75)
  await button('产品展示').tap()
  await expect(page.locator('.stage .active')).toHaveAttribute('src',/product.webp/)
  await button('显示摄像头').tap()
  await expect(page.locator('.stage .active')).toHaveAttribute('src',/anchor.webp/)
  await button('主输出静音').tap()
  await expect(button('主输出取消静音')).toHaveAttribute('aria-pressed','true')
  await button('开始直播').tap()
  await expect(page.locator('.preview-status')).toContainText('直播中')
  await button('结束直播').tap()
  await expect(button('开始直播')).toBeVisible()
  expect(errors).toEqual([])
})

test('窄屏弹窗的标题与按钮可到达，无横向滚动', async ({page}) => {
  await page.setViewportSize({width:320,height:700})
  await page.goto('/',{waitUntil:'networkidle'})
  const button = (name: string) => page.getByRole('button',{name,exact:true})
  for (const label of ['批量编辑','编辑顶部文字','编辑底部文字','编辑ChatGPT文案','打开素材库','本地录像','工作台设置','主播资料','精灵设置',
    '全部场景','添加场景','编辑主直播间','添加素材来源','编辑摄像头','修改桌面捕获','音频来源设置','场景切换设置',
    '声波设置','更多直播控制','查看系统监测']) {
    if (['打开素材库','工作台设置','主播资料'].includes(label)) await openFromBrand(page,label)
    else if (label === '批量编辑') await openFromControls(page,label)
    else if (label === '本地录像') await openRecordings(page)
    else if (label === '编辑主直播间') {
      await button('全部场景').tap()
      await button(label).tap()
    }
    else await button(label).tap()
    const modal = page.locator('dialog[open]').last()
    await expect(modal).toBeVisible()
    const check = await modal.evaluate(el => {
      const b = el.getBoundingClientRect()
      return {inside:b.x >= 0 && b.right <= innerWidth + 1, overflow: el.scrollWidth - el.clientWidth}
    })
    expect(check.inside, label).toBe(true)
    expect(check.overflow, label).toBeLessThanOrEqual(1)
    const close = modal.getByRole('button',{name:'关闭',exact:true})
    await modal.evaluate(el => el.scrollTop=el.scrollHeight)
    await expect(close).toBeInViewport()
    await close.tap()
    if (label === '编辑主直播间') await button('完成').tap()
    await expect(page.locator('dialog[open]')).toHaveCount(0)
  }
})

test('不支持原生全屏时可放大到视口并用退出键还原', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(Element.prototype,'requestFullscreen',{value: undefined}) })
  await page.goto('/')
  await page.getByRole('button',{name:'全屏预览'}).tap()
  const preview = page.locator('.preview')
  await expect(preview).toHaveClass(/expanded/)
  const bounds = await preview.boundingBox()
  expect(bounds).toEqual({x:0,y:0,width:390,height:844})
  await page.keyboard.press('Escape')
  await expect(preview).not.toHaveClass(/expanded/)
})

test('触屏横向顺毛和拖动星铃不会误滚动，正常竖滑仍可浏览工作台',async({page,context})=>{
  await page.goto('/')
  const stage=page.locator('.pet-stage')
  await expect(stage).toHaveAttribute('data-state','ready')
  await page.locator('.sprite-panel').evaluate(el=>el.scrollIntoView({block:'center'}))
  const session=await context.newCDPSession(page)
  const swipe=async(start:{x:number;y:number},dx:number,dy:number)=>{
    const contact=(t:number)=>[{x:start.x+t*dx,y:start.y+t*dy,radiusX:4,radiusY:4,force:.7}]
    await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:contact(0)})
    for(let i=1;i<=16;i++) await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:contact(i/16)})
    await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  }
  const scroll=()=>page.evaluate(()=>scrollY)
  const initial=await scroll()
  const b=(await stage.boundingBox())!
  const left={x:b.x+b.width*.23,y:b.y+b.height*.58}
  await swipe(left,79,2)
  await expectBond(page, 70)
  await expect(page.getByRole('button',{name:'与生菜🥬互动'})).toHaveAttribute('aria-pressed','true')
  expect(await scroll()).toEqual(initial)
  const wand=(await page.getByRole('button',{name:'魔法逗猫'}).boundingBox())!
  await swipe({x:wand.x+wand.width/2,y:wand.y+wand.height/2},-80,-216)
  await expect(stage).toHaveAttribute('data-intent','play')
  await expect(page.locator('.sprite-speech')).toHaveCount(0)
  await expectBond(page, 73)
  expect(await scroll()).toEqual(initial)
  await swipe(left,1,-174)
  await expect.poll(scroll).toBeGreaterThan(initial+65)
  await expectBond(page, 73)
})

test('触屏上编辑第四条和底部短句，返回页面可继续切换应用', async ({ page }) => {
  await page.setViewportSize({width:320,height:700})
  await page.goto('/')
  const button = (name: string) => page.getByRole('button',{name,exact:true})
  const fourth = page.locator('.service-content .service-line').nth(3)
  await button('Gemini').tap()
  await fourth.tap()
  const field = page.getByLabel('第4条说明',{exact:true})
  await expect(field).toBeFocused()
  await field.fill('展示图片对比')
  await button('保存文案').tap()
  await expect(fourth).toHaveText('展示图片对比')
  await button('编辑底部文字').tap()
  await page.getByLabel('右侧短句').fill('欢迎提问')
  await button('保存文字').tap()
  await expect(page.locator('.studio-footer .footer-note')).toHaveText('欢迎提问')
  await button('ChatGPT').tap()
  await expect(fourth).toHaveText('教你上传文件和图片')
  await button('Gemini').tap()
  await expect(fourth).toHaveText('展示图片对比')
})
