/** 实际浏览器帧间隔与每帧脚本开销。仅在独立测试浏览器内采样。 */
import { chromium } from '@playwright/test'
import { existsSync } from 'node:fs'
const local = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({executablePath:existsSync(local) ? local : undefined})
const sizes = process.argv.slice(2)
const seconds = Number(process.env.SAMPLE_SECONDS || 20)
const passive = process.env.PASSIVE === '1'
const dpr = Number(process.env.DPR || 1)
if (!Number.isFinite(seconds) || seconds < 2 || !Number.isFinite(dpr) || dpr <= 0) throw Error('请指定有效的采样时长和像素比')
const url = process.env.STUDIO_URL || 'http://127.0.0.1:5173'
const page = await browser.newPage({ locale:'zh-CN',deviceScaleFactor: dpr })
page.on('pageerror',error=>console.error(error))
await page.addInitScript(() => {
  const request = window.requestAnimationFrame.bind(window)
  const render = WebGL2RenderingContext.prototype.drawElements
  let didDraw = false
  WebGL2RenderingContext.prototype.drawElements = function(...args) {
    if (this.canvas.classList.contains('pet-stage')) didDraw=true
    return render.apply(this,args)
  }
  window.samples = []
  window.refreshes = []
  const native = t => {window.refreshes.push(t); request(native)}
  request(native)
  window.requestAnimationFrame = fn => request(t => {
    didDraw = false
    const start = performance.now()
    fn(t)
    if (didDraw) window.samples.push([t,performance.now()-start])
  })
})
for (const size of sizes.length ? sizes : ['1920x1080','1600x900','1440x900','1366x768']) {
  const [width,height] = size.split('x').map(Number)
  await page.setViewportSize({width,height})
  await page.goto(url,{waitUntil:'networkidle'})
  await page.waitForSelector('.pet-stage[data-state=ready]')
  await page.waitForTimeout(1700)
  const result = await page.evaluate(async ({seconds,passive}) => {
    const buttons = [...document.querySelectorAll('.sprite-dock button')]
    const cat = document.querySelector('.pet-stage')
    let action = 0
    if (cat.dataset.renderer!=='webgl2') throw Error('未启用图形加速')
    const actions = new Set()
    const observer = new MutationObserver(()=>{
      for (const id of ['mage','fairy']) {
        const move=cat.dataset[id]
        if (move && move!=='idle') actions.add(move)
      }
    })
    observer.observe(cat,{attributes:true,attributeFilter:['data-mage','data-fairy']})
    const interval = passive ? undefined : setInterval(()=>buttons[action++%4].click(),2400)
    window.samples.length=0
    window.refreshes.length=0
    await new Promise(resolve=>setTimeout(resolve,seconds*1000))
    clearInterval(interval)
    observer.disconnect()
    return { raf: window.refreshes.length, frames: window.samples.slice(),resolution:[cat.width,cat.height],interactions:action,actions:[...actions] }
  },{seconds,passive})
  const {raf,frames,resolution,interactions,actions}=result
  if (frames.length<2) throw Error('采样期间舞台未持续绘制，请检查系统动效设置')
  const times=frames.map(([t])=>t),cpu=frames.map(([,ms])=>ms)
  const gaps=times.slice(1).map((t,i)=>t-times[i])
  const fmt=n=>+n.toFixed(2)
  const p95=a=>fmt([...a].sort((a,b)=>a-b)[Math.floor(.95*(a.length-1))])
  console.log(JSON.stringify({browser:browser.version(),size,dpr,resolution,seconds,interactions,actions,raf,frames:frames.length,
    fps:fmt(1000*gaps.length/(times.at(-1)-times[0])),intervalP95:p95(gaps),long:gaps.filter(t=>t>25).length,
    cpuP95:p95(cpu),cpuAvg:fmt(cpu.reduce((n,v)=>n+v,0)/cpu.length),maxInterval:fmt(Math.max(...gaps))}))
}
await browser.close()
