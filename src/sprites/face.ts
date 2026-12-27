import { type Painter, type Region, stamp } from './batch'
import type { Companion } from './behavior'
import { bone, clamp, mix, point, rotate, smooth, type Skin } from './math'

type Eye = [number, number, number, number, number]
const green: Eye[] = [[398,321,57,45,-.29],[560,266,39,46,-.30]]
const blue: Eye[] = [[205,273,45,39,.28],[362,318,53,43,.27]]
const identity: Skin = point

/**
 * 眼球视线在眼眶内有软限位，四角保持固定。闭眼时上下睑沿弧线相遇，
 * 裁掉眼睑覆盖的纹理区，保留虹膜圆度，最后由带弧度的睫毛覆盖。
 */
function drawEye(batch: Painter, cat: Companion, which: number, face: Skin, zoom: number, turn: number) {
  const { bold, pose: p, id, blink, lookX, lookY } = cat
  const [cx,cy,rx,ry,angle] = (bold ? green : blue)[which]
  const shut = clamp(Math.max(blink,cat.caress.value,which ? p.shutR : p.shutL))
  const c = Math.cos(angle), s = Math.sin(angle)
  const dx = lookX.value * rx * .16, dy = lookY.value * ry * .154
  const eye: Skin = (x,y) => {
    const u = ((x-cx)*c + (y-cy)*s) / rx
    const v = ((y-cy)*c - (x-cx)*s) / ry
    const influence = smooth(1.18,.37,u*u + v*v)
    const yLid = (u*u*.27 - .04) * ry
    const delta = shut * (yLid - v * ry)
    return face(x + dx * influence - s * delta, y + dy * influence * (1 - shut) + c * delta)
  }
  const crop: Skin = (x,y) => {
    const u = ((x-cx)*c + (y-cy)*s) / rx
    const v = ((y-cy)*c - (x-cx)*s) / ry
    const slide = (.27*u*u - .04 - v) * ry * shut * .93
    return point(x - s*slide, y + c*slide)
  }
  batch.mesh((id + (which ? '_eyeR' : '_eyeL')) as Region,eye,15,12,1 - smooth(.8,.99,shut),
    0xffffff,undefined,shut > .01 ? crop : undefined)
  const lash = ry * (shut - 1) * 1.13
  const lid = face(cx - s*lash,cy + 3 + c*lash)
  stamp(batch,'lid',lid,rx * 2.06 * zoom,ry * .8 * zoom,angle + turn,smooth(.15,.86,shut),bold ? 0x261a24 : 0x573436)
  const glint = eye(cx + rx * .32,cy + 12)
  const shine = Math.pow(.5 + .5 * Math.cos(cat.age * 2.6 + which * .83),4)
  stamp(batch,'drop',glint,7 * zoom,6.5 * zoom,turn,(1 - shut) * (.32 + shine * .49))
  if (p.glow > .1) stamp(batch,'shine',eye(cx-6,cy-14),26 * zoom,27 * zoom,turn,p.glow * (1-shut) * .86)
}

export function makeFace(cat: Companion, root: Skin, spine: Skin, zoom: number) {
  const { bold, pose: p, breath, fur, ears, sign, headX, headY, bounce, caress } = cat
  const joint = bold ? point(429,445) : point(292,425)
  const center = bold ? point(430,284) : point(295,294)
  const lip = bold ? point(528,367) : point(251,362)
  const earL = bold ? point(254,244) : point(208,154)
  const earR = bold ? point(505,141) : point(481,244)
  const base = spine(joint.x,joint.y)
  const pitch = p.pitch + headY.value * .28 - caress.value*.54
  const yaw = sign * p.yaw + headX.value * (.39 + caress.value*.66)
  const turn = sign * (p.tilt + p.lean * .7) + headX.value * (.086 + caress.value*.21) + Math.sin(cat.age * 1.39) * .016
  const target = point(base.x + yaw * 10,base.y + p.neck + pitch * 9 - caress.value*13 - breath * 3.5 + bounce.value * .72)
  const head = bone(identity,joint,target,turn,1 - .033 * yaw ** 2,1 - .022 * pitch ** 2)
  const left = rotate(identity,earL,ears[0].value)
  const right = rotate(identity,earR,-ears[1].value)
  const features: Skin = (x,y) => {
    // 头部的纵深场让鼻尖、眼睛与脸颊在转头时产生不同的位移。
    const dx = (x - center.x) / 274, dy = (y - center.y) / 208
    const depth = smooth(1.35,.38,dx*dx + dy*dy)
    const muzzle = clamp(1 - ((x-lip.x)/100)**2 - ((y-lip.y+35)/74)**2)
    const chin = smooth(lip.y - 6,lip.y + 45,y) * smooth(125,23,Math.abs(x-lip.x))
    return head(x + yaw * (depth * 15 + muzzle * 11), y + pitch * (depth * 12 + muzzle * 5) + 39 * chin * p.mouth)
  }
  const face: Skin = (x,y) => {
    const at = features(x,y)
    return root(at.x,at.y)
  }
  const skin: Skin = (x,y) => {
    const outside = x < center.x ? -1 : 1
    const ear = outside < 0 ? earL : earR
    const dx = (x-ear.x) * outside, dy = y-ear.y
    const weight = smooth(36,-102,dy - dx * .64) * smooth(-126,-18,dx)
    if (weight > 0) {
      const move = (outside < 0 ? left : right)(x,y)
      x = mix(x,move.x,weight)
      y = mix(y,move.y,weight)
    }
    const fluff = smooth(182,272,Math.abs(x-center.x)) * smooth(240,389,y)
    return face(x + outside * fluff * 66 * fur.value,y + 19 * fluff * fur.value)
  }
  return {
    mouth: features(lip.x,lip.y),
    crown: face(center.x,114),
    center: face(center.x,center.y),
    draw(batch: Painter) {
      const light = (x: number, y: number) => 1.006 + (x-.5) * (yaw * .092 + p.glow * .12 * sign) - (y - .45) * pitch * .045
      batch.mesh(bold ? 'mage_head' : 'fairy_head',skin,34,28,1,0xffffff,light)
      if (!bold) batch.mesh('fairy_tuft',rotate(face,point(108,410),fur.value * 1.31),6,5)
      else batch.mesh('mage_tuft',rotate(skin,point(215,313),fur.value * .64),5,4)
      for (let i = 0; i < 2; i++) drawEye(batch,cat,i,face,zoom,turn)
      const mouthTurn = turn + (bold ? -.31 : .29)
      const size = clamp(p.mouth)
      if (size > .025) {
        const at = face(lip.x,lip.y)
        const h = (6 + 63 * size) * zoom
        const spread = (29 + 44 * size) * zoom
        const open = point(at.x - Math.sin(mouthTurn) * h * .38,at.y + Math.cos(mouthTurn) * h * .38)
        stamp(batch,'mouth',open,spread,h,mouthTurn,smooth(.025,.14,size))
      }
      if (p.tongue > .035) {
        const at = face(lip.x,lip.y + 4)
        const turnLick = mouthTurn + .4 * Math.sin(10.6 * cat.age)
        const reach = 22 * p.tongue * zoom
        stamp(batch,'tongue',point(at.x-Math.sin(turnLick)*reach,at.y+Math.cos(turnLick)*reach),
          33*zoom,reach*2.65,turnLick,smooth(.035,.27,p.tongue))
      }
      if (p.blush > .01) {
        for (const [x,y] of (bold ? green : blue)) {
          stamp(batch,'glow',face(x,y + 61),108*zoom,53*zoom,mouthTurn,.45*p.blush,0xff7199)
        }
      }
    },
  }
}
