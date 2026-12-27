import { expect, test } from '@playwright/test'
import { expectBond } from './helpers'
import { Director, type StageOptions } from '../src/sprites/behavior'
import { choices, duration, sample, social, toy, type Action } from '../src/sprites/motions'
import { length, point, solveIK } from '../src/sprites/math'
import { rig } from '../src/sprites/rig'
import type { Painter, Region } from '../src/sprites/batch'
import type { Skin } from '../src/sprites/math'

const enabled: StageOptions = {auto:true,gaze:true,particles:true,music:false,motion:true,suspended:false}
const manual = {...enabled,auto:false}

test('连续自主行动覆盖六种合作动作，眼神、耳朵和呼吸各自变化', () => {
  const pairs = new Set<string>()
  const solos = new Set<string>()
  const director = new Director(({who,action}) => {
    if (who==='both') pairs.add(action)
    else solos.add(who)
  })
  const [mage,fairy] = director.cats
  let eyes = 0, ears = 0, breaths = 0
  for (let frame=0;frame<60*118;frame++) {
    director.step(1/60,enabled)
    if (Math.abs(mage.blink-fairy.blink)>.73) eyes++
    if (Math.abs(mage.ears[1].value-fairy.ears[1].value)>.14) ears++
    if (Math.abs(mage.breath-fairy.breath)>.56) breaths++
  }
  expect([...pairs].sort()).toEqual([...social].sort())
  expect(solos.size).toBe(2)
  expect(eyes).toBeGreaterThan(45)
  expect(ears).toBeGreaterThan(90)
  expect(breaths).toBeGreaterThan(1200)
})

test('每轮抚摸、投喂、逗猫及共鸣有不同反应，跨轮不连发相同动作', () => {
  const stage = new Director(()=>{})
  for (const key of ['pet','feed','play','resonate'] as const) {
    let prev: Action | undefined
    for (let cycle=0;cycle<4;cycle++) {
      const round = choices[key].map(()=>{
        const clip = stage.choose(key,key==='pet' ? 'fairy' : 'both')
        expect(clip.action).not.toBe(prev)
        prev = clip.action
        return clip.action
      })
      expect(round.sort()).toEqual([...choices[key]].sort())
    }
  }
})

test('两段逆向运动学保留骨长，接触帧两只爪到达同一个击掌点', () => {
  const joint = point(38,50)
  for (const goal of [point(50,82),point(-500,370),point(38,50)]) {
    const {mid,end} = solveIK(joint,goal,40,43,-1)
    expect(length(mid,joint)).toBeCloseTo(40,4)
    expect(length(mid,end)).toBeCloseTo(43,4)
  }
  const stage = new Director(()=>{})
  stage.start({intent:'resonate',action:'five',who:'both',variant:.8})
  for (let frame=0;frame<82;frame++) stage.step(1/60,manual)
  const [a,b] = stage.cats.map(rig)
  expect(Math.abs(a.paw.y-b.paw.y)).toBeLessThan(7)
  expect(Math.abs(a.paw.x-b.paw.x)).toBeLessThan(94)
  expect(a.paw.y).toBeLessThan(570)
  expect(b.paw.y).toBeLessThan(570)
  expect(stage.cats[0].pose.pad).toBeGreaterThan(.97)
})

