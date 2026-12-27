import { type Painter, type Region, stamp } from './batch'
import type { Companion } from './behavior'
import { makeFace } from './face'
import { toy } from './motions'
import { angle, blend, bone, clamp, length, limbSkin, point, rotate, smooth, type Limb, type Point, type Skin } from './math'

const local: Skin = point
const bind = {
  mage: {
    hip: point(442,934), neck: point(536,532),
    front: [
      [point(607,602),point(627,686),point(595,768)],
      [point(401,651),point(435,782),point(492,916)],
    ] as Limb[],
    rear: [
      [point(321,707),point(284,829),point(363,907)],
      [point(552,662),point(596,801),point(603,894)],
    ] as Limb[],
    tail: [point(234,886),point(139,849),point(70,773),point(63,692),point(104,628),point(161,619)],
  },
  fairy: {
    hip: point(291,934), neck: point(224,504),
    front: [
      [point(156,623),point(182,770),point(187,904)],
      [point(319,630),point(294,775),point(286,908)],
    ] as Limb[],
    rear: [
      [point(112,638),point(74,764),point(124,891)],
      [point(434,642),point(486,777),point(391,905)],
    ] as Limb[],
    tail: [point(441,897),point(564,878),point(656,820),point(689,724),point(668,652),point(592,633)],
  },
}

function tailSkin(cat: Companion, base: Point): Skin {
  const { tail, sign, id, pose } = cat
  const rest = bind[id].tail
  // 六段串联的局部骨骼，先逐级正向解算，再按到骨心的距离加权蒙皮。
  const fk = [bone(local,rest[0],base,0)]
  const joints = [base]
  for (let i = 1; i < rest.length; i++) {
    const src = rest[i-1], end = rest[i]
    const theta = angle(src,end) + sign * (.45 * tail[i-1].value + .34 * tail[i].value - pose.push * .085)
    const radius = length(src,end)
    const joint = point(joints[i-1].x + Math.cos(theta)*radius,joints[i-1].y + Math.sin(theta)*radius)
    joints.push(joint)
    fk.push(bone(local,end,joint,theta - angle(src,end)))
  }
  const mixX = (x: number, next: number) => x + clamp(next-x,-(id==='mage'?34:100),id==='mage'?110:25)
  return (x,y) => {
    let sx=0, sy=0, weight=0
    for (let i=0; i<fk.length; i++) {
      const d2=(rest[i].x-x)**2 + (rest[i].y-y)**2
      const w=1 / (2200 + d2)**2
      const q=fk[i](x,y)
      sx+=q.x*w
      sy+=q.y*w
      weight+=w
    }
    // 尾巴贴近地面时逐渐卸去向下的位移，仍然保留长绒的弧度。
    const down=sy/weight-y
    const support = down > 0 ? smooth(733,974,y) : 0
    const tuck = smooth(717,934,y) * (id==='mage' ? 43 : 54) * pose.push
    return point(mixX(x,sx/weight),y + down*(1-support) - tuck)
  }
}

function chain(parent: Skin, child: Skin): Skin {
  return (x,y) => {
    const p = child(x,y)
    return parent(p.x,p.y)
  }
}

