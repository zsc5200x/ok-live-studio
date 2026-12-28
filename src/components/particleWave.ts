import type { WaveStyle } from '../core/model'

export type ParticleOptions = {
  style: WaveStyle
  gain: { current: number }
  motion: boolean
  levels?: { mic: number; time: number }
  analyser?: AnalyserNode
}

const tau = Math.PI * 2
const clamp = (x: number) => Math.min(1, Math.max(0, x))

// 本机混音器提供人声峰值。浏览器轨道只在内存中取短时均方根，不读取系统声或混音频段。
function microphoneLevel({ levels, analyser, gain }: ParticleOptions) {
  const samples = new Float32Array(analyser?.fftSize ?? 0)
  return () => {
    let peak = 0
    if (levels) {
      if (performance.now() - levels.time < 400) peak = levels.mic
    } else if (analyser && analyser.context.state === 'running') {
      analyser.getFloatTimeDomainData(samples)
      let energy = 0
      for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i]
      peak = Math.sqrt(energy / samples.length) * 2.2
    }
    // 压低底噪，再压缩大音量，轻声和重音都保留可辨认的变化。
    return clamp(Math.log1p(Math.max(0, peak * gain.current / 170 - .002) * 85) / Math.log(18))
  }
}

function palette(ctx: CanvasRenderingContext2D, width: number, light: boolean) {
  const ramp = ctx.createLinearGradient(0, 0, width, 0)
  const colors = light
    ? ['#6bfff0', '#88edff', '#ded3ff', '#ffb9ef', '#ffa795']
    : ['#24ffd8', '#31baff', '#9966ff', '#ff56cd', '#ff906b']
  colors.forEach((color, i) => ramp.addColorStop(i / 4, color))
  return ramp
}

// 各层共用同一组初始坐标。零输入时所有点精确回到原位，没有循环播放的假声波。
function surface(ctx: CanvasRenderingContext2D, width: number, height: number, style: WaveStyle) {
  const columns = Math.min(166, Math.max(42, Math.round(width / 3.65)))
  const scale = Math.max(.72, Math.min(1.25, height / 132))
  const color = palette(ctx, width, false)
  const light = palette(ctx, width, true)
  let seed = 83
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const dust = Array.from({ length: Math.round(columns * 2.1) }, () => ({
    u: random(), offset: (random() - .5) * 2, size: .34 + random() * .76, velocity: random(),
  }))
  const dot = (x: number, y: number, r: number) => {
    ctx.moveTo(x + r, y)
    ctx.arc(x, y, r, 0, tau)
  }

  return (level: number, phase: number, jump: number, glow: number) => {
    ctx.clearRect(0, 0, width, height)
    const center = height * .5
    const amplitude = height * (.128 + .29 * level)
    const pulse = Math.min(1, level * 2.8)
    // 让重音保留在画面内，波峰接近边缘时逐渐减小位移。
    function limit(y: number) {
      const knee = .31 * height
      const extra = .135 * height
      if (Math.abs(y) < knee) return y
      return Math.sign(y) * (knee + extra * Math.tanh((Math.abs(y) - knee) / extra))
    }
    function wave(u: number, z: number) {
      const edge = Math.sin(Math.PI * u)
      const angle = tau * (u * 1.65 - .1) + z * 1.65 + level * Math.sin(phase) * .66
      const lift = Math.sin(angle * 1.58 - phase + z) * .17 + Math.cos(angle * .9 + phase) * .18
      return center + limit(edge * (
        amplitude * (Math.sin(angle) * .88 + Math.sin(angle * 1.8 + z) * .21 + level * lift)
        + z * height * .083 + level * height * .061 * Math.sin(phase * 2 + u * 18 + z)
      ))
    }

    // 远处的细粒和短促重音扬起的亮粒共用一组稳定的散点，避免逐帧闪烁。
    ctx.fillStyle = color
    for (let layer = 0; layer < 3; layer++) {
      ctx.globalAlpha = [.24, .45, .64][layer] + .24 * glow
      ctx.beginPath()
      for (let i = layer; i < dust.length; i += 3) {
        const { u, offset, size, velocity } = dust[i]
        const y = style === 'bars' ? wave(u, offset * .65) : center
        const reach = Math.sin(u * Math.PI) * (.15 + .075 * layer + .19 * level)
        const drift = Math.sin(phase + 10 * velocity) * level
        const dy = y + height * (offset * reach + drift * .075 - jump * velocity * .19)
        const fade = clamp(Math.min(dy, height - dy) / (.14 * height))
        if (fade > 0) dot(u * width + drift * 5, dy, size * scale * (.75 + .55 * glow) * fade)
      }
      ctx.fill()
    }

    if (style === 'mirror') {
      const count = Math.floor(columns * .72)
      const spacing = Math.max(3, height / 29)
      for (let side = -1; side <= 1; side += 2) {
        ctx.fillStyle = color
        ctx.globalAlpha = .75 + glow * .25
        ctx.beginPath()
        for (let i = 1; i < count; i++) {
          const u = i / count
          const a = u * tau
          const envelope = Math.sin(u * Math.PI) *
            (.65 + .22 * Math.cos(5 * a + Math.sin(phase) * pulse * 1.5) + .13 * Math.sin(13 * a - Math.sin(phase * 1.5) * pulse))
          const extent = limit(amplitude * 1.19 * envelope + jump * height * .05)
          for (let y = spacing; y < extent; y += spacing) {
            dot(u * width, center + side * y, scale * (1.43 - .45 * y / extent))
          }
        }
        ctx.fill()
      }
      ctx.fillStyle = light
      ctx.beginPath()
      for (let i = 1; i < count; i++) dot(i / count * width, center, scale * 1.4)
      ctx.fill()
    } else {
      const strands = style === 'ribbon' ? 2 : 1
      const rows = strands === 1 ? 17 : 8
      for (let strand = 0; strand < strands; strand++) {
        const position = (u: number, z: number) => strands === 1 ? wave(u, z) :
          center + limit(Math.sin(u * Math.PI) * (amplitude * Math.sin(u * tau * 2 + strand * Math.PI + Math.sin(phase) * pulse * 1.05 + z * .61)
            + z * height * .062))
        // 低亮度光晕沿着波面走，前缘仍能辨认出独立的圆点。
        ctx.beginPath()
        for (let i = 0; i <= columns; i++) {
          const u = i / columns
          ctx.lineTo(u * width, position(u, 0))
        }
        ctx.strokeStyle = color
        for (const weight of [26, 19, 13, 9, 6, 3]) {
          ctx.globalAlpha = (.016 + (26 - weight) * .0009 + glow * .016) * (strands === 1 ? 1 : .69)
          ctx.lineWidth = weight * scale
          ctx.stroke()
        }
        for (let row = 0; row < rows; row++) {
          const z = row / (rows - 1) * 2 - 1
          const focus = 1 - Math.abs(z)
          const ridge = focus > .83
          ctx.fillStyle = ridge ? light : color
          ctx.globalAlpha = Math.min(1, .2 + .7 * focus + .26 * glow) * (strand ? .85 : 1)
          ctx.beginPath()
          for (let i = 1; i < columns; i++) {
            const u = i / columns
            const taper = Math.pow(Math.sin(u * Math.PI), .53)
            const x = u * width + z * taper * width * .037
            const y = position(u, z)
            const radius = scale * (.48 + .55 * focus + .26 * glow) * (.16 + .84 * taper)
            dot(x, y, radius)
          }
          ctx.fill()
        }
      }
    }
    ctx.globalAlpha = 1
  }
}

