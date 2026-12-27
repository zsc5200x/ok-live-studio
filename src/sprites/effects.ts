import { stamp, type Painter, type Region } from './batch'
import { arc, blend, clamp, length, point, random, smooth, TAU, windowed, type Point } from './math'
import { toy, type Clip } from './motions'
import type { Skeleton } from './rig'
import type { Director } from './behavior'

type Spark = {
  kind: Region; color: number; size: number; x: number; y: number; vx: number; vy: number
  gravity: number; turn: number; age: number; life: number
}
const honey = 0xffdc8d
const pink = 0xff99ca
const blue = 0x9acfff

function beam(batch: Painter, a: Point, b: Point, width: number, alpha: number, color: number) {
  const center = blend(a,b,.5)
  stamp(batch,'line',center,length(a,b)+1,width,Math.atan2(b.y-a.y,b.x-a.x),alpha,color)
}

export class Effects {
  private sparks: Spark[] = []
  private ripples: { center: Point; age: number }[] = []
  private recent = new WeakMap<Clip,number>()
  private drift = 0
  private delay = 0
  private lastLift = [0,0]
  private trail?: Point

  tap(center: Point) {
    this.ripples = [...this.ripples.slice(-2),{center,age:0}]
  }

  private emit(where: Point, total: number, hue: number, hearts = false, amplitude = 1) {
    for (let i = 0; i < total; i++) {
      const a = TAU * (i + Math.random()*.54) / total
      const speed = random(78,321) * amplitude
      const heart = hearts && i%3 === 0
      const kind = heart ? 'heart' : Math.random() < .59 ? 'shine' : 'drop'
      this.sparks.push({
        kind, color: heart ? 0xffffff : i%3 ? hue : 0xfff8e8,
        size: heart ? random(48,81) : kind==='shine' ? random(19,53) : random(7,17),
        x: where.x, y: where.y, vx: Math.cos(a)*speed, vy: Math.sin(a)*speed - 116,
        gravity: heart ? -32 : 214, turn: random(-.4,.4), age: 0, life: random(.58,1.1),
      })
    }
    if (this.sparks.length>70) this.sparks.splice(0,this.sparks.length-70)
  }

  private drawParticles(batch: Painter,dt: number) {
    for (let i=this.sparks.length-1; i>=0; i--) {
      const s = this.sparks[i]
      s.age+=dt
      if (s.age >= s.life) { this.sparks.splice(i,1); continue }
      const t = s.age/s.life
      s.x += s.vx*dt
      s.y += s.vy*dt
      s.vx *= Math.exp(-1.33*dt)
      s.vy += s.gravity*dt
      const alpha = windowed(t,0,.11,.49,1)
      const size = s.size * (1-.58*t)
      stamp(batch,'glow',s,size*2.9,size*2.9,0,.34*alpha,s.color)
      stamp(batch,s.kind,s,size,size,s.turn+(s.kind==='heart' ? .19 : .89)*t,alpha,s.color)
    }
    for (let i=this.ripples.length-1;i>=0;i--) {
      const ring = this.ripples[i]
      ring.age+=dt
      const u = ring.age/.51
      if (u>=1) { this.ripples.splice(i,1); continue }
      const radius = 208 * (1-(1-u)**3)
      stamp(batch,'ring',ring.center,radius,radius,0,.66*(1-u)**2,0xf7ceff)
    }
  }

  private feed(batch: Painter,clip: Clip,rigs: Skeleton[],particles: boolean,last: number) {
    const t = clip.age/clip.seconds
    for (const cat of rigs) {
      const bold = cat.id === 'mage'
      const delay = (clip.variant<.76) === bold ? 0 : .095
      const u = clamp((t - delay)/(1-delay))
      const weight = smooth(.05,.427,u)
      const size = windowed(u,0,.15,.379,.49)
      const dest = point(cat.mouth.x,cat.mouth.y + 16)
      const from = point(810,clip.action === 'share' ? 793 : 558)
      const pos = blend(from,dest,weight)
      const dir = bold ? 1 : -1
      const swing = arc(u,.03,.42)
      // 鱼干从两猫之间向上抛，绕到嘴角，不能横穿眼睛。
      pos.x += dir * swing * (clip.action === 'catch' ? 144 : 94)
      pos.y -= swing * (clip.action === 'catch' ? 197 : 57)
      const turn = dir * (.32 - .57*weight)
      if (particles) stamp(batch,'glow',pos,238*size,167*size,0,.43*size,honey)
      stamp(batch,'fish',pos,dir*119*size,67*size,turn)
      if (particles && u>=.434 && (last-delay)/(1-delay)<.434) this.emit(dest,7,honey,false,.61)
    }
  }

  behind(batch: Painter,clip?: Clip) {
    if (clip?.intent!=='play') return
    const t = clamp(clip.age/clip.seconds)
    const show = windowed(t,0,.12,.86,1)
    const end = toy(clip)
    const pull = clip.wand?.weight ?? 0
    const grip = point(811 + Math.cos(6*t)*187 + (end.x - 810)*.47*pull,-138)
    stamp(batch,'shine',grip,39*show,45*show,t*3,show*.84,0xffebc1)
    const hinge = point((end.x+grip.x)/2 + Math.sin(t*8)*108, end.y*.53)
    let prev = grip
    for (let j=1; j<=10; j++) {
      const u = j/10
      const q = blend(blend(grip,hinge,u),blend(hinge,end,u),u)
      beam(batch,prev,q,4.8,show*.82,0xffdec0)
      prev=q
    }
  }

