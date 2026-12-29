import { useEffect, useRef, useState } from 'react'
import { AlertCircle, AudioLines, Cable, Check, ChevronDown, CirclePause, Headphones, Laptop, MonitorSpeaker, RefreshCw, Speaker } from 'lucide-react'
import type { OutputDevice } from '../core/outputDevices'
import { canUseSpeaker, listOutputs } from '../core/speaker'
import { useStudio } from '../core/studio'
import { Modal } from './ui'

const devices = {
  speaker: { icon: Speaker, label: '内置扬声器' },
  virtual: { icon: Cable, label: '虚拟声卡' },
  display: { icon: MonitorSpeaker, label: '显示器音频' },
  external: { icon: Headphones, label: '音频输出' },
}
const inputLabel = { mic: '麦克风', system: '共享音频', window: '窗口音频' }

export function useOrbSourceStatus() {
  const { prefs, capture, status, orbAudio } = useStudio()
  const { meter: { state }, device, source, ended } = orbAudio
  const manual = capture.sound && inputLabel[capture.sound.from]
  const name = manual ?? (state.phase === 'ready' ? state.name : device?.name) ??
    (source === 'local' ? '工作台播放' : source === 'virtual' ? '虚拟混音' : '自动跟随')
  const failed = ['missing', 'permission', 'unavailable'].includes(state.phase)
  const paused = !prefs.motion || !prefs.voiceOrb.react || status === 'paused' || (!!device && ended && !manual)
  function hint() {
    if (!prefs.motion) return '界面动效已关闭，请在工作台设置中开启。'
    if (!prefs.voiceOrb.react) return '请在语音球设置中开启「联动直播状态与收音」。'
    if (status === 'paused') return '直播已暂停，继续后自动恢复。'
    if (manual) return '正在跟随' + manual + '，切换来源会停止这路收音，保留预览画面。'
    if (device && ended) return '已随直播结束，可恢复检测或再次开播。'
    if (!device) return source === 'idle' ? '等待工作台播放声音' : '正在跟随' + name
    if (state.phase === 'ready') return '已连接 · ' + state.name + (state.isDefault ? '（默认输出）' :
      state.name === 'BlackHole 2ch' ? '' : '，请将声音播放到此设备。')
    if (state.phase === 'permission') return '请在 macOS 隐私与安全性中允许系统音频录制，再重试。'
    if (state.phase === 'missing') return '找不到「' + name + '」，请接回设备后重试或选择其他来源。'
    if (failed) return '暂时无法检测「' + name + '」，请检查本机音频服务。'
    return '正在连接「' + name + '」…'
  }
  return { name, failed, paused, hint: hint(), manual }
}

// 只读取已有电平，在卡片内显示音强。静音时不播放装饰性动画。
function OutputLevel({ showStatus = false }: { showStatus?: boolean }) {
  const { orbAudio: { speaker } } = useStudio()
  const ref = useRef<HTMLSpanElement>(null)
  const [audible, setAudible] = useState(false)
  useEffect(() => {
    const node = ref.current
    if (!node || !speaker) return
    let lastSound = -Infinity
    const draw = () => {
      const now = performance.now()
      const current = speaker.time > 0 && now - speaker.time <= 220
      if (showStatus) {
        if (current && speaker.rms >= .00032) lastSound = now
        setAudible(now - lastSound < 650)
      }
      const values = [speaker.low, speaker.mid, speaker.rms, speaker.high, speaker.mid]
      for (let i = 0; i < values.length; i++) {
        const strength = current ? Math.min(1, Math.sqrt(values[i] * 7)) : 0
        const bar = node.children[i] as HTMLElement
        bar.style.transform = 'scaleY(' + (.16 + .84 * strength) + ')'
      }
    }
    draw()
    const timer = window.setInterval(draw, 70)
    return () => window.clearInterval(timer)
  }, [speaker, showStatus])
  if (!speaker) return <AudioLines aria-hidden="true" />
  const bars = <span aria-hidden="true" ref={ref} className="output-level"><i /><i /><i /><i /><i /></span>
  return showStatus ? <span className="orb-signal" data-silent={!audible}>{bars}{audible ? '有声音' : '暂无声音'}</span> : bars
}

