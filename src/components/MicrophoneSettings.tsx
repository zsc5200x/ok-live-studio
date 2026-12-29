import { useEffect, useRef } from 'react'
import { AudioLines, ChevronDown, ChevronRight, MessageSquareText, Mic, RefreshCw, Square, Volume2, VolumeX } from 'lucide-react'
import { useStudio } from '../core/studio'
import TalkSettings from './TalkSettings'
import { voices } from '../core/speechOptions'
import { readingStates } from '../core/microphoneTypes'
import { IconButton, Modal, Toggle } from './ui'

function Device({ output = false }: { output?: boolean }) {
  const { microphone: { state, bridge } } = useStudio()
  const choices = (output ? state.devices?.outputs : state.devices?.inputs) ?? []
  const device = output ? state.output : state.input
  const locked = state.pending || state.loading || state.mic || (output && state.speech)
  return <span className="select">
    <select aria-label={output ? '虚拟麦克风输出' : '真人麦克风输入'} disabled={!!locked || !choices.length}
      value={device?.id ?? ''} onChange={e => bridge.select(output ? 'output' : 'input', Number(e.target.value))}>
      {!choices.length && <option value="">{state.loading ? '正在查找设备…' : output ? '未找到 BlackHole 2ch' : '未找到实体麦克风'}</option>}
      {choices.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select>
    <ChevronDown />
  </span>
}

function Level({ channel, label }: { channel: 'mic' | 'voice' | 'out'; label: string }) {
  const { microphone: { bridge, state } } = useStudio()
  const ref = useRef<HTMLDivElement>(null)
  const enabled = channel === 'out' ? state.mic || state.speech : channel === 'mic' ? state.mic : state.speech
  useEffect(() => {
    const meter = ref.current!
    const paint = () => {
      const { levels } = bridge
      const value = enabled && performance.now() - levels.time < 400 ? levels[channel] : 0
      const pct = value > .001 ? Math.round(100 + Math.log10(value) * 100 / 3) : 0
      meter.style.setProperty('--level', pct + '%')
      meter.setAttribute('aria-valuenow', String(pct))
    }
    paint()
    if (!enabled) return
    const timer = window.setInterval(paint, 75)
    return () => window.clearInterval(timer)
  }, [channel, bridge, enabled])
  return <div ref={ref} className={'mix-meter ' + channel} role="meter" aria-label={label}
    aria-valuemin={0} aria-valuemax={100}><i /></div>
}

export default function MicrophoneSettings() {
  const { microphone: { state, bridge }, prefs, status, patch, close, open, speech, remoteMix } = useStudio()
  const { pending, mic, speech: sending, devices, input, output, loading } = state
  const active = mic || sending
  const track = prefs.channels.mic
  const muted = track.muted || !track.volume
  const unavailable = !output || !devices?.safe || status === 'paused' || !!pending || loading
  const cloud = prefs.speech.engine === 'tencent'
  const needsConsent = cloud && !speech.state.consent
  const choices: Record<string, string> = voices[prefs.speech.engine]
  const voice = choices[prefs.speech[prefs.speech.engine]]
  const offline = location.protocol === 'file:'
  useEffect(() => {
    if (!offline && !remoteMix) void bridge.refresh()
  }, [bridge, offline, !!remoteMix])

  const done = () => {
    if (pending) bridge.disable(pending)
    close()
  }
  const problem = state.error || (status === 'paused' ? '请先继续直播，再手动开启转发。'
    : devices && !devices.safe ? '请将 Mac 默认输出切换到实体扬声器或耳机，避免声音回流。'
    : devices && !output ? '请确认已安装 BlackHole 2ch，再刷新设备。' : '')
  const hint = needsConsent ? '先在 TTS 配置中授权腾讯云合成。' : speech.state.blocked || (speech.state.frozen ? '评论已暂停'
    : pending === 'speech' ? '正在连接虚拟麦克风…' : !sending ? '开启后自动朗读新评论并转发。'
    : !speech.state.connected ? '等待连接抖音直播间' : speech.state.phase === 'playing' ? '正在转发评论语音' : '等待新评论')
  const start = (source: 'mic' | 'speech') => {
    if (speech.state.preview) speech.reader.stop()
    bridge.enable(source)
  }
  const name = mic && sending ? '两路已连接' : mic ? '真人麦克风已连接' : sending ? '评论朗读已连接' : '未转发'
  return <Modal title="麦克风配置" onClose={done}>
    {offline ? <>
      <p className="muted">虚拟麦克风需要本机工作台服务。请在安装了 BlackHole 2ch 的 Mac 上打开服务版。</p>
      <div className="actions"><a className="btn primary" href="http://127.0.0.1:5173/" target="_blank" rel="noreferrer">打开本机工作台</a></div>
    </> : remoteMix ? <div className="microphone-settings">
      <section className="mix-destination" data-active="true">
        <div className="mix-caption"><AudioLines />BlackHole 2ch<span role="status">另一页控制转发</span></div>
        <small>如需用本页控制，请先在原页停止全部转发。切换后需手动开启。</small>
      </section>
      <Toggle label="真人麦克风" checked={remoteMix.mic} disabled onChange={() => {}} />
      <Toggle label="转发评论朗读" checked={remoteMix.reading !== 'off'} disabled onChange={() => {}}
        hint={readingStates[remoteMix.reading]} />
      <button type="button" className="mix-speech-link" aria-label="前往 TTS 配置" onClick={() => open('speech')}>
        <span>{cloud ? '腾讯云' : '本机'} · {voice}</span><span>TTS 配置<ChevronRight /></span>
      </button>
      <div className="actions"><small>本页可调整共享音量和朗读参数</small>
        <button className="btn primary" type="button" onClick={done}>完成</button>
      </div>
    </div> : <div className="microphone-settings">
      <section className="mix-destination" data-active={active}>
        <div className="mix-caption"><AudioLines />虚拟麦克风<span role="status">{pending ? '连接中…' : name}</span>
          <IconButton label="刷新音频设备" disabled={loading || !!pending} onClick={bridge.refresh}>
            <RefreshCw className={loading ? 'spin' : ''} />
          </IconButton>
        </div>
        <Device output />
        <Level channel="out" label="混合输出电平" />
        <small>{output ? '直播软件的麦克风也选 ' + output.name : '请在直播软件中选择相同的虚拟麦克风。'}</small>
      </section>
      {problem && <p className="error-text" role="alert">{problem}</p>}
      <section className="mix-input real">
        <TalkSettings />
        {prefs.talk.mode === 'manual' && <div className="mix-route">
          <Mic />
          <Toggle label="真人麦克风" checked={mic} disabled={!mic && (unavailable || !input)}
            onChange={on => on ? start('mic') : bridge.disable('mic')}
            hint={pending === 'mic' ? '请在 Mac 上确认麦克风权限…' : mic ? muted ? '已静音，设备仍开启' : '正在转发，关闭开关可释放设备。'
              : '开麦后，使用此虚拟麦克风的应用都能听到你说话。'} />
        </div>}
        {prefs.talk.mode !== 'local' && <Device />}
        <div className="mix-volume"><Volume2 />
          <input type="range" min="0" max="100" aria-label="真人麦克风音量" value={muted ? 0 : track.volume}
            onChange={e => patch({ channels: { ...prefs.channels, mic: { ...track, volume: e.target.valueAsNumber, muted: false } } })} />
          <span>{muted ? '已静音' : track.volume + '%'}</span>
        </div>
        <Level channel="mic" label="真人麦克风电平" />
      </section>
      <section className="mix-input speech">
        <div className="mix-route">
          <MessageSquareText />
          <Toggle label="转发评论朗读" checked={sending} disabled={!sending && (unavailable || needsConsent || !!speech.state.blocked)}
            onChange={on => on ? start('speech') : bridge.disable('speech')} hint={hint} />
        </div>
        <button type="button" className="mix-speech-link" disabled={!!pending} aria-label="前往 TTS 配置" onClick={() => open('speech')}>
          <span>{cloud ? '腾讯云' : '本机'} · {voice}</span><span>TTS 配置<ChevronRight /></span>
        </button>
        <Level channel="voice" label="评论朗读电平" />
        {sending && <small className="mix-only"><VolumeX />评论仅送到 {output?.name}，电脑不外放</small>}
      </section>
      <div className="mix-options">
        <Toggle label="人声优先" checked={state.priority} onChange={bridge.prioritize} hint="说话时自动降低评论音量" />
      </div>
      <div className="actions">
        {(active || pending) ? <button className="btn destructive" type="button" onClick={bridge.stop}>
          <Square />{pending && !active ? '取消连接' : '停止全部转发'}</button>
          : <small><VolumeX />评论仅走虚拟麦克风</small>}
        <button className="btn primary" type="button" onClick={done}>{pending ? '取消并关闭' : '完成'}</button>
      </div>
    </div>}
  </Modal>
}
