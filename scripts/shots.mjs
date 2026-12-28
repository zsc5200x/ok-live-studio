import { chromium } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({headless:true, executablePath: existsSync(localChrome) ? localChrome : undefined})
const dest = process.env.SHOTS || 'docs/previews'
await mkdir(dest, { recursive:true })
const page = await browser.newPage({ locale: 'zh-CN', reducedMotion: 'no-preference',
  extraHTTPHeaders: { 'X-Studio-Preview': '1' } })
page.on('pageerror', e => console.error('页面报错', e))
page.on('console', m => { if(m.type()==='error' || m.type()==='warning') console.log(m.type(), m.text()) })
await page.goto(process.env.STUDIO_URL || 'http://127.0.0.1:5173/', {waitUntil:'networkidle'})
const sizes = process.argv.slice(2)
for (const dimensions of (sizes.length ? sizes : ['1920x1080','1600x900','1440x900','1366x768','1628x1096'])) {
  const [width, height] = dimensions.split('x').map(Number)
  await page.setViewportSize({width, height})
  await page.mouse.move(0,0)
  await page.waitForTimeout(380)
  console.log(dimensions, await page.evaluate(() => {
    const selectors = ['.station','.stream-info','.preview','.stage','.voice-orb-panel','.lower-workspace','.comment-log','.dial-wrap.master','.wave-card']
    return Object.fromEntries([...selectors.map(selector => {
      const el = document.querySelector(selector)
      if (!el) return [selector,'未呈现']
      const {x,y,width,height} = el.getBoundingClientRect()
      return [selector, [x,y,width,height].map(Math.round).join(' ')]
    }), ['page', [document.documentElement.scrollWidth,document.documentElement.scrollHeight]]])
  }))
  await page.screenshot({ path: dest + '/' + dimensions + '.png', fullPage: true })
}
await browser.close()