export function OrbSourceTile() {
  const { open, orbAudio } = useStudio()
  const { name, failed, paused, hint } = useOrbSourceStatus()
  const connecting = orbAudio.meter.state.phase === 'connecting'
  return <button type="button" className="source-tile orb-source-tile" aria-label="声音来源" aria-haspopup="dialog"
    data-connected={orbAudio.source !== 'idle'} data-error={failed} aria-description={name + '，' + hint}
    title={hint.includes(name) ? hint : name + ' · ' + hint} onClick={() => open('orbSource')}>
    <span className="source-line orb-tile-title">声音来源<ChevronDown /></span>
    <span className="source-line orb-tile-name">
      {failed ? <AlertCircle /> : paused ? <CirclePause /> : connecting ? <RefreshCw className="spin" /> : <OutputLevel />}
      <span>{name}</span>
    </span>
  </button>
}

export function OrbSourceSettings() {
  const { close, capture, orbAudio, open, prefs } = useStudio()
  const { selectOutput, device, ended, source } = orbAudio
  const { failed, hint, manual } = useOrbSourceStatus()
  const [outputs, setOutputs] = useState<OutputDevice[]>()
  const [problem, setProblem] = useState(false)
  const [revision, refresh] = useState(0)
  const busy = canUseSpeaker && !outputs && !problem
  useEffect(() => {
    if (!canUseSpeaker) return
    const controller = new AbortController()
    setProblem(false)
    setOutputs(undefined)
    void listOutputs(controller.signal).then(items => {
      if (!controller.signal.aborted) setOutputs(items)
    }).catch(() => { if (!controller.signal.aborted) setProblem(true) })
    const changed = () => refresh(n => n + 1)
    navigator.mediaDevices?.addEventListener('devicechange', changed)
    return () => {
      controller.abort()
      navigator.mediaDevices?.removeEventListener('devicechange', changed)
    }
  }, [revision])
  const waiting = !!capture.pending
  return <Modal title="声音来源" onClose={close}>
    <div className="orb-source-picker">
      <p className="muted">点击后语音球立即跟随所选设备。仅在本机检测，不改变播放去向。</p>
      <div className="orb-source-status" data-error={failed} data-active={source !== 'idle'}>
        {failed ? <AlertCircle /> : <OutputLevel showStatus />}
        <span role="status">{hint}</span>
        {device && !manual && (failed || ended) && <button type="button" onClick={() => selectOutput(device)} disabled={waiting}>
          {ended ? '恢复检测' : '重新连接'}
        </button>}
        {(!prefs.motion || !prefs.voiceOrb.react) && <button type="button"
          onClick={() => open(prefs.motion ? 'voiceOrb' : 'settings')}>去设置</button>}
      </div>
      <div className="orb-source-heading">
        <h3>本机输出设备</h3>
        {canUseSpeaker && <button type="button" aria-label="刷新输出设备" disabled={busy}
          onClick={() => refresh(n => n + 1)}><RefreshCw className={busy ? 'spin' : ''} />刷新</button>}
      </div>
      <div className="orb-options" role="group" aria-label="语音球声音来源" aria-busy={busy}>
        {!canUseSpeaker ? <p className="muted">请在 Mac 上打开本机服务版选择输出设备。也可在语音球设置里共享音频。</p>
          : busy ? <p className="muted" role="status">正在查找输出设备…</p>
          : problem ? <p className="error-text" role="alert">无法读取设备，请检查本机服务后刷新。</p>
          : !outputs?.length ? <p className="muted">没有检测到输出设备，连接设备后请刷新。</p>
          : outputs.map(output => {
            const { icon: Icon, label } = devices[output.kind]
            const selected = device?.id === output.id && !manual
            const sameName = outputs.filter(item => item.name === output.name)
            const suffix = sameName.length > 1 ? ' · ' + (sameName.indexOf(output) + 1) : ''
            return <button type="button" key={output.id} aria-pressed={selected} disabled={waiting}
              onClick={() => selectOutput(output)}>
              <Icon />
              <span>{output.name}{suffix}<small>{label}{output.isDefault && ' · 系统默认'}</small></span>
              {selected && <Check />}
            </button>
          })}
        <button type="button" aria-pressed={!device && !manual} disabled={waiting} onClick={() => selectOutput()}>
          <Laptop /><span>自动跟随<small>仅跟随工作台播放或本页虚拟混音</small></span>
          {!device && !manual && <Check />}
        </button>
      </div>
      {outputs?.some(item => item.kind === 'virtual' && item.name === 'BlackHole 2ch') && <p className="orb-virtual-note">
        选择 BlackHole 2ch 后，只有送到这张虚拟声卡的声音会带动球体。评论朗读仍只发往这里，不外放。
      </p>}
      <div className="actions">
        <button type="button" className="btn subtle" onClick={() => open('voiceOrb')}>语音球设置</button>
        <button type="button" className="btn primary" onClick={close}>完成</button>
      </div>
    </div>
  </Modal>
}
