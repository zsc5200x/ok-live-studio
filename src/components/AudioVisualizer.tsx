import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioLines, Mic, MicOff, MonitorSpeaker, SlidersHorizontal } from 'lucide-react'
import { type WaveStyle } from '../core/model'
import { useStudio } from '../core/studio'
import { IconButton, Modal } from './ui'

type AudioInput = { id: string; label: string }

const styleNames: Record<WaveStyle, string> = {
  bars: '流光频谱',
  mirror: '对称声纹',
  ribbon: '丝绸声波',
}

const BAR_COUNT = 30

function roundBar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
  ctx.fill()
}

export default function AudioVisualizer() {
  const { prefs, patch, dialog, open, close, notify, capture, status, setSoundGroove } = useStudio()
  const { style, gain } = prefs.wave

  const { sound, pending } = capture
  const mode = !sound ? 'idle' : sound.from === 'mic' ? 'mic' : 'system'
  const suspended = status === 'paused' || sound?.track.muted
  const analyser = suspended ? undefined : sound?.analyser
  const [inputs, setInputs] = useState<AudioInput[]>([])
  const [deviceId, setDeviceId] = useState('')
  const canvasRef = useRef<HTMLCanvasElement>(null)

  function stopCapture() {
    capture.stopSound()
    notify(mode === 'mic' ? '已关闭麦克风' : '已停止电脑收音')
  }

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return
    try {
      const list = await navigator.mediaDevices.enumerateDevices()
      const mics = list
        .filter(d => d.kind === 'audioinput')
        .map((d, idx) => ({ id: d.deviceId, label: d.label || '音频输入设备 ' + (idx + 1) }))
      setInputs(mics)
    } catch { /* 忽略设备枚举受限 */ }
  }, [])

  useEffect(() => {
    if (sound?.from !== 'mic') return
    const selected = sound.track.getSettings().deviceId
    if (selected) setDeviceId(selected)
    void refreshDevices()
  }, [sound, refreshDevices])

  // 无输入时只在尺寸或样式变化时重绘静止基线。
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let raf = 0
    let width = 0
    let height = 0
    let lastMeterUpdate = 0
    let grooveTimer = 0
    const bars = new Float32Array(BAR_COUNT)
    const peaks = new Float32Array(BAR_COUNT)
    const holds = new Uint8Array(BAR_COUNT)
    const freq = new Uint8Array(analyser?.frequencyBinCount ?? 0)
    const wave = new Float32Array(analyser?.fftSize ?? 0)
    const bins = Array.from({ length: BAR_COUNT + 1 }, (_, i) => {
      if (!analyser) return 0
      const hz = 45 * Math.pow(16000 / 45, i / BAR_COUNT)
      return Math.min(freq.length - 1, Math.round(hz * analyser.fftSize / analyser.context.sampleRate))
    })

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = Math.max(1, rect.width)
      height = Math.max(1, rect.height)
      const pw = Math.round(width * dpr)
      const ph = Math.round(height * dpr)
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw
        canvas.height = ph
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const draw = (now: number) => {
      const t = now * 0.001
      const boost = gain / 100
      const motionOn = prefs.motion
      if (analyser) {
        analyser.getByteFrequencyData(freq)
        analyser.getFloatTimeDomainData(wave)
        let sum = 0
        for (const sample of wave) sum += sample * sample
        const rms = Math.sqrt(sum / wave.length)
        const level = Math.min(1, Math.sqrt(Math.max(0, rms - .00025) * 2.5 * boost))

        // 对数频段呈现音色，时域能量控制整体高度。静音时不残留频谱动画。
        for (let i = 0; i < BAR_COUNT; i++) {
          const end = Math.max(bins[i] + 1, bins[i + 1])
          let peak = 0
          for (let b = bins[i]; b < end; b++) peak = Math.max(peak, freq[b])
          const spectral = Math.max(0, (peak - 16) / 239)
          const target = Math.min(1, .18 * level + .88 * spectral * Math.sqrt(level))
          const speed = target > bars[i] ? .55 : .18
          bars[i] = motionOn ? bars[i] + (target - bars[i]) * speed : target
          if (bars[i] < .001) bars[i] = 0
          if (bars[i] >= peaks[i] || !motionOn) {
            peaks[i] = bars[i]
            holds[i] = 10
          } else if (holds[i] > 0) holds[i]--
          else peaks[i] = Math.max(bars[i], peaks[i] - .03)
        }
        if (now - lastMeterUpdate > 95 && level > .32) {
          lastMeterUpdate = now
          setSoundGroove(true)
          clearTimeout(grooveTimer)
          grooveTimer = window.setTimeout(() => setSoundGroove(false), 1100)
        }
      }

      ctx.clearRect(0, 0, width, height)
      const padX = Math.max(10, width * 0.045)
      const padY = Math.max(8, height * 0.09)
      const usableW = Math.max(20, width - padX * 2)
      const usableH = Math.max(18, height - padY * 2)

      if (style === 'bars') {
        const baseLine = padY + usableH * (analyser ? .81 : .55)
        const maxBarH = usableH * 0.8

        // 背景流光包络丝带
        const bgGrad = ctx.createLinearGradient(0, baseLine - maxBarH, 0, baseLine)
        bgGrad.addColorStop(0, 'rgba(255, 108, 172, 0.20)')
        bgGrad.addColorStop(0.55, 'rgba(176, 120, 255, 0.14)')
        bgGrad.addColorStop(1, 'rgba(88, 206, 255, 0.02)')
        ctx.beginPath()
        ctx.moveTo(padX, baseLine)
        for (let i = 0; i < BAR_COUNT; i++) {
          const x = padX + (i / (BAR_COUNT - 1)) * usableW
          const y = baseLine - bars[i] * maxBarH * 0.92
          if (i === 0) ctx.lineTo(x, y)
          else {
            const prevX = padX + ((i - 1) / (BAR_COUNT - 1)) * usableW
            const prevY = baseLine - bars[i - 1] * maxBarH * 0.92
            const cx = (prevX + x) / 2
            ctx.quadraticCurveTo(prevX, prevY, cx, (prevY + y) / 2)
          }
        }
        ctx.lineTo(padX + usableW, baseLine)
        ctx.closePath()
        ctx.fillStyle = bgGrad
        ctx.fill()

        // 频谱光柱 + 悬浮峰值点 + 底部倒影
        const step = usableW / BAR_COUNT
        const barW = Math.max(2.5, Math.min(8.5, step * 0.58))
        const barGrad = ctx.createLinearGradient(0, baseLine - maxBarH, 0, baseLine)
        barGrad.addColorStop(0, '#ffc47b')
        barGrad.addColorStop(0.28, '#ff66a6')
        barGrad.addColorStop(0.66, '#b37aff')
        barGrad.addColorStop(1, '#58cfff')

        const reflGrad = ctx.createLinearGradient(0, baseLine, 0, height - 2)
        reflGrad.addColorStop(0, 'rgba(148, 122, 255, 0.24)')
        reflGrad.addColorStop(1, 'rgba(88, 207, 255, 0)')

        for (let i = 0; i < BAR_COUNT; i++) {
          const x = padX + i * step + (step - barW) / 2
          const bh = Math.max(3, bars[i] * maxBarH)
          ctx.fillStyle = barGrad
          roundBar(ctx, x, baseLine - bh, barW, bh, barW / 2)

          // 倒影
          const rh = Math.max(1.5, bh * 0.22)
          ctx.fillStyle = reflGrad
          roundBar(ctx, x, baseLine + 2, barW, Math.min(rh, height - baseLine - 3), barW / 2)

          // 悬浮峰值光点
          const py = baseLine - Math.max(bh + 2, peaks[i] * maxBarH + 3)
          ctx.fillStyle = peaks[i] > 0.62 ? '#ffd29a' : '#dfbfff'
          ctx.beginPath()
          ctx.arc(x + barW / 2, Math.max(padY - 2, py), Math.max(1.3, barW * 0.34), 0, Math.PI * 2)
          ctx.fill()
        }
      } else if (style === 'mirror') {
        const midY = height / 2
        const halfH = usableH * 0.48
        const step = usableW / BAR_COUNT
        const barW = Math.max(2.5, Math.min(8, step * 0.56))

        ctx.strokeStyle = 'rgba(205, 175, 255, 0.16)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(padX, midY)
        ctx.lineTo(padX + usableW, midY)
        ctx.stroke()

        const mirrorGrad = ctx.createLinearGradient(0, midY - halfH, 0, midY + halfH)
        mirrorGrad.addColorStop(0, '#ff72ad')
        mirrorGrad.addColorStop(0.32, '#b982ff')
        mirrorGrad.addColorStop(0.5, '#6ce0ff')
        mirrorGrad.addColorStop(0.68, '#b982ff')
        mirrorGrad.addColorStop(1, '#ff72ad')

        ctx.fillStyle = mirrorGrad
        for (let i = 0; i < BAR_COUNT; i++) {
          const x = padX + i * step + (step - barW) / 2
          const h = Math.max(4, bars[i] * halfH * 1.92)
          roundBar(ctx, x, midY - h / 2, barW, h, barW / 2)
        }
      } else {
        // 丝绸声波：三层谐波动态起伏曲线
        const midY = height / 2
        const ampScale = usableH * 0.48
        const layers = [
          { stroke: '#5cd4ff', fill: 'rgba(92, 212, 255, 0.15)', phase: 0, speed: 3.4, mult: 0.78, width: 2 },
          { stroke: '#b77eff', fill: 'rgba(183, 126, 255, 0.18)', phase: 1.7, speed: 4.3, mult: 0.96, width: 2.3 },
          { stroke: '#ff6ba9', fill: 'rgba(255, 107, 169, 0.14)', phase: 3.2, speed: 5.1, mult: 1.12, width: 2.2 },
        ]
        for (const layer of layers) {
          ctx.beginPath()
          const pts = 44
          for (let i = 0; i <= pts; i++) {
            const p = i / pts
            const idx = Math.min(BAR_COUNT - 1, Math.floor(p * (BAR_COUNT - 1)))
            const energy = bars[idx]
            const env = Math.sin(p * Math.PI)
            const waveOffset = Math.sin(p * 10 + (motionOn ? t * layer.speed : 0) + layer.phase)
            const x = padX + p * usableW
            const y = midY + waveOffset * energy * env * ampScale * layer.mult
            if (i === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.strokeStyle = layer.stroke
          ctx.lineWidth = layer.width
          ctx.lineCap = 'round'
          ctx.stroke()

          ctx.lineTo(padX + usableW, midY)
          ctx.lineTo(padX, midY)
          ctx.closePath()
          ctx.fillStyle = layer.fill
          ctx.fill()
        }
      }

      if (analyser) raf = requestAnimationFrame(draw)
    }

    const observer = new ResizeObserver(() => {
      resize()
      if (!analyser) draw(performance.now())
    })
    observer.observe(canvas)
    resize()
    draw(performance.now())
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(grooveTimer)
      setSoundGroove(false)
      observer.disconnect()
    }
  }, [gain, style, prefs.motion, analyser, setSoundGroove])

  function handleCardClick() {
    if (mode === 'idle') {
      void capture.start('system')
    } else {
      const order: WaveStyle[] = ['bars', 'mirror', 'ribbon']
      const next = order[(order.indexOf(style) + 1) % order.length]
      patch({ wave: { ...prefs.wave, style: next } })
      notify('声波样式 · ' + styleNames[next])
    }
  }

  const active = mode !== 'idle'
  const soundLabel = mode === 'mic' ? '麦克风' : '电脑声音'
  const choosing = pending === 'system' || pending === 'mic'

  return <section className="visualizer" aria-label="声音律动">
    <div className="data-heading">
      <h2><AudioLines />声音律动</h2>
      <div className="wave-actions">
        <button
          type="button"
          className={'wave-listen-btn' + (active ? ' live' : '')}
          aria-label={active ? mode === 'mic' ? '停止麦克风收音' : '停止电脑收音' : '开启电脑收音'}
          title={active ? '停止采集' + soundLabel : '选择共享来源，并勾选共享音频'}
          disabled={!!pending && !active}
          aria-pressed={active}
          onClick={() => active ? stopCapture() : void capture.start('system')}
        >
          {active ? <><i />{suspended ? '已暂停' : soundLabel}</> : <><MonitorSpeaker />{choosing ? '选择中' : '开启收音'}</>}
        </button>
        <IconButton label="声波设置" onClick={() => { void refreshDevices(); open('visualizer') }}>
          <SlidersHorizontal />
        </IconButton>
      </div>
    </div>

    <button
      type="button"
      className={'wave-card' + (active ? ' active' : '')}
      aria-label={active ? '切换声波样式' : '点击接入电脑声音'}
      disabled={!!pending && !active}
      onClick={handleCardClick}
    >
      <canvas ref={canvasRef} className="wave-canvas" aria-hidden="true" />
    </button>

    {dialog === 'visualizer' && <Modal title="声音律动设置" onClose={close}>
      <p className="muted">选择正在播放声音的标签页或整个屏幕，勾选共享音频。单独收音不会改变预览画面。声音只在本机分析，不录音、不上传。</p>

      <div className="wave-source-picker">
        <button
          type="button"
          className="btn subtle"
          aria-pressed={mode === 'mic'}
          disabled={!!pending}
          onClick={() => mode === 'mic' ? stopCapture() : void capture.start('mic', deviceId)}
        >
          {mode === 'mic' ? <MicOff /> : <Mic />}
          {mode === 'mic' ? '停止麦克风收音' : '开启麦克风收音'}
        </button>
        <button
          type="button"
          className="btn subtle"
          aria-pressed={mode === 'system'}
          disabled={!!pending}
          onClick={() => mode === 'system' ? stopCapture() : void capture.start('system')}
        >
          <MonitorSpeaker />
          {mode === 'system' ? '停止系统收音' : '采集系统音频'}
        </button>
      </div>

      {inputs.length > 0 && <div className="settings-row">输入设备
        <span className="select">
          <select
            disabled={!!pending}
            aria-label="选择音频输入设备"
            value={deviceId}
            onChange={e => {
              setDeviceId(e.target.value)
              if (mode === 'mic') void capture.start('mic', e.target.value)
            }}
          >
            {inputs.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </span>
      </div>}

      <div className="settings-row">波形样式
        <div className="chips">
          {(Object.entries(styleNames) as [WaveStyle, string][]).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={style === key}
              onClick={() => patch({ wave: { ...prefs.wave, style: key } })}
            >{label}</button>
          ))}
        </div>
      </div>

      <div className="track-row">
        <div className="settings-row">起伏灵敏度<small>{gain}%</small></div>
        <div className="inline-field">
          <input
            type="range"
            min={50}
            max={300}
            step={10}
            aria-label="起伏灵敏度"
            value={gain}
            onChange={e => patch({ wave: { ...prefs.wave, gain: Number(e.target.value) } })}
          />
        </div>
      </div>

      <div className="actions">
        <button className="btn primary" onClick={close}>完成</button>
      </div>
    </Modal>}
  </section>
}
