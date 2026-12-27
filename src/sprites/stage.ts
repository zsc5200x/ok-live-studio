import { assetUrl } from '../core/assets'
import { painter, type Painter, type View } from './batch'
import { Director, type Request, type StageOptions } from './behavior'
import { Effects } from './effects'
import { clamp, point, type Point } from './math'
import type { CatId } from './motions'
import { rig, type Skeleton } from './rig'

let texture: Promise<HTMLImageElement> | undefined
function loadTexture() {
  if (!texture) {
    const sheet = new Image()
    sheet.src = assetUrl('media/companions.webp')
    texture = sheet.decode().then(() => sheet).catch(error => {
      texture = undefined
      throw error
    })
  }
  return texture
}

/** React 负责交互和文字。画布由独立时钟驱动，不会逐帧更新工作台。 */
export class Stage {
  readonly director: Director
  active: CatId = 'mage'
  private batch?: Painter
  private readonly effects = new Effects()
  private readonly resize: ResizeObserver
  private readonly intersection: IntersectionObserver
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)')
  private coords: View = { zoom: 1, left: 0, top: 0 }
  private last = 0
  private due = 0
  private frame = 0
  private resetStill = 0
  private visible = true
  private disposed = false
  private ready = false
  private skeletons: Skeleton[] = []
  private prefs: StageOptions
  private nowMoving: boolean

  constructor(private canvas: HTMLCanvasElement, options: StageOptions, onAuto?: (request: Request) => void) {
    this.director = new Director(onAuto)
    this.prefs = options
    this.nowMoving = options.motion && !this.reduced.matches
    this.resize = new ResizeObserver(this.fit)
    this.resize.observe(canvas)
    this.intersection = new IntersectionObserver(entries => {
      this.visible = entries[0].isIntersecting
      this.resume()
    })
    this.intersection.observe(canvas)
    document.addEventListener('visibilitychange',this.resume)
    this.reduced.addEventListener('change',this.refresh)
    canvas.addEventListener('webglcontextlost',this.lost)
    canvas.addEventListener('webglcontextrestored',this.init)
    this.init()
  }

  private init = async () => {
    try {
      const atlas = await loadTexture()
      if (this.disposed) return
      this.batch = painter(this.canvas,atlas)
      this.canvas.dataset.renderer = this.canvas.getContext('webgl2') ? 'webgl2' : 'canvas'
      this.fit()
      this.resume()
    } catch {
      if (!this.disposed) this.canvas.dataset.state = 'error'
    }
  }
  private lost = (event: Event) => {
    event.preventDefault()
    cancelAnimationFrame(this.frame)
    this.batch = undefined
    this.ready = false
    this.canvas.dataset.state = 'recovering'
  }
  private fit = () => {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    if (!w || !h || !this.batch) return
    const dpr = clamp(window.devicePixelRatio || 1,1.25,2.5)
    const width = Math.round(w*dpr), height = Math.round(h*dpr)
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width=width
      this.canvas.height=height
    }
    const floor = height*.797
    const zoom = Math.min(width/1620,(floor-41*dpr)/1086)
    this.coords = { zoom, left: (width-zoom*1620)/2, top: floor-zoom*949 }
    this.render(0)
  }
  private canRun() {
    return !this.disposed && !!this.batch && !document.hidden && !this.prefs.suspended && this.visible
  }
  private resume = () => {
    cancelAnimationFrame(this.frame)
    this.last = this.due = 0
    if (!this.canRun()) {
      this.director.guideToy()
      for (const cat of this.director.cats) cat.stroking=false
      return
    }
    if (this.nowMoving) this.frame = requestAnimationFrame(this.tick)
    else this.render(0)
  }
  private refresh = () => this.update(this.prefs)
  update(next: StageOptions) {
    const moving = next.motion && !this.reduced.matches
    const changed = moving !== this.nowMoving || next.suspended !== this.prefs.suspended
    if (this.nowMoving && !moving) {
      this.director.pair = undefined
      for (const cat of this.director.cats) cat.settle()
    }
    this.nowMoving = moving
    this.prefs = next
    if (!next.gaze) this.director.pointer = undefined
    if (changed) this.resume()
    else if (!moving) this.render(0)
  }

  private tick = (timestamp: number) => {
    if (!this.canRun() || !this.nowMoving) return
    // 高刷新屏按目标时间积累余量，避免 90 Hz 下隔帧执行退化为 45 帧。
    if (timestamp >= this.due - 1) {
      const elapsed = this.last ? timestamp-this.last : 1000/60
      const interval = 1000/60
      this.due = !this.due || timestamp-this.due > interval*.8 ? timestamp+interval : this.due+interval
      this.last = timestamp
      this.render(Math.min(.068,elapsed*.001))
    }
    this.frame = requestAnimationFrame(this.tick)
  }
  private render(dt: number) {
    const batch = this.batch
    if (!batch || !this.canvas.width || this.disposed) return
    if (this.ready && !this.canRun()) return
    this.director.step(dt,this.nowMoving ? this.prefs : {...this.prefs,motion:false})
    const cats = this.skeletons = this.director.cats.map(rig)
    batch.begin(this.coords)
    for (const c of cats) c.drawShadow(batch,c.id===this.active)
    this.effects.behind(batch,this.director.pair)
    const front = cats[0].zoom > cats[1].zoom ? 0 : 1
    cats[1-front].draw(batch)
    cats[front].draw(batch)
    this.effects.draw(batch,dt,this.director,cats,this.prefs.particles && this.nowMoving)
    batch.end()
    for (const cat of this.director.cats) {
      const action = cat.clip?.action ?? 'idle'
      if (this.canvas.dataset[cat.id] !== action) this.canvas.dataset[cat.id] = action
    }
    const intent = this.director.pair?.intent ?? this.director.cats.find(c=>c.clip)?.clip?.intent ?? 'idle'
    if (this.canvas.dataset.intent!==intent) this.canvas.dataset.intent = intent
    const side = cats[0].floor.x - cats[1].floor.x
    const positions = Math.abs(side)<168 ? 'pass' : side>0 ? 'swapped' : 'home'
    if (this.canvas.dataset.positions!==positions) this.canvas.dataset.positions = positions
    if (!this.ready) {
      this.ready = true
      this.canvas.dataset.state = 'ready'
    }
  }
  /** 将鼠标、触屏或触笔从视口还原到原画的绑定坐标系。 */
  position(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect()
    const { left, top, zoom } = this.coords
    return point(((clientX-rect.left)*this.canvas.width/rect.width-left)/zoom,
      ((clientY-rect.top)*this.canvas.height/rect.height-top)/zoom)
  }
  hit(pos: Point, fallback: CatId) {
    if (!this.skeletons.length || pos.y>1030) return fallback
    // 同一深度时白菜最后绘制。命中也要按这个遮挡次序，从前往后判断。
    const ordered = [...this.skeletons].reverse().sort((a,b)=>b.zoom-a.zoom)
    for (const cat of ordered) {
      const x = (pos.x-cat.head.x)/cat.zoom, y = (pos.y-cat.head.y)/cat.zoom
      if ((x/271)**2 + (y/258)**2 < 1) return cat.id
      if (Math.abs(pos.x-cat.floor.x)<222*cat.zoom && pos.y<cat.floor.y && pos.y>cat.head.y) return cat.id
    }
    return fallback
  }
  perform(request: Request, where?: Point) {
    clearTimeout(this.resetStill)
    if (request.who!=='both' && request.intent!=='broadcast' && request.intent!=='auto') this.active=request.who
    this.director.start(request)
    if (where && this.nowMoving && this.prefs.particles) this.effects.tap(where)
    // 关闭动态效果后，只显示动作定格，不运行逐帧循环。
    if (!this.nowMoving) {
      for (const cat of this.director.cats) if (cat.clip) cat.clip.age=cat.clip.seconds*(request.intent==='feed' ? .32 : .486)
      this.resetStill=window.setTimeout(()=>{
        if (this.nowMoving) return
        this.director.pair=undefined
        for (const cat of this.director.cats) cat.clip=undefined
        this.render(0)
      },1600)
    }
    this.render(0)
  }
  dispose() {
    this.disposed=true
    cancelAnimationFrame(this.frame)
    clearTimeout(this.resetStill)
    this.resize.disconnect()
    this.intersection.disconnect()
    this.reduced.removeEventListener('change',this.refresh)
    document.removeEventListener('visibilitychange',this.resume)
    this.canvas.removeEventListener('webglcontextlost',this.lost)
    this.canvas.removeEventListener('webglcontextrestored',this.init)
    this.batch?.dispose()
  }
}