export function rig(cat: Companion) {
  const { pose: p, sign, bold, id, origin, breath, cloth, fur, jewel } = cat
  const def = bind[id]
  const hip = def.hip
  const zoom = 1 + p.depth * .145
  const dx = origin.x + sign * p.travel
  const dy = p.depth * 85 - p.lift
  const world: Skin = (x,y) => point(dx + hip.x + (x - hip.x) * zoom, dy + hip.y + (y - hip.y) * zoom)
  const localAt = (x: number,y: number) => point((x - dx - hip.x)/zoom + hip.x,(y - dy - hip.y)/zoom + hip.y)
  const compress = p.sink / (bold ? 486 : 509)
  const spine = rotate(local,hip,p.lean * sign,1 + .126 * compress + breath * .007,1 - compress + breath * .012)
  const chest = chain(world,spine)
  const face = makeFace(cat,world,spine,zoom)
  const badge = def.neck
  const mouth = world(face.mouth.x,face.mouth.y)
  const shoulder = (i: number) => {
    const pivot = def.front[i][0]
    return spine(pivot.x,pivot.y)
  }
  const arms = def.front.map((limb,i) => {
    const paw = limb[2]
    const reach = clamp(i ? p.otherReach : p.greet)
    const inner = !i
    const stride = p.stride * (inner ? 1 : -1)
    let goal = point(paw.x + sign * ((inner ? p.inX : p.outX) + stride * 78),
      paw.y + (inner ? p.inY : p.outY) - Math.max(0,stride) * 78)
    if (inner && p.wash > 0) {
      goal = blend(goal,point(face.mouth.x + 13 * sign,face.mouth.y + 66 + p.tongue * 9),p.wash)
    }
    if (reach > 0) {
      const play = cat.clip?.action === 'spar'
      const star = cat.clip?.intent==='play' ? toy(cat.clip) : undefined
      const meet = star ? localAt(star.x - sign*(inner ? 34 : -34),star.y + 42)
        : localAt(808 - sign * (play ? -12 : 40), play ? 495 : 560)
      // 爪子绕开鼻梁与眼睛，靠近脸时保持在脸颊外侧。
      if (star && cat.clip?.wand) {
        const margin = smooth(611,390,meet.y) * cat.clip.wand.weight
        const side = (inner ? 1 : -1)*sign
        const center = localAt(face.center.x,face.center.y)
        const limit = Math.max(0,246-side*(meet.x-center.x))
        meet.x+=side*limit*margin
        meet.y+=Math.max(0,center.y+16-meet.y)*.74*margin
      }
      goal = blend(goal,meet,reach)
    }
    const start = shoulder(i)
    const lift = smooth(840,565,goal.y)
    start.y -= 47 * lift
    start.x += sign * lift * (inner ? 11 : -16)
    const { skin, end, mid } = limbSkin(limb,start,goal,inner ? -1 : 1)
    const pad = inner ? p.pad : Math.max(p.otherReach,p.pad * p.push * .67 * smooth(764,599,goal.y))
    const roll = sign * (inner ? -.31 * p.pad : .14 * p.pad + .27 * p.otherReach)
    const wrist = bone(local,paw,end,roll,1 + .06 * pad,1 + .13 * pad)
    const suffix = (inner === bold) ? 'R' : 'L'
    const pawPoint = world(end.x,end.y)
    return {
      paw: pawPoint, mid: world(mid.x,mid.y),
      limb: chain(world,skin),
      wrist: chain(world,wrist), suffix, lift, roll, pad,
    }
  })

  function drawArm(batch: Painter,i: number, overlay = false) {
    const arm = arms[i]
    // 先绘制衣料内侧的前腿，抬爪时让前臂在披风和胸口前渐显。
    const raised = Math.max(smooth(.25,.78,arm.lift),i ? 0 : smooth(.12,.54,p.wash))
    if (overlay && !raised) return
    const opacity = overlay ? raised : 1
    const light = (x: number,y: number) => 1.015 - .121 * (1-y) - .062 * (x-.5)**2 + arm.pad*.062
    if (overlay) {
      const shade = point(arm.paw.x + 7,arm.paw.y + 20)
      stamp(batch,'glow',shade,131*zoom,116*zoom,arm.roll,.19*raised,0x1a0b23)
    }
    batch.mesh((id + '_arm' + arm.suffix) as Region,arm.limb,8,16,opacity,0xffffff,light)
    batch.mesh((id + '_paw' + arm.suffix) as Region,arm.wrist,4,4,opacity)
    if (overlay || raised<.1) stamp(batch,'pads',arm.paw,94*zoom,75*zoom,arm.roll,
      smooth(.26,.88,arm.pad)*opacity)
  }

  function rearLeg(batch: Painter,i: number) {
    const limb = def.rear[i]
    const paw = limb[2], side = i ? 1 : -1
    const stride = p.stride * side
    const base = spine(limb[0].x,limb[0].y)
    const goal = point(paw.x + side * (18*p.push + 25*compress) + 47*stride + (i ? p.rearRX : p.rearLX),
      paw.y - (i ? 22 : 35)*p.push - Math.max(0,-stride)*55 + (i ? p.rearRY : p.rearLY))
    const { skin, end } = limbSkin(limb,base,goal,i ? -1 : 1)
    const foot = bone(local,paw,end,.16 * side * p.push + stride*.18)
    batch.mesh((id + (i ? '_hipR' : '_hipL')) as Region,chain(world,skin),8,11)
    batch.mesh((id + (i ? '_footR' : '_footL')) as Region,chain(world,foot),4,4)
  }

  function wing(batch: Painter,i: number) {
    const side = i ? 1 : -1
    const flap = cat.wing[i].value
    const rear = bold === !!i
    const left = !i && bold
    const texture = bold ? (i ? 'mage_wingR' : 'mage_wingL') : 'fairy_wingR'
    const joint = bold ? point(i ? 574 : 285,i ? 465 : 510) : point(455,527)
    const anchor = !i && !bold ? point(176,529) : !bold ? point(438,510) : joint
    // 白菜的远翼在原画里被长绒挡住，用同款羽片作镜像绑定。
    const width = (!i && !bold ? -.49 : 1) * (1 - .21 * Math.abs(flap) + p.wing * .07)
    const sweep = bone(spine,joint,anchor,-side * flap,width,1-.087*p.sink/200)
    const bend: Skin = (x,y) => {
      const span = Math.abs(x-joint.x) / (left ? 265 : rear && bold ? 161 : 300)
      const bend = (flap + cat.wing[i].speed*.08) * span ** 2
      return sweep(x+side*6*bend, y + 124*bend + 19*span*Math.sin(cat.wingPhase - span*1.6))
    }
    batch.mesh(texture,chain(world,bend),11,9,rear ? .94 : 1,0xffffff,
      (u,v)=>1.022 + .081*Math.sin(cat.wingPhase - (u+v)*3.1) + p.glow*.17)
    const tip = bend(left ? 42 : bold ? 727 : 736,left ? 270 : bold ? 303 : 270)
    stamp(batch,'glow',world(tip.x,tip.y),126*zoom,128*zoom,0,.12 + p.glow*.25,0xb3ceff)
  }

  function costume(batch: Painter) {
    const fastener = chest(badge.x,badge.y)
    if (bold) {
      const cape: Skin = (x,y) => {
        const weight = smooth(518,867,y)
        const breeze = weight * (cloth.value * 164 + Math.sin(cat.age*3.7+y*.018)*9)
        return chest(x + breeze,y - weight * 60 * p.wing + (x-badge.x)*weight*cloth.value*.2)
      }
      batch.mesh('mage_cape',cape,18,14)
      batch.mesh('mage_collar',chest,10,6)
    } else {
      batch.mesh('fairy_bowL',rotate(chest,badge,cloth.value - fur.value*.49,1 + .036*breath),7,7)
      batch.mesh('fairy_bowR',rotate(chest,badge,cloth.value + fur.value*.63,1 - .022*breath),7,7)
    }
    batch.mesh(bold ? 'mage_clasp' : 'fairy_clasp',chest)
    const hanger = point(badge.x,badge.y + (bold ? 28 : 17))
    const crystal = rotate(chest,hanger,jewel.value + .047*Math.sin(cat.age*3.21),1,1 + p.push*.1)
    batch.mesh(bold ? 'mage_gem' : 'fairy_gem',crystal)
    const jewelAt = crystal(bold ? 544 : 214,bold ? 614 : 580)
    const flash = (.5 + .5 * Math.sin(cat.age*(bold ? 2.47 : 2.14) + (bold ? .7 : 3.1))) ** 8
    stamp(batch,'glow',jewelAt,185*zoom,189*zoom,0,.13 + flash*.16 + .35*p.glow,bold ? 0x72ceff : 0xf89cff)
    stamp(batch,'shine',jewelAt,(28+40*flash)*zoom,(36+41*flash)*zoom,.22,.38+flash*.52)
    stamp(batch,'glow',fastener,155*zoom,146*zoom,0,.17+p.glow*.4,0x97cbff)
  }
  const floor = point(hip.x + dx,949 + p.depth * 85)
  return {
    id, zoom, floor, mouth, head: face.center, crown: face.crown, paw: arms[0].paw, elbow: arms[0].mid,
    drawShadow(batch: Painter,active: boolean) {
      const hover = clamp(p.lift/165)
      const halo = world(hip.x,551)
      stamp(batch,'glow',halo,960*zoom,1120*zoom,0,.19+(active ? .08 : 0)+p.glow*.21,bold ? 0x6d8dff : 0xee92ff)
      stamp(batch,'glow',floor,(852+120*hover)*zoom,156*zoom,0,.82-.54*hover,0x0b0519)
      stamp(batch,'glow',floor,553*zoom,(44+64*hover)*zoom,0,.86-.7*hover,0x090510)
    },
    draw(batch: Painter) {
      const root = def.tail[0]
      const attach = spine(root.x,root.y)
      const tail = chain(world,tailSkin(cat,attach))
      if (bold) batch.mesh('mage_tail',tail,14,18)
      wing(batch,0)
      wing(batch,1)
      // 蹬地时收腹，前爪离开胸腹后能看到一段柔软的腹线。
      batch.mesh(bold ? 'mage_body' : 'fairy_body',(x,y) =>
        chest(x,y - smooth(628,913,y)*p.push*66),9,12,1,0xffffff,
        (u,v) => 1 - (.10 + .18*p.push)*smooth(.54,1,v) - .18*(u-.5)**2)
      batch.mesh(bold ? 'mage_neck' : 'fairy_neck',chest,6,4)
      rearLeg(batch,0)
      rearLeg(batch,1)
      if (!bold) batch.mesh('fairy_tail',tail,16,18)
      if (bold) batch.mesh('mage_chest',chest,8,6)
      drawArm(batch,1)
      drawArm(batch,0)
      if (!bold) batch.mesh('fairy_chest',(x,y) => {
        const weight = smooth(405,745,y)
        return chest(x+fur.value*weight*85, y+weight*fur.value*54)
      },13,12)
      costume(batch)
      face.draw(batch)
      drawArm(batch,1,true)
      drawArm(batch,0,true)
    },
  }
}
export type Skeleton = ReturnType<typeof rig>