test('所有动作的关键帧都有连续有效的姿态，打断动作从当前姿态过渡', () => {
  for (const action of Object.keys(duration) as Action[]) {
    const stage = new Director(()=>{})
    stage.start({intent:'auto',action,who:'both',variant:.3})
    let maxMotion = 0
    const clip = stage.pair!
    for (let f=0;f<100;f++) {
      stage.step(clip.seconds/100,enabled)
      for (const cat of stage.cats) {
        const pose = sample(clip,cat.id)
        const values = Object.values(pose)
        maxMotion = Math.max(maxMotion,...values.map(Math.abs))
        const {mouth,head,paw,elbow} = rig(cat)
        if (![...values,mouth.x,mouth.y,head.x,head.y,paw.x,paw.y,elbow.x,elbow.y].every(Number.isFinite)) {
          throw Error('无效关节位置 '+cat.id+' '+action+' '+f)
        }
      }
    }
    expect(maxMotion,action).toBeGreaterThan(.2)
  }
  const stage = new Director(()=>{})
  stage.start({intent:'auto',action:'chase',who:'both',variant:.3})
  for (let f=0;f<134;f++) stage.step(1/60,enabled)
  const x = stage.cats[0].pose.travel
  stage.start(stage.choose('pet','mage'))
  stage.step(1/60,enabled)
  expect(x).toBeGreaterThan(500)
  expect(Math.abs(stage.cats[0].pose.travel-x)).toBeLessThan(100)
  expect(stage.pair).toBeUndefined()
})

test('视线先跟随手指和光标，关闭后不再瞄准固定目标', () => {
  const stage = new Director(()=>{})
  stage.pointer = point(1650,-120)
  for (let f=0;f<50;f++) stage.step(1/60,manual)
  for (const cat of stage.cats) {
    expect(cat.lookX.value).toBeGreaterThan(.96)
    expect(cat.lookY.value).toBeLessThan(-.95)
  }
  stage.pointer = point(-110,930)
  for (let f=0;f<50;f++) stage.step(1/60,{...manual,gaze:false})
  for (const cat of stage.cats) expect(cat.lookY.value).toBeLessThan(.85)
})

test('页面独立绘制动作，停用自主行动后仍可点按和键盘互动', async ({page})=>{
  await page.goto('/')
  const stage = page.locator('.pet-stage')
  await expect(stage).toHaveAttribute('data-state','ready')
  const button = (name: string)=>page.getByRole('button',{name,exact:true})
  await button('精灵设置').click()
  await page.getByRole('switch',{name:'自动卖萌互动'}).click()
  await button('完成').click()
  await button('与白菜互动').press('Enter')
  await expect(page.getByRole('button',{name:'与白菜互动'})).toHaveAttribute('aria-pressed','true')
  await button('抚摸精灵').click()
  await expect(stage).toHaveAttribute('data-fairy',/^(nuzzle|chin|knead|wink)$/)
  await expect(stage).toHaveAttribute('data-mage','idle')
  for (const [name,key] of [['投喂星糖','feed'],['魔法逗猫','play'],['双猫共鸣','resonate']] as const) {
    await button(name).click()
    await expect(stage).toHaveAttribute('data-intent',key)
    const clip = await stage.getAttribute('data-mage')
    expect(choices[key]).toContain(clip)
    expect(await stage.getAttribute('data-fairy')).toBe(clip)
  }
  const before = await stage.screenshot()
  await page.waitForTimeout(820)
  const after = await stage.screenshot()
  expect(before.equals(after)).toBeFalsy()
  await expect(stage).toHaveAttribute('data-intent','idle',{timeout:7500})
  await page.reload()
  await expectBond(page, 83)
})

test('尊重减少动态效果偏好，保留有表情的互动定格', async ({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('/')
  const canvas = page.locator('.pet-stage')
  await expect(canvas).toHaveAttribute('data-state','ready')
  const first = await canvas.screenshot()
  await page.waitForTimeout(210)
  expect(first.equals(await canvas.screenshot())).toBeTruthy()
  await page.getByRole('button',{name:'双猫共鸣'}).click()
  await expect(canvas).toHaveAttribute('data-intent','resonate')
  expect(first.equals(await canvas.screenshot())).toBeFalsy()
  await expect(canvas).toHaveAttribute('data-intent','idle')
})

test('禁用图形加速时用二维画布保留交互',async ({page})=>{
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function(this:HTMLCanvasElement,type:string,...args:unknown[]){
      if(type==='webgl2') return null
      return Reflect.apply(original,this,[type,...args])
    } as typeof original
  })
  await page.goto('/')
  const canvas = page.locator('.pet-stage')
  await expect(canvas).toHaveAttribute('data-renderer','canvas')
  await expect(canvas).toHaveAttribute('data-state','ready')
  const before = await canvas.screenshot()
  await page.getByRole('button',{name:'投喂星糖'}).click()
  await expect(canvas).toHaveAttribute('data-mage',/^(catch|share|taste)$/)
  await page.waitForTimeout(640)
  expect((await canvas.screenshot()).equals(before)).toBeFalsy()
})

