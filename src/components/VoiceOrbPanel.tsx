import { useEffect, useRef, type PointerEvent } from 'react'
import { Mic, MicOff, MonitorSpeaker, RotateCcw } from 'lucide-react'
import type { VoiceOrbMode, VoiceOrbPrefs } from '../core/model'
import { useStudio } from '../core/studio'
import { canUseSpeaker } from '../core/speaker'
import { OrbSourceSettings, useOrbSourceStatus } from './OrbSource'
import { Modal, Toggle } from './ui'
import { VoiceOrbEngine } from './voiceOrbEngine'

const modeLabels: Record<VoiceOrbMode, string> = {
  breath: '呼吸绽放',
  standby: '静默鹅卵石',
}

export default function VoiceOrbPanel() {
  const { prefs, dialog, open, status, scene, record, full, notify, orbAudio } = useStudio()
  const { voiceOrb } = prefs
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<VoiceOrbEngine | null>(null)
  const dragRef = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null)
  const pulseCountRef = useRef(0)

  const { source, speaker, analyser } = orbAudio
  const suspended = full || (!!dialog && dialog !== 'voiceOrb' && source === 'idle')

  const initialOpts = useRef({
    mode: voiceOrb.mode,
    motion: prefs.motion,
    droplet: voiceOrb.droplet,
    sensitivity: voiceOrb.sensitivity,
    suspended,
    analyser,
    speaker,
  })

  useEffect(() => {
    const engine = new VoiceOrbEngine(canvasRef.current!, initialOpts.current)
    engineRef.current = engine
    return () => {
      engine.dispose()
      engineRef.current = null
    }
  }, [])

  useEffect(() => {
    engineRef.current?.update({
      mode: voiceOrb.mode,
      motion: prefs.motion,
      droplet: voiceOrb.droplet,
      sensitivity: voiceOrb.sensitivity,
      suspended,
      analyser,
      speaker,
    })
  }, [voiceOrb.mode, voiceOrb.droplet, voiceOrb.sensitivity, prefs.motion, suspended, analyser, speaker])

  const triggerPulse = (strength = 1) => {
    pulseCountRef.current += 1
    if (canvasRef.current) canvasRef.current.dataset.pulse = String(pulseCountRef.current)
    engineRef.current?.triggerVoicePulse(strength)
  }

  // 点击、开播和切景保留独立反馈。音频始终由实测电平驱动。
  const prevRef = useRef({ status, sceneId: scene.id, recording: record.recording })
  useEffect(() => {
    const prev = prevRef.current
    prevRef.current = { status, sceneId: scene.id, recording: record.recording }
    if (!voiceOrb.react) return
    if (status !== prev.status && status === 'live') triggerPulse(1)
    else if (scene.id !== prev.sceneId) triggerPulse(0.85)
    else if (record.recording && !prev.recording) triggerPulse(0.9)
  }, [status, scene.id, record.recording, voiceOrb.react])

  function onPointerDown(e: PointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary || e.button !== 0) return
    dragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onPointerMove(e: PointerEvent<HTMLButtonElement>) {
    const cur = dragRef.current
    if (!cur || cur.id !== e.pointerId) return
    const dx = e.clientX - cur.x
    const dy = e.clientY - cur.y
    if (!cur.moved && Math.hypot(dx, dy) < 5) return
    if (!cur.moved && e.pointerType === 'touch' && Math.abs(dy) > Math.abs(dx) * 1.2) {
      dragRef.current = null
      return
    }
    cur.moved = true
    cur.x = e.clientX
    cur.y = e.clientY
    engineRef.current?.rotateBy(dx, dy)
  }

  function endDrag(e: PointerEvent<HTMLButtonElement>) {
    const cur = dragRef.current
    if (!cur || cur.id !== e.pointerId) return
    if (!cur.moved) return
    // 推迟一帧清空，避免拖拽松手紧接着触发 click 脉冲
    window.setTimeout(() => {
      if (dragRef.current === cur) dragRef.current = null
    }, 0)
  }

  return <section className="voice-orb-panel" data-live={status === 'live'} aria-label="三维液态语音球">
    <button
      type="button"
      className="voice-orb-stage"
      aria-label="语音球互动"
      title="双击设置声音来源和灵敏度"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={() => { dragRef.current = null }}
      onLostPointerCapture={() => { if (dragRef.current && !dragRef.current.moved) dragRef.current = null }}
      onClick={() => {
        if (dragRef.current?.moved) {
          dragRef.current = null
          return
        }
        dragRef.current = null
        triggerPulse(1)
      }}
      onDoubleClick={() => open('voiceOrb')}
    >
      <canvas
        ref={canvasRef}
        className="voice-orb-canvas"
        data-mode={voiceOrb.mode}
        data-listening={source !== 'idle'}
        data-source={source}
        aria-hidden="true"
      />
    </button>

    {dialog === 'orbSource' && <OrbSourceSettings />}
    {dialog === 'voiceOrb' && <VoiceOrbSettings
      onResetView={() => {
        engineRef.current?.resetView()
        notify('已重置语音球视角')
      }}
    />}
  </section>
}

