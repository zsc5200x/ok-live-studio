import { clamp, point, random, smooth, Spring, windowed, type Point } from './math'
import { Wand } from './wand'
import { channels, choices, duration, idle, neutral, sample, social, toy, type Action, type CatId, type Clip, type Intent, type Pose } from './motions'

export interface StageOptions {
  auto: boolean
  gaze: boolean
  particles: boolean
  music: boolean
  motion: boolean
  suspended: boolean
}
export type Choice = keyof typeof choices
export type Request = { action: Action; who: CatId | 'both'; intent: Intent; variant: number }

/** 每组独立洗牌。一次抽完再补，换组时也避开上次动作。 */
export class Shuffle {
  private pools = new Map<string, Action[]>()
  private previous = new Map<string, Action>()
  next(key: string, options: Action[], preferred?: readonly Action[]) {
    const pool = this.pools.get(key) ?? []
    if (!pool.length) {
      pool.push(...options)
      this.pools.set(key, pool)
    }
    const last = this.previous.get(key)
    const candidates = pool.filter(v => v !== last)
    const favored = preferred ? candidates.filter(v => preferred.includes(v)) : []
    const menu = favored.length ? favored : candidates.length ? candidates : pool
    const action = menu[Math.floor(random(0,menu.length))]
    pool.splice(pool.indexOf(action), 1)
    this.previous.set(key, action)
    return action
  }
}

/** 独立的注意力、眨眼节奏和次级运动。精灵之间不共享任何弹簧或呼吸相位。 */
export class Companion {
  readonly bold: boolean
  readonly sign: number
  readonly origin: Point
  readonly pose = neutral()
  readonly lookX = new Spring()
  readonly lookY = new Spring()
  readonly headX = new Spring()
  readonly headY = new Spring()
  readonly caress = new Spring()
  stroking = false
  readonly ears = [new Spring(), new Spring()]
  readonly wing = [new Spring(), new Spring()]
  readonly tail = Array.from({length: 6}, () => new Spring())
  readonly cloth = new Spring()
  readonly jewel = new Spring()
  readonly fur = new Spring()
  readonly bounce = new Spring()
  private readonly velocity = neutral()
  private readonly fixation = point()
  private readonly phase: number
  private glanceAt = 0
  private blinkAt: number
  private blinkTime = 0
  private blinkSpan = .2
  private twin = false
  private flickAt: number
  private flickTime = 1
  private ear = 0
  private beat: number
  private previousX = 0
  private previousH = 0
  private speed = 0
  private rise = 0
  private noticing?: { other: Companion; after: number; span: number }
  private fedUntil = 0
  private stretched = true
  private stamina = 1
  private home?: { start: number; span: number; distance: number; lane: number; depth: number; lift: number }
  age = 0
  breath = 0
  blink = 0
  wingPhase = 0
  clip?: Clip
  nextSolo: number

  constructor(readonly id: CatId) {
    this.bold = id === 'mage'
    this.sign = this.bold ? 1 : -1
    this.origin = point(this.bold ? 40 : 802, 0)
    this.phase = this.bold ? random(.1,1.6) : random(3,5.4)
    this.wingPhase = this.phase
    this.beat = this.phase
    this.blinkAt = this.bold ? random(.8,2) : random(2.2,3.7)
    this.flickAt = this.bold ? random(1.1,3) : random(3.2,4.5)
    this.nextSolo = this.bold ? 1.6 : 3.85
  }