export function paintParticles(canvas: HTMLCanvasElement, options: ParticleOptions) {
  const context = canvas.getContext('2d')
  if (!context) return
  const ctx = context
  const read = microphoneLevel(options)
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const connected = !!(options.levels || options.analyser)
  let draw: ReturnType<typeof surface>
  let raf = 0, previous = 0, level = 0, jump = 0, phase = 0
  let visible = true
  let lastGlow = -1

  function paint(resized = false) {
    const percent = String(Math.round(level * 100))
    if (canvas.dataset.level !== percent) canvas.dataset.level = percent
    const moving = options.motion && !reduced.matches
    // 减少动态效果时只需在亮度变化后重画。
    if (!moving && !resized && Number(percent) === lastGlow) return
    lastGlow = moving ? -1 : Number(percent)
    draw(moving ? level : 0, moving ? phase : 0, moving ? jump : 0, level)
  }
  function resize() {
    const { width, height } = canvas.getBoundingClientRect()
    if (!width || !height) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
    draw = surface(ctx, width, height, options.style)
    paint(true)
  }
  function frame(now: number) {
    raf = requestAnimationFrame(frame)
    if (!draw || now - previous < (reduced.matches || !options.motion ? 65 : level ? 15 : 30)) return
    const dt = Math.min(.09, (now - previous) / 1000)
    previous = now
    const target = read()
    if (!level && !target) return
    const delta = (target - level) * (1 - Math.exp(-dt / (target > level ? .034 : .15)))
    level += delta
    jump = Math.min(1, jump * Math.exp(-dt * 7) + Math.max(0, delta) * 1.9)
    phase += dt * level * 4.5
    if (!target && level < .012) level = phase = jump = 0
    paint()
  }
  function schedule() {
    cancelAnimationFrame(raf)
    if (connected && !document.hidden && visible) raf = requestAnimationFrame(frame)
  }
  const size = new ResizeObserver(resize)
  const viewport = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; schedule() })
  size.observe(canvas)
  viewport.observe(canvas)
  document.addEventListener('visibilitychange', schedule)
  resize()
  schedule()
  return () => {
    cancelAnimationFrame(raf)
    size.disconnect()
    viewport.disconnect()
    document.removeEventListener('visibilitychange', schedule)
  }
}
