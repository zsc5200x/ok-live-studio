import { arc, blend, clamp, mix, point, smooth, TAU, windowed } from './math'
import type { Wand } from './wand'

export type CatId = 'mage' | 'fairy'
export const names = { mage: '生菜🥬', fairy: '白菜' } as const
export const duration = {
  tilt: 2.15, wash: 3.15, stretch: 3.05, yawn: 2.86, rest: 4.7, pounce: 1.85, listen: 2.3,
  chin: 2.3, nuzzle: 2.45, knead: 3, wink: 1.75, wave: 2.16, flutter: 2.05, cheer: 2.23,
  look: 3.45, bump: 3.42, five: 2.7, chase: 4.55, spar: 3.32, curl: 4.45,
  taste: 2.88, catch: 2.63, share: 3.25, bait: 3.06, swipe: 2.8, spring: 2.66, wish: 3.28,
}
export type Action = keyof typeof duration
export type Intent = 'auto' | 'touch' | 'combo' | 'pet' | 'feed' | 'play' | 'resonate' | 'broadcast'
export type Clip = {
  action: Action
  intent: Intent
  who: CatId | 'both'
  age: number
  seconds: number
  variant: number
  wand?: Wand
}
export const social: Action[] = ['look','bump','five','chase','spar','curl']
export const choices: Record<Exclude<Intent, 'auto' | 'broadcast'>, Action[]> = {
  touch: ['wink','wave','flutter','chin'],
  combo: ['cheer','pounce','flutter'],
  pet: ['chin','nuzzle','knead','wink'],
  feed: ['taste','catch','share'],
  play: ['bait','swipe','spring'],
  resonate: ['five','bump','curl','wish'],
}
export const idle: Record<CatId, Action[]> = {
  mage: ['listen','tilt','pounce','wave','wash','stretch','yawn','rest','pounce','flutter'],
  fairy: ['tilt','wash','rest','listen','yawn','stretch','wash','wink','knead','pounce'],
}

// 星铃沿同一条轨迹驱动视线、前腕和吊线。两次下落各给一只猫出爪的机会。
export function toy(clip: Clip) {
  const t = clamp(clip.age / clip.seconds)
  const sign = clip.variant < .76 ? 1 : -1
  const height = clip.action==='swipe' ? 501 : clip.action==='spring' ? 312 : 386
  const u = smooth(.348,.625,t)
  const approach = windowed(t,.01,.29,.675,.92)
  const tap = Math.max(arc(t,.13,.52),arc(t,.45,.8))
  const tempo = Math.sin(TAU*t*2.4)
  const orbit = point(807 + sign*mix(-67,65,u)*approach + 149*tempo*(1-approach),
    114 + (height-114)*tap - 46*Math.sin(TAU*u))
  return clip.wand ? blend(orbit,clip.wand,clip.wand.weight) : orbit
}

// 所有通道相对于绑定姿势。正向横坐标朝向同伴，前爪按内侧、外侧命名。
export function neutral() {
  return {
    travel: 0, lift: 0, depth: 0, sink: 0, lean: 0, neck: 0, tilt: 0, yaw: 0, pitch: 0,
    gazeX: 0, gazeY: 0, focus: 0, shutL: 0, shutR: 0, mouth: 0, tongue: 0,
    earL: 0, earR: 0, wing: 0, wag: 0, stride: 0, push: 0,
    inX: 0, inY: 0, outX: 0, outY: 0, rearLX: 0, rearLY: 0, rearRX: 0, rearRY: 0,
    pad: 0, greet: 0, otherReach: 0, wash: 0, glow: 0, blush: 0,
  }
}
export type Pose = ReturnType<typeof neutral>
export const channels = Object.keys(neutral()) as (keyof Pose)[]