  /** 记住刚才发生过的事，影响下一次独处时选什么动作。 */
  begin(clip: Clip) {
    this.noticing = undefined
    this.clip = clip
    if (clip.intent==='feed') this.fedUntil = this.age + 14
    if (clip.action==='wash') this.fedUntil=0
    if (['rest','curl'].includes(clip.action)) this.stretched=false
    if (clip.action==='stretch') this.stretched=true
  }
  preference(): Action[] | undefined {
    if (this.age<this.fedUntil) return this.bold ? ['wash','listen'] : ['wash']
    if (this.stamina<.39) return this.bold ? ['rest','wash','yawn'] : ['rest','yawn']
    if (!this.stretched) return ['stretch']
    if (this.stamina>.92 && Math.random()<.44) return this.bold ? ['wave','pounce','listen'] : ['wash','wink','tilt']
  }
  notice(other: Companion) {
    if (this.clip || this.stroking) return
    this.noticing = {
      other, after:this.age + (this.bold ? random(.09,.21) : random(.24,.43)),
      span:this.bold ? random(1.1,1.75) : random(1.25,1.95),
    }
  }
  private observe(p: Pose) {
    if (!this.noticing) return
    const {other,after,span}=this.noticing
    const u=(this.age-after)/span
    if (u>=1 || this.clip || this.stroking) {
      this.noticing=undefined
      return
    }
    if (u<0) return
    // 听到同伴动静先动内侧的耳朵，再转头追视。对方扑起时视线相应抬高。
    const focus=windowed(u,0,.16,.67,1)
    const turn=windowed(u,.09,.32,.7,1)
    const flick=windowed(u,0,.07,.12,.31)
    if (this.bold) p.earR=.3*flick
    else p.earL=.25*flick
    p.focus=focus
    p.gazeX=focus*.91
    p.gazeY=focus*clamp((other.pose.sink-other.pose.lift)/252,-.82,.8)
    p.tilt=turn*(this.bold ? .158 : .086)
    p.yaw=turn*(this.bold ? .71 : .5)
    p.neck=turn*(this.bold ? -11 : 8)
    p.wag=turn*.38
  }

  private eyes(dt: number, pointer: Point | undefined) {
    const { age, bold, pose: p } = this
    if (age >= this.blinkAt) {
      this.blinkTime = this.blinkSpan = random(.157,.216) * (bold ? 1 : 1.22)
      const dbl = !this.twin && Math.random() < (bold ? .24 : .12)
      this.twin = dbl
      this.blinkAt = age + (dbl ? this.blinkTime + .125 : random(2.4,5.95))
      this.blink = 0
    }
    if (this.blinkTime > 0) {
      const u = this.blinkTime / this.blinkSpan
      this.blink = smooth(0,.51,u) * smooth(1,.65,u)
      this.blinkTime -= dt
    } else this.blink = 0
    if (age >= this.glanceAt) {
      this.fixation.x = random(-.9,.9)
      this.fixation.y = random(-.74,.65)
      this.glanceAt = age + (bold ? random(.68,1.92) : random(1.35,2.81))
    }
    const dx = pointer ? clamp((pointer.x - this.origin.x - p.travel * this.sign - (bold ? 464 : 283)) / 370,-1,1) : this.fixation.x
    const dy = pointer ? clamp((pointer.y - 290 + p.lift - p.sink) / 320,-1,1) : this.fixation.y
    this.lookX.step(dx * (1 - p.focus) + p.gazeX * this.sign,dt,bold ? 26 : 20)
    this.lookY.step(dy * (1 - p.focus) + p.gazeY,dt,bold ? 23 : 18)
    // 先产生眼跳，头部稍后追上。顺毛时朝掌心迎过去。
    this.headX.step(this.lookX.value,dt,bold ? 12 : 9)
    this.headY.step(this.lookY.value,dt,bold ? 11 : 8)
    this.caress.step(this.stroking ? 1 : 0,dt,15)
  }

