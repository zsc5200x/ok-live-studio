/**
 * 用同一套页面和骨骼渲染器输出可逐帧复看的片段。
 * 演示在专用浏览器进程里固定动作顺序、随机种子和时间步，不向应用注入运行时测试入口。
 * 帧率采样请单独使用 profile.mjs。
 */
import { createServer } from 'vite'
import { chromium } from '@playwright/test'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { once } from 'node:events'
import { spawn } from 'node:child_process'

const local = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const output = process.env.FILM || '交付/生菜和白菜-精灵伴播.mp4'
const seconds = Number(process.env.DURATION || 42)
const fps = 60
const labels = [
  [1.2, 'mage', 'tilt', .33], [1.9, 'fairy','wash',.22],
  [5.3,'pet','nuzzle',.32], [8.1,'feed','catch',.77],
  [11.05,'play','spring',.25], [14.14,'resonate','five',.23],
  [17.3,'both','look',.2], [20.39,'both','spar',.23],
  [23.95,'both','chase',.39], [28.71,'resonate','bump',.26],
  [32.26,'mage','stretch',.44], [33.1,'fairy','yawn',.58],
  [36.08,'mage','pounce',.29], [38.28,'resonate','curl',.19],
]
if (existsSync(output)) throw Error('请设置 FILM 指定新的文件名，以保留原演示')
await mkdir('交付',{recursive:true})
const server = await createServer({configFile:false,server:{host:'127.0.0.1',port:0,hmr:false},esbuild:{jsx:'automatic'},logLevel:'error'})
await server.listen()
const browser = await chromium.launch({executablePath:existsSync(local) ? local : undefined})
const page = await browser.newPage({locale:'zh-CN',viewport:{width:1920,height:1080},deviceScaleFactor:2})
const issues=[]
page.on('pageerror',err=>issues.push(err.message))
let child
try {
  await page.addInitScript(() => {
    let seed = 574832
    Math.random = () => {
      seed = (Math.imul(seed,1664525) + 1013904223) >>> 0
      return seed/4294967296
    }
  })
  await page.goto(server.resolvedUrls.local[0],{waitUntil:'networkidle'})
  await page.waitForSelector('.pet-stage[data-state=ready]',{timeout:10000})
  const rect = await page.locator('.sprite-panel').boundingBox()
  const clip = { x: Math.round(rect.x + rect.width/2 - 200), y: Math.round(rect.y + rect.height/2 - 300), width:400, height:600 }
  await page.evaluate(async () => {
    const { Stage } = await import('/src/sprites/stage.ts')
    const { Director } = await import('/src/sprites/behavior.ts')
    const render = Stage.prototype.render
    const sample = Director.prototype.choose
    let instance
    Stage.prototype.render = function(){ instance=this }
    for(let i=0;i<12&&!instance;i++) await new Promise(requestAnimationFrame)
    if(!instance) throw Error('未找到正在运行的舞台')
    const director = instance.director
    director.quietUntil = 10000
    director.pair=undefined
    for (const cat of director.cats) cat.settle()
    const panel=document.querySelector('.sprite-panel')
    const buttons=[...panel.querySelectorAll('.sprite-dock button')]
    const anims=new Map()
    let pushed=-1, touch=-1
    window.advance = (n, cue) => {
      if (cue) {
        const [,key,action,variant] = cue
        if(['mage','fairy','both'].includes(key)) {
          director.start({intent:'auto',who:key,action,variant})
        } else {
          const index=['pet','feed','play','resonate'].indexOf(key)
          director.choose=(kind,who)=>({...sample.call(director,kind,who),action,variant})
          buttons[index].click()
          touch=index
          pushed=n
        }
      }
      if (touch>=0) {
        const age=n-pushed
        const factor=Math.max(0,1-age/24)
        buttons[touch].style.boxShadow=factor?'inset 0 0 0 1px rgba(250,210,255,'+factor+'),0 0 14px rgba(200,112,250,'+factor*.6+')':''
        if(!factor) touch=-1
      }
      for(const a of panel.getAnimations({subtree:true})) {
        if(!anims.has(a)) { a.pause(); anims.set(a,n) }
        a.currentTime=(n-anims.get(a))*1000/60
      }
      director.quietUntil = 10000
      render.call(instance,1/60)
    }
  })
  child = spawn('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-n','-f','image2pipe','-framerate',String(fps),'-c:v','mjpeg','-i','pipe:0',
    '-an','-c:v','libx264','-preset','fast','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart',output],{stdio:['pipe','ignore','inherit']})
  const finished = once(child,'close')
  for(let n=0;n<Math.round(fps*seconds);n++) {
    const cue=labels.find(([time])=>Math.round(time*fps)===n)
    await page.evaluate(([frame,event])=>window.advance(frame,event),[n,cue])
    const image = await page.screenshot({type:'jpeg',quality:97,clip,scale:'device'})
    if(!child.stdin.write(image)) await once(child.stdin,'drain')
    if(issues.length) throw Error(issues.join('，'))
    if(n%120===0 || cue) console.log(n+'/'+Math.round(fps*seconds),cue?.[2]||'')
  }
  child.stdin.end()
  const [code]=await finished
  if(code!==0) throw Error('视频导出失败')
  console.log('双猫动作演示已保存',output)
} finally {
  if (child && !child.stdin.writableEnded) child.stdin.end()
  await browser.close()
  await server.close()
}
