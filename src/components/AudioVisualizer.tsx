import { useEffect, useLayoutEffect, useRef } from 'react'
import { AudioLines, ChevronDown, Laptop, Mic, MicOff, RefreshCw, SlidersHorizontal } from 'lucide-react'
import type { WaveStyle } from '../core/model'
import { useStudio } from '../core/studio'
import { useWaveMicrophone } from '../core/waveMicrophone'
import TalkSettings from './TalkSettings'
import { talkKeyName } from '../core/talkKey'
import { paintParticles, type ParticleOptions } from './particleWave'
import { IconButton, Modal } from './ui'

const styles: Record<WaveStyle, string> = {
  bars: '粒子浪潮',
  mirror: '镜像点阵',
  ribbon: '双重流光',
}
const order = Object.keys(styles) as WaveStyle[]

function Particles({ style, gain, motion, levels, analyser }: ParticleOptions) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => paintParticles(ref.current!, { style, gain, motion, levels, analyser }),
    [style, gain, motion, levels, analyser])
  return <canvas className="wave-canvas" ref={ref} aria-hidden="true" />
}

export default function AudioVisualizer() {
  const { prefs, patch, dialog, open, close, notify } = useStudio()
  const manual = prefs.talk.mode === 'manual'
  const mix = prefs.talk.mode === 'mix'
  const holdLabel = '按住 ' + talkKeyName(prefs.talk.key, true)
  const { style, gain } = prefs.wave
  const mic = useWaveMicrophone()
  const { active, linked, pending, muted, paused, source, levels, analyser } = mic
  const disabled = !active && !pending && (mic.busy || paused)
  const action = pending ? '取消麦克风收音' : linked ? active ? '暂停麦克风律动' : '恢复麦克风律动'
    : active ? '停止麦克风收音' : '开启麦克风收音'
  const state = pending || mic.busy ? '连接中' : paused ? '已暂停' : !active ? linked ? '恢复律动' : '开启收音'
    : muted ? '已静音' : '真人麦'
  const idle = !linked && !active && !pending
  const macStart = idle && mic.mac
  const retryScan = macStart && !mic.scanning && !mic.inputs.length
  const mainAction = !manual ? '按住说话设置' : idle && mic.lastMac ? '用 Mac 收音' : action
  const permission = mic.permission === 'denied' ? '权限被阻止' : mic.permission === 'granted' ? '已获网站权限'
    : mic.permission === 'prompt' ? '等待授权' : ''
  const hint = linked ? action + ' · 不影响原有收音和转发' : action + ' · 仅在本机分析'
  // 拖动灵敏度滑杆时继续沿用当前波形和衰减，不重建画布。
  const sensitivity = useRef(gain)
  useLayoutEffect(() => { sensitivity.current = gain }, [gain])
  const options = { style, gain: sensitivity, motion: prefs.motion, levels, analyser }
  const choose = (key: WaveStyle) => patch({ wave: { ...prefs.wave, style: key } })

  function handleCardClick() {
    if (!active) return mic.toggle()
    const next = order[(order.indexOf(style) + 1) % order.length]
    choose(next)
    notify('声波样式 · ' + styles[next])
  }

  return <section className="visualizer" aria-label="声音律动" data-source={active ? source : 'idle'}>
    <div className="data-heading">
      <h2><AudioLines />声音律动</h2>
      <div className="wave-actions">
        <button type="button" className={'wave-listen-btn' + (active && !muted && !paused ? ' live' : '')}
          aria-label={mainAction} aria-pressed={active} title={!manual ? holdLabel + ' 说话 · ' + (mix ? '转发到 BlackHole' : '仅本机') : idle && mic.lastMac ? '用 Mac 收音 · 仅在本机分析' : hint}
          disabled={disabled} onClick={mic.toggle}>
          {active && muted ? <MicOff /> : <Mic />}{!manual && idle && !disabled ? holdLabel : idle && mic.lastMac && !disabled ? mainAction : state}
        </button>
        <IconButton label="声波设置" onClick={() => open('visualizer')}><SlidersHorizontal /></IconButton>
      </div>
    </div>
    <button type="button" className={'wave-card' + (active && !muted && !paused ? ' active' : '')}
      aria-label={active ? '切换声波样式' : !manual ? '设置按住说话' : linked || pending || mic.lastMac ? '点击' + mainAction : '点击接入真人麦克风'}
      disabled={disabled} onClick={handleCardClick}>
      {dialog !== 'visualizer' && <Particles {...options} />}
    </button>

    {dialog === 'visualizer' && <Modal title="声音律动设置" onClose={close}>
      <div className="wave-preview"><Particles {...options} /></div>
      <TalkSettings />
      {mix ? <div className="wave-input">
        <div><strong>{active ? '正在转发人声' : mic.busy ? '正在连接' : '松键关麦'}</strong>
          <small>真人麦克风 → BlackHole 2ch</small></div>
        <button type="button" className="btn subtle" onClick={() => open('microphone')}>麦克风配置</button>
      </div> : <>
        {idle && mic.issue && <div role="alert" className="wave-issue">
          <strong>{mic.issue.title}</strong>
          <p>{manual && mic.issue.offerMac && mic.mac ? '核对下方的实体麦克风，点「用 Mac 收音」即可在本机测量音量。' : mic.issue.detail}</p>
          {mic.issue.offerMac && location.protocol === 'file:' &&
            <a href="http://127.0.0.1:5173/" target="_blank" rel="noreferrer">打开本机工作台</a>}
        </div>}
        {idle && mic.canUseMacMeter && <div className="wave-methods chips" role="group" aria-label="收音方式">
          <button type="button" aria-pressed={!mic.mac} onClick={() => mic.method(false)}>
            <Mic />浏览器
          </button>
          <button type="button" aria-pressed={mic.mac} onClick={() => mic.method(true)}>
            <Laptop />Mac 本机
          </button>
        </div>}
        <div className="wave-input">
          <div>
            <strong>{linked ? source === 'mixer' ? '跟随混音器' : '跟随已接入的麦克风'
              : mic.mac ? 'Mac 本机麦克风' : '浏览器麦克风'}
              {idle && !mic.mac && permission && <small className="wave-permission">{permission}</small>}
            </strong>
            {linked ? <small>{mic.device}</small> :
              <span className="select">
                <select aria-label="选择音频输入设备" value={mic.deviceId}
                  disabled={!mic.canSelect} onChange={e => mic.select(e.target.value)}>
                  {!mic.inputs.length && <option value="">{mic.scanning ? '正在查找设备…'
                    : mic.device || (mic.mac ? '暂无可用设备' : '自动选择实体麦克风')}</option>}
                  {mic.inputs.map(input => <option key={input.id} value={input.id}>{input.label}</option>)}
                </select>
                <ChevronDown />
              </span>}
          </div>
          {retryScan ? <button type="button" className="btn subtle" onClick={mic.refresh}>
            <RefreshCw />刷新设备
          </button> : !manual ? <small role="status">{active ? '正在收音' : pending ? '连接中…' : '已关麦'}</small> : <button type="button" className={macStart ? 'btn primary' : 'btn subtle'}
            aria-label={macStart ? '用 Mac 收音' : action} disabled={disabled || (macStart && mic.scanning)}
            aria-pressed={active} onClick={mic.toggle}>
            {active ? <MicOff /> : <Mic />}{pending ? '取消' : linked ? active ? '暂停律动' : '恢复律动'
              : active ? '停止收音' : mic.mac ? '用 Mac 收音' : '开启收音'}
          </button>}
        </div>
        <p className="muted">{paused ? '直播已暂停，继续后可以收音。' : active && muted ? '麦克风已静音，恢复声音后粒子会再次跳动。'
          : linked ? '只读取人声音量。暂停律动不会关闭麦克风或影响直播。'
          : mic.mac && pending ? '正在连接实体麦克风。若 Mac 弹出授权提示，请确认是否允许。'
          : mic.quiet ? '麦克风已连接，暂未检测到输入信号。请对着麦克风说话，若仍无反应，请检查设备上的静音键和接线。'
          : mic.mac ? '由 Mac 本机程序测量音量，只把音量数值传给本页。不录音、不外放、不转发。'
          : '仅在本机分析人声音量，不录音、不外放、不转发。'}</p>
      </>}
      <div className="wave-styles chips" role="group" aria-label="粒子样式">
        {order.map(key => <button key={key} type="button" aria-pressed={style === key} onClick={() => choose(key)}>
          {styles[key]}
        </button>)}
      </div>
      <div className="track-row">
        <div className="settings-row">起伏灵敏度<small>{gain}%</small></div>
        <div className="inline-field">
          <input type="range" min={50} max={300} step={10} aria-label="起伏灵敏度" value={gain}
            onChange={e => patch({ wave: { ...prefs.wave, gain: Number(e.target.value) } })} />
        </div>
      </div>
      <div className="actions"><button type="button" className="btn primary" onClick={close}>完成</button></div>
    </Modal>}
  </section>
}