  private physics(dt: number, music: boolean) {
    const { pose: p, age, bold, sign, phase } = this
    this.beat += dt * (bold ? 2.16 : 1.65) * (1 + .11 * Math.sin(age * .95 + phase))
    this.breath = Math.sin(this.beat) * (bold ? 1 : .87) + .12 * Math.sin(this.beat * 2)
    if (music) this.breath += Math.sin(age * (bold ? 6.25 : 5.85) + phase) * 1.36
    const x = p.travel * sign + p.lean * sign * 320, y = p.lift - p.sink
    const inv = 1 / Math.max(dt,.001)
    const speed = (x - this.previousX) * inv, rise = (y - this.previousH) * inv
    const ax = clamp((speed - this.speed) * inv / 6500,-1.5,1.5)
    const ay = clamp((rise - this.rise) * inv / 4800,-1.5,1.5)
    this.previousX = x
    this.previousH = y
    this.speed = speed
    this.rise = rise
    this.cloth.step(-speed * .00028 - ax * .12 - .046 * this.breath + .14 * p.wing,dt,12,.49)
    this.jewel.step(-speed * .00019 + this.cloth.value * .52 + .18 * ax - p.lean * sign,dt,17,.37)
    this.fur.step(.064 * this.breath + ay * .13 + p.tilt * .51 - rise * .00016,dt,14,.48)
    this.bounce.step(clamp(-rise * .022 - ay * 9,-25,25),dt,16,.53)
    if (age >= this.flickAt) {
      this.flickAt = age + (bold ? random(1.8,4.8) : random(2.7,6.4))
      this.flickTime = 0
      this.ear = Math.random() < .5 ? 0 : 1
    }
    this.flickTime += dt
    this.wingPhase += dt * ((bold ? 3.7 : 2.9) + .35 * Math.sin(age * 1.25 + phase) + p.wing * 6)
    for (let i = 0; i < 2; i++) {
      const e = this.flickTime - (this.ear === i ? 0 : .085)
      const twitch = e < 0 || e > .44 ? 0 : Math.sin(e * 31) * Math.exp(-e * 6.7) * (this.ear === i ? .56 : .09)
      this.ears[i].step((i ? p.earR : p.earL) + twitch + .032 * Math.sin(phase + age * 2.1 + i)
        + ay * .077 - .086 * p.push, dt, 42,.58)
      const flap = Math.sin(this.wingPhase + i * .38) + .19 * Math.sin(this.wingPhase * 2 - .6)
      this.wing[i].step(flap * (.139 + p.wing * .21) + p.wing * .13 - .09 * ay - .00021 * rise,dt,19,.53)
    }
    const sway = Math.sin(age * (bold ? 2.27 : 1.57) + phase) + .42 * Math.sin(age * 3.87 + phase)
    for (let i = 0; i < this.tail.length; i++) {
      const goal = i === 0
        ? .11 * sway + p.wag * .16 * Math.sin(age * 6.5) - sign * speed * .0003 + .12 * ay
        : this.tail[i-1].value * .9 + Math.sin(age * 2.73 + phase - .5 * i) * .041 + .068 * ax
      this.tail[i].step(goal,dt,14 - .84 * i,.69)
    }
  }

  /** 追逐中被叫住时沿两条弧线返回，避免隔着同伴突然滑回原位。 */
  rejoin(lane: number, span: number) {
    const { travel:distance, depth, lift } = this.pose
    this.home = { start: this.age, span, distance, lane, depth, lift }
    this.velocity.travel *= .32
  }

  settle() {
    this.noticing=undefined
    this.home = undefined
    this.clip = undefined
    this.stroking = false
    this.blink = this.breath = 0
    this.speed = this.rise = this.previousX = this.previousH = 0
    Object.assign(this.pose,neutral())
    Object.assign(this.velocity,neutral())
    for (const spring of [this.lookX,this.lookY,this.headX,this.headY,this.caress,this.cloth,this.jewel,this.fur,this.bounce,
      ...this.ears,...this.tail,...this.wing]) spring.snap(0)
  }

  step(dt: number, pointer: Point | undefined, music: boolean, still: boolean) {
    this.age += dt
    const target = this.clip ? sample(this.clip,this.id) : neutral()
    if (!still) {
      const resting = this.clip?.action==='rest' || this.clip?.action==='curl'
      const exercise = this.pose.push*.65 + Math.abs(this.pose.stride)*.31 + this.pose.wing*.082
      this.stamina = clamp(this.stamina + dt*((resting ? .21 : .018) - exercise*(this.bold ? .44 : .62)))
      if (!pointer) this.observe(target)
    }
    if (this.home && !still) {
      const { start, span, distance, lane, depth, lift } = this.home
      const t = clamp((this.age - start)/span)
      const back = smooth(0,1,t)
      const stride = Math.sin(Math.PI*t)
      target.travel = (1-back)*distance + back*target.travel
      target.depth = clamp((1-back)*depth + lane*stride*.81,-1,1)
      target.lift = (1-back)*lift + (lane<0 ? 143 : 30)*stride + back*target.lift
      target.sink += lane>0 ? 103*stride : 0
      target.stride += Math.sin(t*Math.PI*3)*stride*.73*this.sign
      target.wing += stride*.64
      if (t>=1) this.home = undefined
    }
    // 连续动作重定向保留原速度。快速的表情、爪尖接触和较重的身体各用一组响应时间。
    for (const channel of channels) {
      if (still) {
        this.velocity[channel] = 0
        this.pose[channel] = target[channel]
        continue
      }
      const rate = channel === 'greet' || channel === 'tongue' || channel === 'mouth' ? 49
        : channel === 'travel' || channel === 'lift' || channel === 'stride' ? 34
        : this.bold ? 29 : 25
      const a = this.pose[channel] - target[channel]
      const b = this.velocity[channel] + rate * a
      const k = Math.exp(-rate * dt)
      this.pose[channel] = target[channel] + (a + b * dt) * k
      this.velocity[channel] = (this.velocity[channel] - rate * b * dt) * k
    }
    if (!still && dt>0) {
      this.eyes(dt,pointer)
      this.physics(dt,music)
    } else if (still) {
      this.blink = 0
      this.lookX.snap(0)
      this.lookY.snap(0)
    }
  }
}

