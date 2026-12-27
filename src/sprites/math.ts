/** 绑定空间以原画像素为单位，角度为弧度，时间为秒。 */
export type Point = { x: number; y: number }
export type Skin = (x: number, y: number) => Point
export const point = (x = 0, y = 0): Point => ({ x, y })
export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const blend = (a: Point, b: Point, t: number) => point(mix(a.x, b.x, t), mix(a.y, b.y, t))
export const length = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)
export const angle = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x)
export const TAU = Math.PI * 2
export const random = (a: number, b: number) => mix(a, b, Math.random())
export function smooth(a: number, b: number, v: number) {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
export const windowed = (t: number, a: number, b: number, c: number, d: number) =>
  smooth(a, b, t) * smooth(d, c, t)
export const arc = (t: number, a: number, b: number) => {
  const u = clamp((t - a) / (b - a))
  return 4 * u * (1 - u)
}

/** 子骨骼先在父骨骼的坐标系中旋转，再继承整条祖先链的变换。 */
export function bone(parent: Skin, pivot: Point, target: Point, rotation = 0, sx = 1, sy = 1): Skin {
  const s = Math.sin(rotation), c = Math.cos(rotation)
  const a = c * sx, b = s * sx, d = c * sy, k = -s * sy
  const tx = target.x - pivot.x * a - pivot.y * k
  const ty = target.y - pivot.x * b - pivot.y * d
  return (x, y) => parent(a * x + k * y + tx, b * x + d * y + ty)
}
export const rotate = (parent: Skin, pivot: Point, rotation: number, sx = 1, sy = 1) =>
  bone(parent, pivot, pivot, rotation, sx, sy)

/** 半隐式阻尼弹簧。分段积分，避免丢帧或切到后台时物体爆跳。 */
export class Spring {
  speed = 0
  constructor(public value = 0) {}
  step(goal: number, dt: number, rate: number, damping = .83) {
    const count = Math.max(1, Math.ceil(dt * 120))
    const h = dt / count
    for (let i = 0; i < count; i++) {
      this.speed += ((goal - this.value) * rate * rate - 2 * damping * rate * this.speed) * h
      this.value += this.speed * h
    }
    return this.value
  }
  snap(goal: number) { this.value = goal; this.speed = 0 }
}

/**
 * 两段式 IK。目标投影到可达圆内，关节始终朝指定一侧弯曲。
 * 朝镜头抬爪时骨长采用屏幕投影长度，避免肘部翻转穿过胸骨。
 */
export function solveIK(start: Point, goal: Point, upper: number, lower: number, side: number) {
  const direction = angle(start, goal)
  const distance = clamp(length(start, goal), Math.abs(upper - lower) + .001, upper + lower - .001)
  const bend = Math.acos(clamp((upper ** 2 + distance ** 2 - lower ** 2) / (2 * upper * distance), -1, 1))
  const mid = point(start.x + upper * Math.cos(direction + side * bend),
    start.y + upper * Math.sin(direction + side * bend))
  const end = point(start.x + distance * Math.cos(direction), start.y + distance * Math.sin(direction))
  return { mid, end }
}

/** 把皮肤沿骨轴绑定到两关节，横截面保留厚度。 */
function segment(a: Point, b: Point, p: Point, q: Point): Skin {
  const u = (b.x - a.x) / length(a, b), v = (b.y - a.y) / length(a, b)
  const d = Math.max(.001, length(p, q))
  const c = (q.x - p.x) / d, s = (q.y - p.y) / d
  const scale = d / length(a, b)
  return (x, y) => {
    const along = ((x - a.x) * u + (y - a.y) * v) * scale
    const across = (y - a.y) * u - (x - a.x) * v
    return point(p.x + c * along - s * across, p.y + s * along + c * across)
  }
}
export type Limb = [Point, Point, Point]
export function limbSkin(bind: Limb, base: Point, goal: Point, side: number) {
  const [a, b, c] = bind
  const d = length(base, goal)
  const l1 = length(a, b), l2 = length(b, c)
  const projection = clamp(Math.max(d / (l1 + l2), Math.min(1, .09 + .91 * d / length(a,c))), .39, 1.09)
  const { mid, end } = solveIK(base, goal, l1 * projection, l2 * projection, side)
  const upper = segment(a, b, base, mid)
  const lower = segment(b, c, mid, end)
  const skin: Skin = (x, y) => blend(upper(x, y), lower(x, y), smooth(b.y - 54, b.y + 54, y))
  return { skin, mid, end }
}