/** 动作的关键时间由双方共享，跟随者在预备和收势中采用不同节奏。 */
export function sample(clip: Clip, id: CatId): Pose {
  const p = neutral()
  const bold = id === 'mage'
  const t = clamp(clip.age / clip.seconds)
  const { action, variant } = clip
  const role = (variant < .76) === bold
  const delay = clip.who === 'both' && !role ? .095 : 0
  const u = clamp((t - delay) / (1 - delay))
  const w = (a: number,b: number,c: number,d: number) => windowed(u,a,b,c,d)
  const env = w(0,.24,.7,1)
  const cycle = (n: number, phase = 0) => Math.sin(TAU * (n * u + phase))
  const express = (amount: number) => {
    p.shutL = clamp(amount * (bold ? 1.07 : 1))
    p.shutR = clamp(amount * (bold ? 1 : 1.08))
  }
  const watch = (x: number,y: number,amount = env) => {
    p.gazeX = x * amount
    p.gazeY = y * amount
    p.focus = amount
  }
  const jump = (a: number,b: number,height: number) => {
    const air = arc(u,a,b)
    const load = w(a-.17,a-.06,a-.035,a+.06)
    const land = w(b-.04,b+.04,b+.06,Math.min(1,b+.21))
    p.sink += 80 * load + 88 * land - air * 22
    p.lift += height * air
    p.push += air
    p.wing += air * .94
    p.earL -= .2 * (load + land)
    p.earR -= .19 * (load + land)
    p.outY -= 73 * air
    p.inY -= 61 * air
    // 后爪错开蹬地和收膝，着地前先伸出负重侧。
    const tuck = arc(u,a+.055,b-.02)
    p.rearLX = -21*air
    p.rearLY = -29*(bold ? air : tuck)
    p.rearRX = 11*tuck
    p.rearRY = -39*(bold ? tuck : air)
    p.pitch += .36 * (land - air)
    return air
  }
  const approach = (x: number, weight: number) => {
    p.travel = x * weight
    p.stride = Math.sin(2 * Math.PI * weight) * Math.sin(Math.PI * weight)
    p.lift += 23 * Math.abs(p.stride)
  }
  switch (action) {
    case 'tilt':
    case 'listen': {
      const change = action === 'listen' ? smooth(.32,.52,u) : 0
      const aim = (variant < .5 ? 1 : -.79) * (1 - change * 1.65)
      watch(aim, -.6)
      p.tilt = (bold ? .31 : -.27) * aim * env
      p.yaw = aim * .84 * env
      p.neck = -24 * env
      p.earL = .24 * w(.12,.21,.3,.53)
      p.earR = .31 * w(.29,.39,.54,.75)
      p.inY = (bold ? -65 : -22) * env
      p.wag = .65 * env
      break
    }
    case 'wash': {
      p.wash = w(.02,.28,.77,.97)
      const lick = (.5 + .5 * cycle(4.75,-.32)) * w(.22,.32,.69,.79)
      p.neck = 44 * env + 18 * lick
      p.pitch = .84 * env
      p.tilt = (.19 + .04 * cycle(2)) * env
      p.lean = -.035 * env
      p.mouth = lick * .33
      p.tongue = lick
      p.earR = -.16 * env
      express(.96 * w(.23,.32,.67,.81))
      watch(.25,1)
      break
    }
    case 'stretch': {
      const reach = w(.04,.4,.64,.9), recover = arc(u,.67,.97)
      p.sink = 210 * reach - 26 * recover
      p.neck = 44 * reach - 18 * recover
      p.outX = -77 * reach
      p.inX = 85 * reach
      p.inY = (bold ? 159 : 40) * reach
      p.outY = 35 * reach
      p.rearLX = -35 * reach
      p.rearRX = 27 * reach
      p.rearRY = -16 * recover
      p.pitch = .72 * reach - .6 * recover
      p.wing = .84 * reach
      p.wag = 1.2 * reach
      p.tilt = -.105 * env
      p.earL = p.earR = -.32 * reach
      express(reach)
      break
    }
    case 'yawn': {
      const wide = w(.12,.49,.6,.82), squeeze = w(.03,.3,.67,.85)
      p.neck = -34 * wide + 26 * arc(u,.65,.98)
      p.pitch = -.95 * wide
      p.tilt = (bold ? .18 : -.13) * wide
      p.earL = -.27 * squeeze
      p.earR = -.34 * squeeze
      p.mouth = wide
      p.sink = 54 * arc(u,.55,1)
      p.wing = .3 * wide
      express(squeeze)
      break
    }
    case 'rest':
    case 'curl': {
      const duo = action === 'curl'
      const down = w(.1,.39,.77,.99)
      const nestled = duo ? windowed(t,.05,.32,.76,1) : 0
      approach(51, nestled)
      p.sink = (bold ? 222 : 240) * down
      p.neck = 38 * down
      p.lean = .035 * nestled
      p.tilt = (duo ? .105 : variant < .5 ? -.18 : .08) * down
      p.yaw = .4 * nestled
      p.pitch = .35 * down
      p.earL = -.31 * down
      p.earR = -.22 * down
      p.inX = 32 * down
      p.outX = -34 * down
      p.inY = (bold ? 151 : 23) * down
      p.outY = 22 * down
      p.blush = nestled
      express(w(.26,.41,.72,.88))
      if (!bold) p.shutL -= .56 * w(.52,.56,.61,.66)
      break
    }
    case 'pounce':
    case 'cheer':
    case 'flutter': {
      const flutter = action === 'flutter'
      const jumpHeight = flutter ? 67 : action === 'cheer' ? 137 : 163
      const air = jump(.23,flutter ? .78 : .67,jumpHeight * (bold ? 1 : .81))
      p.lean = .08 * env
      p.tilt = -.14 * cycle(1.15) * env
      p.inX = (flutter ? -24 : 70) * air
      p.outX = -95 * air
      p.inY -= 97 * air
      p.outY -= (flutter ? 45 : 140) * air
      p.wing += (flutter ? .81 : .44) * env
      p.wag = env
      p.pad = air
      p.mouth = .46 * air
      p.glow = env
      express(w(.64,.69,.73,.82))
      watch(.44,-.9)
      break
    }
    case 'chin':
    case 'nuzzle':
    case 'wink': {
      const snuggle = action === 'nuzzle', wink = action === 'wink'
      const rub = cycle(1.6,variant * .3)
      p.neck = (wink ? 4 : -37) * env
      p.pitch = (wink ? -.25 : -.86) * env
      p.tilt = (snuggle ? rub * .285 : wink ? -.255 : .145) * env
      p.yaw = (snuggle ? -.92 * rub : .28) * env
      p.lean = (snuggle ? .051 * rub : -.02) * env
      p.blush = env
      p.wag = .9 * env
      p.earL = -.37 * env
      p.earR = -.26 * env
      p.mouth = (wink ? .32 : .17 + .07 * cycle(2.2)) * env
      p.inY = (wink ? -123 : -21) * env
      p.pad = wink ? env : 0
      express(w(.105,.26,.68,.85))
      if (wink) {
        if (variant < .5) p.shutL = 0
        else p.shutR = 0
      }
      break
    }
    case 'knead': {
      const phase = cycle(bold ? 3.45 : 2.65)
      p.sink = (95 + Math.abs(phase) * 23) * env
      p.inY = ((bold ? 133 : -4) - 76 * Math.max(0, phase)) * env
      p.outY = -72 * Math.max(0, -phase) * env
      p.inX = 30 * env
      p.outX = -29 * env
      p.tilt = .075 * phase * env
      p.lean = .04 * phase * env
      p.pitch = .42 * env
      p.blush = env
      express(w(.12,.29,.72,.91))
      break
    }
    case 'wave': {
      p.inY = (bold ? -241 : -311) * env
      p.inX = (70 + cycle(2.6) * 43) * env
      p.pad = env
      p.lean = -.05 * env
      p.tilt = -.17 * env
      p.mouth = .36 * env
      p.wag = env
      p.earR = .2 * env
      break
    }
    case 'look':
    case 'bump':
    case 'five':
    case 'spar': {
      const meet = action === 'five', nose = action === 'bump', play = action === 'spar'
      const together = windowed(t,.035,.32,.72,.97)
      const round = windowed(t,.16,.37,.56,.80)
      const first = arc(t,.24,.49), second = arc(t,.48,.75)
      const attack = role ? first : second, dodge = role ? second : first
      const rub = Math.sin(TAU * (2 * t + (role ? 0 : .29))) * round
      approach(nose ? 50 : meet ? 43 : play ? 64 : 15, together)
      watch(1.12,meet ? .54 : .12, w(.01,.15,.81,.98))
      p.yaw = (nose ? .5 : 1) * env
      p.lean = (nose ? .017 : meet ? -.025 : .027) * env
      p.tilt = (nose ? .126 : meet ? -.11 : role ? .19 : .11) * env
      p.earL = (role ? .19 : -.19) * env
      p.earR = .12 * env
      p.wag = env * (play ? 1.2 : .43)
      if (nose) {
        p.neck = (role ? -23 : 33) * together + rub * 30
        p.tilt += .082 * rub
        p.blush = together
        express(w(.22,.32,.65,.82))
      } else if (meet) {
        // 击掌共用一个世界空间目标，接触前后两只猫的预备时间不同。
        p.greet = windowed(t,role ? .135 : .21,.415,.569,role ? .78 : .86)
        p.pad = p.greet
        p.sink = 53 * w(.04,.16,.23,.39) + 32 * arc(t,.56,.81)
        p.wing = round * .92
        p.glow = round
        p.mouth = round * .38
      } else if (play) {
        p.greet = attack * 1.03
        p.pad = attack
        p.sink = 69 * dodge
        p.tilt -= .21 * dodge
        p.lean -= .13 * dodge
        p.wing = attack
        p.lift += attack * 66
        p.push = attack
        p.inY = -70 * env
        express(dodge ** 3)
      } else {
        p.neck = (role ? 17 : -19) * round
        p.mouth = (role ? first : second) * .26
      }
      break
    }
    case 'chase': {
      const lap = smooth(.05,.93,t)
      const phase = TAU * lap
      const cross = .5 - .5 * Math.cos(phase)
      const lane = (role ? 1 : -1) * Math.sin(phase)
      const running = windowed(t,.06,.24,.72,.93)
      const steps = Math.sin(phase * 5 + (role ? 0 : 1.8)) * running
      p.travel = (bold ? 670 : 697) * cross + 62 * Math.sin(phase*2) * running
      p.depth = lane
      p.lean = .153 * Math.sin(phase)
      p.tilt = -.155 * steps
      p.stride = steps
      const gallop = Math.cos(phase*5 + (role ? .4 : 2.2))*running
      p.rearLX = 24 * gallop
      p.rearLY = -31 * Math.max(0,gallop)
      p.rearRX = -26 * gallop
      p.rearRY = -27 * Math.max(0,-gallop)
      p.inY = bold ? 103 * running : 0
      // 一只从星台后方腾空，另一只压低肩背穿过前景。
      const bound = Math.max(0,-lane) ** 3
      const duck = Math.max(0,lane) ** 3
      p.lift = 66 * Math.max(0,steps) + 221 * bound
      p.push = Math.max(bound,Math.abs(steps))
      p.sink = 47 * Math.max(0,-steps) + 164 * duck
      p.inY += 24 * duck - 86 * bound
      p.outY = 12 * duck - 117 * bound
      p.inX = 45 * bound
      p.outX = -61 * bound
      p.wing = running + .37*bound
      p.yaw = Math.sin(phase) * 1.25
      p.wag = running
      p.mouth = .29 * running
      watch(Math.sin(phase),lane * .7,env)
      break
    }
    case 'catch':
    case 'share':
    case 'taste': {
      const catchIt = action === 'catch', share = action === 'share'
      const bite = w(.28,.43,.48,.59)
      const chew = w(.44,.49,.73,.81)
      const nibble = .5 + .5 * cycle(6.25)
      const air = catchIt ? jump(.215,.575,102) : 0
      approach(share ? 58 : 12,env)
      p.pitch += mix(-.7,.68,smooth(.24,.46,u)) * env
      p.neck = 37 * bite + (13 + nibble * 17) * chew
      p.sink += (share ? 109 : 40) * env
      p.tilt = ((role ? .14 : -.14) + nibble * .085) * env
      p.mouth = Math.max(.78 * bite, nibble * .485 * chew)
      p.tongue = arc(u,.76,.91) * .79
      p.inX = -52 * env
      p.inY -= (bold ? 64 : 157) * env + 29 * air
      p.wash = (share ? .68 : .46) * bite
      p.blush = chew
      p.wag = chew
      express(w(.41,.49,.74,.87))
      watch(.66,mix(catchIt ? -.27 : .85,1,smooth(.17,.43,u)))
      break
    }
    case 'swipe':
    case 'spring':
    case 'bait': {
      const swipe = action === 'swipe', spring = action === 'spring'
      const end = toy(clip)
      const swing = clamp((end.x-808) / 131,-1.21,1.21)
      const beat = role ? arc(t,.17,.49) : arc(t,.44,.81)
      const reach = swipe ? Math.max(beat,arc(t,.62,.92) * .68) : beat
      const air = swipe ? 0 : jump(role ? .20 : .395,role ? .55 : .78,spring ? 157 : 95)
      approach(45,env)
      p.inY -= (bold ? 227 : 313) * reach
      p.greet = smooth(.13,.88,reach)
      p.inX = (121 - 55 * swing * (bold ? 1 : -1)) * reach
      p.pad = reach
      p.lean = .07 * reach
      p.tilt = .156 * swing * (bold ? 1 : -1) * env
      p.pitch -= (.48 + .22 * swing) * env
      p.yaw = swing * (bold ? 1 : -1) * env
      p.outX = -59 * air
      p.wing += .6 * reach
      p.mouth = .46 * reach
      p.wag = env
      watch(clamp((bold ? end.x-526 : 1026-end.x)/292,-1,1),clamp((end.y-299+air*111)/299,-1,1))
      if (clip.wand && clip.wand.weight>.001) {
        // 谁离星星近谁先出爪。跨过中线时，两只猫的注意力连续交接。
        const { time,weight }=clip.wand
        const near = bold ? smooth(1010,668,end.x) : smooth(629,956,end.x)
        const glance=clamp((bold ? end.x-491 : 1088-end.x)/331,-1,1)
        const high=smooth(492,114,end.y)
        const cycle=time*(bold ? .91 : .69)+(bold ? 0 : .56)
        const phase=cycle-Math.floor(cycle)
        const ready=windowed(phase,.01,.115,.17,.3)
        const bounce=arc(phase,.19,.76)
        const tap=windowed(phase,.16,.34,.55,.87)
        const paw=near*(.28+.72*tap)
        const rising=bounce*high*near
        const directed=neutral()
        directed.travel=near*Math.max(-.26,glance)*34
        directed.sink=near*high*(44*ready+39*arc(phase,.74,.97))
        directed.lift=rising*(bold ? 155 : 126)
        directed.push=rising
        directed.wing=near*.31+rising*.88
        const outside=smooth(.31,-.2,glance)
        directed.greet=paw*(1-outside)
        directed.otherReach=paw*outside
        directed.pad=directed.greet
        directed.inY=-directed.greet*(bold ? 139 : 186)
        directed.outY=-76*rising - directed.otherReach*133
        directed.lean=glance*.087*near
        directed.pitch=clamp((end.y-355)/374,-.87,.68)
        directed.tilt=glance*(bold ? .15 : .115)
        directed.yaw=glance*.83
        directed.earL=-.17*ready*near
        directed.earR=.12*near
        directed.wag=.42+near*.66
        directed.mouth=.29*rising
        directed.gazeX=glance
        directed.gazeY=clamp((end.y-296+directed.lift)/273,-1,1)
        directed.focus=1
        for (const channel of channels) p[channel]=mix(p[channel],directed[channel],weight)
      }
      break
    }
    case 'wish': {
      approach(44,env)
      const float = w(.14,.39,.64,.92)
      p.lift = (88 + cycle(1.3) * 28) * float
      p.wing = 1.33 * env
      p.push = float
      p.tilt = -.18 * env
      p.pitch = -.49 * env
      p.greet = .86 * float
      p.pad = float
      p.glow = env
      p.blush = env
      p.mouth = .32 * float
      express(w(.17,.38,.59,.76))
      watch(1,-.5)
      break
    }
  }
  return p
}