test('在猫身上左右顺毛只触发一次，不会在松手时多计一次', async ({page})=>{
  await page.goto('/')
  const canvas = page.locator('.pet-stage')
  await expect(canvas).toHaveAttribute('data-state','ready')
  const rect = (await canvas.boundingBox())!
  const x = rect.x + rect.width*.295, y = rect.y + rect.height*.48
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+37,y,{steps:9})
  await page.mouse.move(x-24,y+4,{steps:13})
  await expect(canvas).toHaveAttribute('data-intent','pet')
  await expect(page.getByRole('button',{name:'与生菜🥬互动'})).toHaveAttribute('aria-pressed','true')
  await page.mouse.up()
  await expectBond(page, 70)
  await page.getByRole('button',{name:'与白菜互动'}).click()
  await expectBond(page, 72)
})

test('追逐被打断后前后错开返回，持续顺毛不会被自动动作打断',()=>{
  for (const variant of [.12,.92]) {
    const director=new Director(()=>{})
    director.start({intent:'auto',action:'chase',who:'both',variant})
    for (let i=0;i<137;i++) director.step(1/60,enabled)
    const [mage,fairy] = director.cats
    const previous = mage.pose.travel
    expect(previous).toBeGreaterThan(590)
    director.start(director.choose('pet','fairy'))
    fairy.stroking=true
    let largestStep=0, crossing=0
    for (let i=0;i<60;i++) {
      const last=mage.pose.travel
      director.step(1/60,enabled)
      largestStep=Math.max(largestStep,Math.abs(mage.pose.travel-last))
      const [a,b]=director.cats.map(rig)
      if (Math.abs(a.floor.x-b.floor.x)<105) {
        crossing++
        expect(Math.abs(a.head.y-b.head.y)).toBeGreaterThan(128)
      }
    }
    expect(crossing).toBeGreaterThan(1)
    expect(largestStep).toBeLessThan(43)
    expect(mage.pose.travel).toBeLessThan(2)
    for (let i=0;i<600;i++) director.step(1/60,enabled)
    expect(fairy.caress.value).toBeCloseTo(1,3)
    expect(fairy.clip).toBeUndefined()
    expect(director.pair).toBeUndefined()
    fairy.stroking=false
    for (let i=0;i<150;i++) director.step(1/60,enabled)
    expect(fairy.caress.value).toBeCloseTo(0,3)
    expect(director.pair?.intent).toBe('auto')
  }
})

test('追逐交换左右后名牌和可点击区域仍对应正确的猫咪',async ({page})=>{
  // 在独立测试页固定抽签，让第一组双猫自主动作就是追逐。
  await page.addInitScript(()=>{ Math.random=()=>.54 })
  await page.goto('/')
  const canvas=page.locator('.pet-stage')
  await expect(canvas).toHaveAttribute('data-positions','swapped',{timeout:16500})
  const button=page.getByRole('button',{name:'与生菜🥬互动'})
  const mage = (await button.boundingBox())!
  const fairy = (await page.getByRole('button',{name:'与白菜互动'}).boundingBox())!
  expect(mage.x).toBeGreaterThan(fairy.x)
  await page.mouse.click(mage.x+mage.width*.63,mage.y+mage.height*.54)
  await expect(page.getByRole('button',{name:'与生菜🥬互动'})).toHaveAttribute('aria-pressed','true')
  await expect(canvas).toHaveAttribute('data-positions','home')
  await expectBond(page, 70)
})

