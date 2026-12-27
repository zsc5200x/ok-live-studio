import { clamp, Spring, type Point } from './math'

/** 指针牵引的星铃有少量拖曳和回弹，松开后平滑交回自动轨迹。 */
export class Wand {
  private readonly horizontal: Spring
  private readonly vertical: Spring
  private readonly influence = new Spring()
  private target?: Point
  time = 0
  weight = 0
  x: number
  y: number

  constructor(at: Point) {
    this.horizontal = new Spring(this.x = at.x)
    this.vertical = new Spring(this.y = at.y)
  }
  get held() { return !!this.target }
  guide(pos?: Point) {
    this.target = pos && {
      x:clamp(pos.x,98,1520),
      y:clamp(pos.y,-22,803),
    }
  }
  step(dt: number) {
    this.time += dt
    this.weight = clamp(this.influence.step(this.held ? 1 : 0,dt,22,.98))
    if (this.target) {
      this.x = this.horizontal.step(this.target.x,dt,29,.76)
      this.y = this.vertical.step(this.target.y,dt,25,.82) + 6*Math.sin(this.time*6.4)
    }
  }
}
