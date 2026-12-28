import { chromium, expect } from '@playwright/test'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({ executablePath: existsSync(localChrome) ? localChrome : undefined })
const size = {width: 1600, height: 900}
const dir = '.taste-skill/demo'
await mkdir(dir, {recursive:true})
await mkdir('交付', {recursive:true})
const context = await browser.newContext({
  extraHTTPHeaders: { 'X-Studio-Preview': '1' },
  viewport:size, locale:'zh-CN', recordVideo:{dir, size},
})
const page = await context.newPage()
const video = page.video()
const issues = []
page.on('pageerror',e => issues.push(e.message))
page.on('console',m => { if (m.type()==='error') issues.push(m.text()) })
const sleep = ms => page.waitForTimeout(ms)
const button = name => page.getByRole('button',{name,exact:true})
const mouse = page.mouse
async function move(el, steps=21) {
  const rect = await el.boundingBox()
  if (!rect) throw new Error('未找到控件 ' + el)
  await mouse.move(rect.x + rect.width*.5, rect.y + rect.height*.5,{steps})
}
async function click(el, after = 900, hold = 220) {
  await move(el)
  await sleep(hold)
  await mouse.down()
  await sleep(75)
  await mouse.up()
  await sleep(after)
}
try {
  await page.goto(process.env.STUDIO_URL || 'http://127.0.0.1:5173', {waitUntil:'networkidle'})
  await page.evaluate(() => {
    // 无头录屏不含系统指针。用实际指针坐标标出点击位置，只影响本次演示。
    const dot = document.createElement('div')
    dot.ariaHidden = 'true'
    dot.style.cssText = 'pointer-events:none;position:fixed;z-index:9999;left:0;top:0;transform:translate(-50%,-50%);background:#fffcffec;border-radius:50%;width:12px;height:12px;box-shadow:0 0 0 5px #d7b4ff45,0 2px 9px #13072ecc;opacity:0'
    document.addEventListener('pointermove',e => {
      const parent = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body
      if (dot.parentNode !== parent) parent.appendChild(dot)
      dot.style.left = e.clientX + 'px'
      dot.style.top = e.clientY + 'px'
      dot.style.opacity = '1'
    })
    document.addEventListener('pointerdown',() => {
      dot.animate([{boxShadow:'0 0 0 7px #f0cdffcc'},{boxShadow:'0 0 0 28px #c695ff00'}], { duration:460 })
    })
  })
  await sleep(1200)
  await click(button('编辑直播标题'),650)
  const title = page.getByRole('dialog').getByRole('textbox')
  await title.fill('科技')
  await sleep(350)
  await title.fill('科技前沿')
  await click(button('保存修改'),950)
  await click(button('开始直播'),1300,450)
  await click(button('开始录制'),1200,450)
  const input = page.getByLabel('输入评论')
  await click(input,250)
  await input.fill('欢迎大家，有问题可以在这里留言')
  await click(button('发送评论'),950)
  for (const scene of ['游戏画面','产品展示','主直播间']) {
    await click(button('场景切换设置'),400)
    await click(button('全部场景'),400)
    await click(button(scene),1350)
  }
  const stage = page.locator('.voice-orb-canvas')
  await expect(stage).toHaveAttribute('data-state','ready')
  await click(button('语音球互动'),1400)
  const dial = page.getByRole('slider',{name:'主输出音量'})
  const box = await dial.boundingBox()
  const arc = n => {
    const a = (135 + n*2.7) * Math.PI / 180
    return [box.x + box.width * (.5 + .45 * Math.cos(a)), box.y + box.height * (.5 + .45 * Math.sin(a))]
  }
  await mouse.move(...arc(34),{steps:22})
  await mouse.down()
  for(let i=34;i<=68;i++){ await mouse.move(...arc(i)); await sleep(17) }
  await mouse.up()
  await expect(dial).toHaveAttribute('aria-valuenow', '68')
  await sleep(650)
  await click(button('麦克风静音'),900)
  await click(button('麦克风取消静音'),800)
  await click(button('停止录制'),1150,420)
  const list = page.getByRole('dialog',{name:'本地录像'})
  await expect(list).toBeVisible()
  await click(list.locator('.record-entry button').first(),2750)
  await expect(page.locator('.playback')).toBeVisible()
  await page.keyboard.press('Escape')
  await sleep(420)
  await page.keyboard.press('Escape')
  await sleep(520)
  await click(button('暂停直播'),900,430)
  await click(button('继续直播'),1100,430)
  await click(button('结束直播'),1100,450)
  await mouse.move(1510, 853,{steps:18})
  await sleep(1750)
  await expect(page.getByRole('button',{name:'开始直播'})).toBeVisible()
  await expect(page.locator('.headline-words')).toHaveText('科技前沿')
  await expect(stage).toHaveAttribute('data-state','ready')
  if (issues.length) throw new Error(issues.join('；'))
} finally {
  await context.close()
  await browser.close()
}
const input = await video.path()
console.log('演示原片',input)
const target = process.env.DEMO_OUTPUT || '交付/工作台操作演示-语音球版.mp4'
execFileSync('ffmpeg',['-nostdin','-loglevel','error','-n','-ss','0.7','-i',input,'-an','-c:v','libx264','-preset','fast','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart',target])
console.log('已生成',target)