test('画布离开视口时停止提交，返回视口及图形上下文恢复后继续互动',async ({page})=>{
  await page.addInitScript(()=>{
    const proto = WebGL2RenderingContext.prototype
    const draw = proto.drawElements
    proto.drawElements = function(...args:Parameters<typeof draw>){
      const canvas=this.canvas
      if (canvas instanceof HTMLCanvasElement && canvas.classList.contains('pet-stage')) {
        canvas.dataset.paints = String(Number(canvas.dataset.paints||0)+1)
      }
      draw.apply(this,args)
    }
  })
  await page.goto('/')
  const canvas=page.locator('.pet-stage')
  await expect(canvas).toHaveAttribute('data-state','ready')
  test.skip(await canvas.getAttribute('data-renderer')!=='webgl2','该环境正在使用二维画布')
  const count=async()=>Number(await canvas.getAttribute('data-paints'))
  await expect.poll(count).toBeGreaterThan(3)
  await canvas.evaluate(el=>el.style.transform='translateX(-200vw)')
  await page.waitForTimeout(250)
  const stopped=await count()
  await page.waitForTimeout(300)
  expect(await count()).toEqual(stopped)
  await canvas.evaluate(el=>el.style.removeProperty('transform'))
  await expect.poll(count).toBeGreaterThan(stopped+3)
  const supported = await canvas.evaluate((el:HTMLCanvasElement)=>{
    const ext = el.getContext('webgl2')?.getExtension('WEBGL_lose_context')
    if (!ext) return false
    el.addEventListener('webglcontextlost',()=>setTimeout(()=>ext.restoreContext(),460),{once:true})
    ext.loseContext()
    return true
  })
  test.skip(!supported,'该浏览器无法模拟图形上下文丢失')
  await expect(canvas).toHaveAttribute('data-state','recovering')
  await expect(page.locator('.cat-figure').first()).toBeVisible()
  await expect(canvas).toHaveAttribute('data-state','ready')
  await expect(page.locator('.cat-figure').first()).toBeHidden()
  const restored=await count()
  await page.getByRole('button',{name:'魔法逗猫'}).click()
  await expect(canvas).toHaveAttribute('data-intent','play')
  await expect.poll(count).toBeGreaterThan(restored+4)
})

test('一只扑跳时另一只延迟追视，进食、理毛和休息会影响后续选择',()=>{
  const director=new Director(()=>{})
  const [mage,fairy]=director.cats
  director.start({intent:'combo',action:'pounce',who:'mage',variant:.25})
  for(let i=0;i<12;i++) director.step(1/60,manual)
  expect(fairy.pose.focus).toBe(0)
  for(let i=0;i<43;i++) director.step(1/60,manual)
  expect(fairy.lookX.value).toBeLessThan(-.7)
  expect(fairy.lookY.value).toBeLessThan(-.2)
  expect(fairy.clip).toBeUndefined()
  expect(mage.pose.lift).toBeGreaterThan(100)
  director.start({intent:'feed',action:'share',who:'both',variant:.3})
  expect(fairy.preference()).toEqual(['wash'])
  expect(mage.preference()).toEqual(['wash','listen'])
  director.start({intent:'auto',action:'wash',who:'fairy',variant:.33})
  director.start({intent:'auto',action:'rest',who:'fairy',variant:.52})
  expect(fairy.preference()).toEqual(['stretch'])
})