function VoiceOrbSettings({ onResetView }: { onResetView: () => void }) {
  const { prefs, patch, close, capture, notify, open, orbAudio } = useStudio()
  const { device, selectOutput, ended } = orbAudio
  const { failed, hint } = useOrbSourceStatus()
  const { voiceOrb } = prefs
  const { sound, pending } = capture
  const sourceMode = !sound ? 'idle' : sound.from === 'mic' ? 'mic' : 'system'

  const update = (change: Partial<VoiceOrbPrefs>) => patch({ voiceOrb: { ...voiceOrb, ...change } })

  function stopCapture() {
    capture.stopSound()
    notify(sourceMode === 'mic' ? '已关闭麦克风' : '已停止电脑收音')
  }

  return <Modal title="语音球设置" onClose={close}>
    <p className="muted">球体跟随所选声音起伏。单击可触发绽放，拖动可旋转内核。</p>

    {canUseSpeaker && <div className="orb-speaker">
      <Toggle label={device && device.id !== 'built-in' ? '跟随所选设备' : '跟随内置扬声器'}
        hint={device ? hint : '开启后跟随内置扬声器，也可选择虚拟声卡等其他输出。'}
        checked={!!device} disabled={!!pending}
        onChange={on => selectOutput(on ? { id: 'built-in', name: '内置扬声器' } : undefined)} />
      <div className="orb-source-actions">
        <button type="button" className="btn subtle" onClick={() => open('orbSource')}>选择声音来源</button>
        {device && !sound && (ended || failed) && <button type="button" className="btn subtle" disabled={!!pending}
          onClick={() => selectOutput(device)}>{ended ? '恢复检测' : '重新连接'}</button>}
      </div>
    </div>}

    <div className="wave-source-picker">
      {prefs.talk.mode !== 'manual' ? <button type="button" className="btn subtle" onClick={() => open('visualizer')}>
        <Mic />按住说话设置
      </button> : <button
        type="button"
        className="btn subtle"
        aria-pressed={sourceMode === 'mic'}
        disabled={!!pending}
        onClick={() => sourceMode === 'mic' ? stopCapture() : void capture.start('mic')}
      >
        {sourceMode === 'mic' ? <MicOff /> : <Mic />}
        {sourceMode === 'mic' ? '停止麦克风收音' : '开启麦克风驱动'}
      </button>}
      <button
        type="button"
        className="btn subtle"
        aria-pressed={sourceMode === 'system'}
        disabled={!!pending}
        onClick={() => sourceMode === 'system' ? stopCapture() : void capture.start('system')}
      >
        <MonitorSpeaker />
        {sourceMode === 'system' ? '停止系统收音' : '接入系统音频'}
      </button>
    </div>

    <div className="settings-row">无输入形态
      <div className="chips">
        {(Object.entries(modeLabels) as [VoiceOrbMode, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={voiceOrb.mode === key}
            onClick={() => update({ mode: key })}
          >{label}</button>
        ))}
      </div>
    </div>

    <div className="track-row">
      <div className="settings-row">语音形变灵敏度<small>{voiceOrb.sensitivity}%</small></div>
      <div className="inline-field">
        <input
          type="range"
          min={50}
          max={260}
          step={5}
          aria-label="语音形变灵敏度"
          value={voiceOrb.sensitivity}
          onChange={e => update({ sensitivity: Number(e.target.value) })}
        />
      </div>
    </div>

    <Toggle label="悬浮亮红液滴" hint="保留玻璃球内右上方的孤立红色小液滴与强音分离液滴" checked={voiceOrb.droplet} onChange={droplet => update({ droplet })} />
    <Toggle label="联动直播状态与收音" hint="开播、切换场景、录制及实时收音时同步驱动形变" checked={voiceOrb.react} onChange={react => update({ react })} />

    <div className="actions">
      <button type="button" className="btn subtle" onClick={onResetView}><RotateCcw />重置视角</button>
      <button type="button" className="btn primary" onClick={close}>完成</button>
    </div>
  </Modal>
}