export class Director {
  readonly cats = [new Companion('mage'), new Companion('fairy')] as const
  readonly bag = new Shuffle()
  private nextPair = 7.4
  private now = 0
  private soloAfter = 0
  private quietUntil = 0
  private automatic = true
  pair?: Clip
  pointer?: Point
  constructor(private onAuto?: (request: Request) => void) {}

  choose(intent: Choice, who: Request['who']): Request {
    const action = this.bag.next(intent, choices[intent])
    return { action, who, intent, variant: Math.random() }
  }
  guideToy(pos?: Point) {
    const clip = this.pair
    if (clip?.intent!=='play') return
    if (pos && !clip.wand) clip.wand=new Wand(toy(clip))
    clip.wand?.guide(pos)
  }
  private endPair() {
    if (this.pair?.action === 'chase') {
      const [mage,fairy] = this.cats
      const distance = Math.max(mage.pose.travel,fairy.pose.travel)
      if (distance>92) {
        const lane = mage.pose.depth>0 ? 1 : -1
        const span = .24 + .47*clamp(distance/700)
        mage.rejoin(lane,span)
        fairy.rejoin(-lane,span)
      }
    }
    for (const cat of this.cats) cat.clip = undefined
    this.pair = undefined
  }

  start(request: Request) {
    const { action, who, intent } = request
    const clip: Clip = { ...request, age: 0, seconds: duration[action] }
    if (intent !== 'auto') {
      this.quietUntil = this.now + clip.seconds + 2.3
      this.nextPair = Math.max(this.nextPair,this.quietUntil + 1.2)
    }
    if (this.pair) this.endPair()
    if (who === 'both') this.pair = clip
    else {
      const index = who==='mage' ? 0 : 1
      this.cats[1-index].notice(this.cats[index])
    }
    for (const cat of this.cats) {
      if (who !== 'both' && who !== cat.id) continue
      cat.begin(clip)
      cat.nextSolo = this.now + clip.seconds + (cat.bold ? random(1.7,3.6) : random(2.9,5.6))
    }
    if (intent === 'auto') this.onAuto?.(request)
  }

  step(dt: number, opts: StageOptions) {
    this.now += dt
    const auto = opts.auto && opts.motion
    if (!auto && this.automatic) {
      if (this.pair?.intent === 'auto') this.endPair()
      for (const cat of this.cats) if (cat.clip?.intent === 'auto') cat.clip = undefined
    }
    this.automatic = auto
    if (this.pair) {
      const clip = this.pair
      clip.wand?.step(dt)
      clip.age += dt
      if (clip.wand?.held) {
        clip.age = Math.min(clip.age,clip.seconds*.21)
        this.quietUntil = this.now + clip.seconds + 1.6
      }
      if (clip.age >= clip.seconds) this.pair = undefined
    }
    for (const cat of this.cats) {
      if (!cat.clip) continue
      if (cat.clip.who !== 'both') cat.clip.age += dt
      if (cat.clip.age >= cat.clip.seconds) cat.clip = undefined
    }
    if (this.cats.some(cat => cat.stroking)) this.quietUntil = Math.max(this.quietUntil,this.now + 1.4)
    if (auto && this.now >= this.quietUntil && !this.pair) {
      if (this.now > this.nextPair && this.cats.every(cat => !cat.clip)) {
        const action = this.bag.next('friends',social)
        this.start({ action, who: 'both', intent: 'auto', variant: Math.random() })
        this.nextPair = this.now + duration[action] + random(7.4,12.5)
      } else if (this.nextPair - this.now > 2.6 && this.now > this.soloAfter) {
        for (const cat of this.cats) {
          if (cat.clip || cat.nextSolo > this.now) continue
          const action = this.bag.next(cat.id,idle[cat.id],cat.preference())
          if (this.cats.some(c => c.clip?.action === action)) { cat.nextSolo += .9; continue }
          this.start({ action, who: cat.id, intent: 'auto', variant: Math.random() })
          this.soloAfter = this.now + random(1.35,2.05)
          break
        }
      }
    }
    for (const cat of this.cats) cat.step(dt,opts.gaze ? this.pointer : undefined,opts.music,!opts.motion)
  }
}