test('直接取样蒙皮，单侧耳尖、眼球、前后肢、翼尖和尾尖可各自改变位置',()=>{
  const director=new Director(()=>{})
  for(const cat of director.cats){
    function sampleSkin(){
      const layers=new Map<Region,Skin[]>()
      const pen: Painter={
        begin(){},end(){},dispose(){},
        mesh(id,map){layers.set(id,[...(layers.get(id) || []),map])},
      }
      rig(cat).draw(pen)
      const at=(part:string,x:number,y:number,index=0)=>layers.get((cat.id+'_'+part) as Region)![index](x,y)
      return {
        outerEar:cat.bold ? at('head',179,119) : at('head',196,54),
        otherEar:cat.bold ? at('head',530,48) : at('head',550,149),
        eye:cat.bold ? at('eyeL',398,321) : at('eyeL',205,273),
        innerPaw:cat.bold ? at('pawR',595,768) : at('pawL',187,904),
        outerPaw:cat.bold ? at('pawL',492,916) : at('pawR',286,908),
        hindL:cat.bold ? at('footL',363,907) : at('footL',124,891),
        hindR:cat.bold ? at('footR',603,894) : at('footR',391,905),
        wingL:cat.bold ? at('wingL',45,275) : at('wingR',732,278),
        wingR:cat.bold ? at('wingR',718,309) : at('wingR',732,278,1),
        tail:cat.bold ? at('tail',161,619) : at('tail',592,633),
      }
    }
    const idle=sampleSkin()
    cat.ears[0].snap(.31)
    cat.lookX.snap(.92)
    cat.pose.inY=-89
    cat.pose.rearLY=-36
    cat.wing[0].snap(.45)
    cat.tail[5].snap(.48)
    const changed=sampleSkin()
    for(const key of ['outerEar','eye','innerPaw','hindL','wingL','tail'] as const)
      expect(length(changed[key],idle[key]),cat.id+' '+key).toBeGreaterThan(3)
    for(const key of ['otherEar','outerPaw','hindR','wingR'] as const)
      expect(length(changed[key],idle[key]),cat.id+' '+key).toBeLessThan(.001)
  }
})

test('星铃持续跟手，双猫根据方位换爪，松开后交回自动轨迹',()=>{
  const director=new Director(()=>{})
  const [mage,fairy]=director.cats
  director.start(director.choose('play','both'))
  for(const x of [174,671,977,1437]){
    director.guideToy(point(x,247))
    let outer=0, inner=0
    const near=x<810 ? mage : fairy, far=near===mage ? fairy : mage
    for(let f=0;f<130;f++){
      director.step(1/60,enabled)
      if(f<30) continue
      inner=Math.max(inner,near.pose.greet)
      outer=Math.max(outer,near.pose.otherReach)
    }
    const at=toy(director.pair!)
    expect(Math.abs(at.x-x)).toBeLessThan(1)
    expect(Math.abs(at.y-247)).toBeLessThan(7)
    expect(far.pose.greet).toBeLessThan(.07)
    expect(far.pose.otherReach).toBeLessThan(.07)
    const outside=x<280 || x>1250
    expect(outside ? outer : inner).toBeGreaterThan(.85)
    expect(outside ? inner : outer).toBeLessThan(.12)
    expect(director.pair!.wand!.held).toBe(true)
  }
  director.guideToy()
  for(let f=0;f<200;f++) director.step(1/60,enabled)
  expect(director.pair).toBeUndefined()
})

test('按住逗猫拖动超过单次动画长度，松手只计一次，单击与键盘仍可用',async ({page})=>{
  await page.goto('/')
  const stage=page.locator('.pet-stage')
  await expect(stage).toHaveAttribute('data-state','ready')
  const box=(await stage.boundingBox())!
  const button=page.getByRole('button',{name:'魔法逗猫'})
  await button.hover()
  await page.mouse.down()
  for (const x of [.2,.73,.28,.94]) {
    await page.mouse.move(box.x+box.width*x,box.y+box.height*.32,{steps:9})
  }
  await expect(stage).toHaveAttribute('data-intent','play')
  await expect(page.locator('.sprite-speech')).toHaveCount(0)
  await page.waitForTimeout(3280)
  await expect(stage).toHaveAttribute('data-intent','play')
  await page.mouse.up()
  await expectBond(page, 71)
  await expect(stage).toHaveAttribute('data-intent','idle')
  await button.click()
  await expectBond(page, 74)
  await button.press('Enter')
  await expectBond(page, 77)
})