  private play(batch: Painter,clip: Clip,particles: boolean) {
    const t = clamp(clip.age/clip.seconds)
    const show = windowed(t,0,.12,.86,1)
    const end = toy(clip)
    if (particles) {
      stamp(batch,'glow',end,288,274,0,show*.53,honey)
      if (!this.trail || length(this.trail,end)>64) {
        this.emit(end,1,honey,false,.3)
        this.trail=end
      }
    }
    const spin = Math.sin(t*TAU*2)*.64 + (clip.wand ? Math.sin(clip.wand.time*7)*.53*clip.wand.weight : 0)
    stamp(batch,'star',end,110*show,110*show,spin)
    stamp(batch,'shine',point(end.x-22,end.y-14),44*show,44*show,.46)
  }

  private link(batch: Painter,clip: Clip,rigs: Skeleton[],particles: boolean,last: number) {
    const t = clip.age / clip.seconds
    const [a,b] = rigs
    const highFive = clip.action === 'five'
    const affection = clip.action === 'bump' || clip.action === 'curl'
    const origin = blend(a.paw,b.paw,.5)
    const peak = blend(a.crown,b.crown,.5)
    peak.y -= 97
    const center = highFive || clip.action === 'spar' ? origin : peak
    const contact = highFive ? .434 : .37
    if (particles && t>=contact && last<contact) this.emit(center,highFive ? 16 : 11,affection ? pink : honey,affection)
    const light = windowed(t,.29,.448,.6,.79)
    if (particles && highFive) {
      stamp(batch,'glow',origin,225,225,0,light*.55,honey)
      stamp(batch,'shine',origin,light*86,light*88,t*2.44,light)
    }
    if (clip.intent !== 'resonate') return
    const power = windowed(t,0,.22,.72,.96)
    const at = highFive ? point(origin.x,origin.y - 147) : affection ? peak : point(808,335)
    const size = (69 + arc(t,.28,.67)*42) * power
    stamp(batch,'glow',at,size*3.7,size*3.7,0,.32*power,pink)
    stamp(batch,highFive ? 'star' : 'heart',at,size,size,Math.sin(t*TAU)*.16,power)
    if (!particles) return
    const pulse = arc(t,.33,.94)
    const scale = smooth(.3,.99,t)
    stamp(batch,'ring',at,178 + scale*694,178 + scale*694,0,.24*pulse,0xffc8ee)
    for (let j=0; j<13; j++) {
      const angle = j*TAU/13 + t*3
      const q = point(802+Math.cos(angle)*638,710+Math.sin(angle)*237+Math.cos(angle)*81-117*power)
      const r = (22+Math.sin(angle*4.2+t*28)*11)*power
      stamp(batch,'shine',q,r,r*1.18,angle*.21,.93,j%2 ? honey : 0xffc6ec)
    }
  }

  draw(batch: Painter, dt: number, director: Director, rigs: Skeleton[], particles: boolean) {
    const duo = director.pair
    if (!particles) {
      this.sparks.length = this.ripples.length = 0
    } else {
      this.drift+=dt
      if (this.drift>this.delay) {
        this.delay = random(.66,1.56)
        this.drift = 0
        this.emit(point(random(96,1534),random(28,874)),2,0xf6ceff,false,.18)
      }
    }
    for (const [i,cat] of director.cats.entries()) {
      const clip = cat.clip, skeleton = rigs[i]
      if (particles && this.lastLift[i]>6 && cat.pose.lift<=6 && cat.pose.sink>26) {
        this.emit(skeleton.floor,6,i ? pink : blue,false,.52)
      }
      this.lastLift[i] = cat.pose.lift
      if (!clip || clip === duo) continue
      const t = clip.age/clip.seconds, prev = this.recent.get(clip) ?? 0
      this.recent.set(clip,t)
      if (!particles || clip.intent==='auto') continue
      const pet = clip.intent==='pet'
      if (prev<.084 && t>=.084) this.emit(skeleton.crown, pet ? 8 : 7,i ? pink : blue,pet)
      if (prev<.42 && t>=.42 && clip.intent==='combo') this.emit(skeleton.paw,13,honey,true)
    }
    if (duo) {
      const t = duo.age/duo.seconds, last = this.recent.get(duo) ?? 0
      this.recent.set(duo,t)
      if (duo.intent==='feed') this.feed(batch,duo,rigs,particles,last)
      else if (duo.intent==='play') this.play(batch,duo,particles)
      else if (['five','spar','bump','curl','wish'].includes(duo.action)) this.link(batch,duo,rigs,particles,last)
      else if (particles && duo.intent==='broadcast' && t>=.22 && last<.22) {
        for (const cat of rigs) this.emit(cat.crown,8,honey,false,.8)
      }
    }
    if (particles) this.drawParticles(batch,dt)
  }
}
