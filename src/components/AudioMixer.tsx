import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { AudioLines, ChevronDown, Mic, MicOff, Music, Music2, Pause, Play, SlidersHorizontal, Volume2, VolumeX, X } from 'lucide-react'
import { channelNames, devices, type AudioTrack, type Channel } from '../core/model'
import { useStudio } from '../core/studio'
import { Heading, IconButton, Modal, Select, Uploader } from './ui'
import MicrophoneSettings from './MicrophoneSettings'

const channels: Channel[] = ['master','mic','music']
const colors = { master: '#ac79ff', mic: '#fa689d', music: '#61c6ef' }
const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)))
const deg = (n: number) => Math.PI * n / 180
const arc = 2 * Math.PI * 54 * .75

function useChannel(id: Channel) {
  const { prefs, patch, notify } = useStudio()
  const track = prefs.channels[id]
  const change = (data: Partial<AudioTrack>) =>
    patch({ channels: { ...prefs.channels, [id]: { ...track, ...data } } })
  const set = (value: number) => change({ volume: clamp(value), muted: false })
  function mute() {
    const muted = !track.muted
    if (!track.volume) change({ muted: false, volume: 30 })
    else change({ muted })
    notify(channelNames[id] + (muted && track.volume ? '已静音' : '已恢复声音'))
  }
  return { track, change, set, mute }
}

function Dial({ id }: { id: Channel }) {
  const { prefs, open, microphone } = useStudio()
  const { track, set, mute } = useChannel(id)
  const { volume, muted } = track
  const start = useRef({ x: 0, y: 0, volume: 0, circular: false, moved: false, pointer: -1 })
  const [dragging, draggingNow] = useState(false)
  const name = channelNames[id]
  const silent = muted || !volume
  const Icon = silent ? id === 'mic' ? MicOff : VolumeX : id === 'master' ? Volume2 : id === 'mic' ? Mic : Music
  const angle = 135 + volume * 2.7
  function press(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !e.isPrimary) return
    const el = e.currentTarget
    const center = (e.target as Element).closest('button')
    if (!center) {
      e.preventDefault()
      el.querySelector<HTMLElement>('.dial')?.focus({ preventScroll: true })
    }
    const capture = center ?? el
    capture.setPointerCapture(e.pointerId)
    const rect = el.getBoundingClientRect()
    const x = e.clientX - rect.left - rect.width/2, y = e.clientY - rect.top - rect.height/2
    start.current = { x: e.clientX, y: e.clientY, volume, circular: Math.hypot(x,y) > rect.width * .39, moved: false, pointer: e.pointerId }
    draggingNow(true)
    if (start.current.circular && id !== 'mic') setByPosition(e)
  }
  function setByPosition(e: PointerEvent<HTMLDivElement>) {
    const el = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - el.left - el.width / 2, y = e.clientY - el.top - el.height / 2
    const a = (Math.atan2(y, x) * 180 / Math.PI + 225) % 360
    set(a > 315 ? 0 : a / 2.7)
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const base = start.current
    if (base.pointer !== e.pointerId) return
    if (!base.moved && Math.hypot(e.clientX - base.x, e.clientY - base.y) < 3) return
    base.moved = true
    if (base.circular) setByPosition(e)
    else set(base.volume + (e.clientX - base.x + base.y - e.clientY) * 0.7)
  }
  function key(e: KeyboardEvent) {
    if (id === 'mic' && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      open('microphone')
      return
    }
    const options: Record<string, number> = {
      ArrowUp: volume + 1, ArrowDown: volume - 1, ArrowRight: volume + 1, ArrowLeft: volume - 1,
      PageUp: volume + 10, PageDown: volume - 10, Home: 0, End: 100,
    }
    if (e.key in options) { e.preventDefault(); set(options[e.key]) }
  }
  return <div className={'dial-wrap ' + id + (silent ? ' silent' : '') + (dragging ? ' dragging' : '')}
    style={{ '--tint': colors[id] } as CSSProperties} onPointerDown={press} onPointerMove={move}
    onPointerUp={e => {
      if (id === 'mic' && e.pointerId === start.current.pointer && !start.current.moved &&
          !(e.target as Element).closest('button')) open('microphone')
    }}
    onLostPointerCapture={() => { start.current.pointer = -1; draggingNow(false) }}>
    <div className="dial" role="slider" tabIndex={0} aria-label={name + '音量'}
      title={id === 'mic' ? '单击配置麦克风 · 拖动调节人声音量' : name + ' · 拖动调节音量'}
      aria-valuenow={volume} aria-valuetext={volume + '%' + (muted ? '，已静音' : '')} aria-valuemin={0} aria-valuemax={100}
      onKeyDown={key}>
      <svg viewBox="0 0 120 120" fill="none" aria-hidden="true">
        <g strokeWidth="3.3" strokeLinecap="round" transform="rotate(135 60 60)">
          <circle cx="60" cy="60" r="54" stroke="currentColor" opacity=".075" strokeDasharray={arc + ' 400'} />
          <circle cx="60" cy="60" r="54" stroke="currentColor" strokeDasharray={volume * arc/100 + ' 400'} />
        </g>
        <g className={id !== 'mic' && prefs.running && !silent ? 'level-ticks moving' : 'level-ticks'}>
          {Array.from({length: 48}, (_, i) => {
            const on = i < 48 * volume/100
            const height = i%4 === 0 ? 5 : 2.5
            return <line key={i} x1="60" x2="60" y1="24" y2={24 + height}
              transform={'rotate(' + (135 - i * 270/47) + ' 60 60)'}
              stroke="currentColor" strokeWidth={i%4 ? 1.1 : 1.7} opacity={on ? .85 : .13}
              style={on ? { animationDelay: -(i%7)*.21 + 's', animationDuration: (.6 + (i%5)*.2) + 's' } : {}} />
          })}
        </g>
        <circle cx={60 + Math.cos(deg(angle))*54} cy={60 + Math.sin(deg(angle))*54} r={id === 'music' ? 8 : 5.9} fill="#fff7e7" />
      </svg>
    </div>
    <IconButton label={name + (silent ? '取消静音' : '静音')} aria-pressed={silent}
      className={'mute' + (id === 'mic' && microphone.state.mic ? ' mic-on' : '')}
      onClick={e => { if (e.detail === 0 || !start.current.moved) mute() }}><Icon /></IconButton>
  </div>
}

function ChannelName({ id }: { id: Channel }) {
  const { prefs, open } = useStudio()
  const { volume, muted } = prefs.channels[id]
  return <button className={'channel-name ' + id} title={id === 'mic' ? '麦克风配置' : '选择' + channelNames[id] + '来源'}
    aria-label={id === 'mic' ? '麦克风配置' : undefined} aria-haspopup="dialog"
    onClick={() => open(id === 'mic' ? 'microphone' : 'mixer')}>
    <span>{channelNames[id]}<ChevronDown /></span>
    <small>{muted || !volume ? '已静音' : volume + '%'}</small>
  </button>
}

export default function AudioMixer() {
  const { prefs, dialog, open, close, patch, library, audioPlaying, playAudio, notify, playback, microphone, remoteMix } = useStudio()
  const { mic: real, speech: forwarding } = microphone.state
  const audio = useRef<HTMLAudioElement>(null)
  const file = library.find(prefs.musicId)
  const { music, master } = prefs.channels
  const volume = music.volume * master.volume / 10000
  const muted = music.muted || master.muted || master.device === '仅视频原声'
  useEffect(() => {
    if (audio.current) return playback.watch(audio.current)
  }, [file?.id, playback.watch])
  useEffect(() => {
    const el = audio.current
    if (!el) return
    el.muted = muted
    el.volume = volume
    if (!audioPlaying || music.device !== '本地音乐') { el.pause(); return }
    void el.play().catch(err => {
      if (err.name !== 'AbortError') { notify('无法播放，请检查本地音频'); playAudio(false) }
    })
  }, [volume, muted, music.device, audioPlaying, file, playAudio, notify])
  return <section className="module mixer" aria-label="音频混音器">
    <Heading title="混音器">
      {(real || forwarding) && <button type="button" className="mix-live" aria-label="停止全部转发"
        title="停止全部转发" onClick={microphone.bridge.stop}>
        <i />{real && forwarding ? '人声 + 评论' : real ? '已开麦' : '评论转发中'}<X />
      </button>}
      {remoteMix && <button type="button" className="mix-live remote" aria-label="查看其他页面的混音状态"
        title="另一页控制转发" onClick={() => open('microphone')}>
        <i />{remoteMix.reading !== 'off' ? remoteMix.mic ? '人声 + 评论' : '评论转发中' : remoteMix.mic ? '已开麦' : '连接中'}
      </button>}
      <IconButton label="音频来源设置" onClick={() => open('mixer')}><SlidersHorizontal /></IconButton>
    </Heading>
    <div className="mixer-board">
      <div className="mix-channel primary-channel"><Dial id="master" /><ChannelName id="master" /></div>
      <div className="mix-channel mic-channel"><ChannelName id="mic" /><Dial id="mic" /></div>
      <div className="mix-channel bg-channel"><Dial id="music" /><ChannelName id="music" /></div>
    </div>
    {file && <audio ref={audio} src={file.src} loop preload="metadata" />}
    {dialog === 'microphone' && <MicrophoneSettings />}
    {dialog === 'mixer' && <Modal title="音频混音器" onClose={close}>
      <p className="muted">主输出控制本地播放和评论朗读。麦克风音量只调节你说话的声音。</p>
      {channels.map(id => <TrackRow key={id} id={id} />)}
      {music.device === '本地音乐' && <div className="audio-files">
        <div className="inline-field">
          <Uploader label="导入本地音乐" types={['audio']} onAsset={m => { patch({ musicId: m.id }); playAudio(false) }} />
          {file && <IconButton label="取消选择音乐" onClick={() => { playAudio(false); patch({ musicId: undefined }) }}><X /></IconButton>}
          {file && <button className="btn subtle" onClick={() => playAudio(!audioPlaying)}>
            {audioPlaying ? <Pause /> : <Play />}{audioPlaying ? '暂停' : '播放'}
          </button>}
        </div>
        {library.local.filter(m => m.type === 'audio').map(m =>
          <button key={m.id} className="audio-file" aria-pressed={prefs.musicId === m.id}
            onClick={() => { patch({ musicId: m.id }); playAudio(false) }}><Music2 />{m.name}</button>)}
      </div>}
      {music.device === '视频原声' && <p className="muted">在预览工具栏中开启视频原声后，此旋钮将控制视频音量。</p>}
      <div className="actions"><button className="btn primary" onClick={close}>完成</button></div>
    </Modal>}
  </section>
}

function TrackRow({ id }: { id: Channel }) {
  const { track, change, set, mute } = useChannel(id)
  const { playAudio, open } = useStudio()
  return <div className="track-row">
    <div className="settings-row">{channelNames[id]}{id === 'mic'
      ? <button className="btn subtle" type="button" onClick={() => open('microphone')}>设备与转发<ChevronDown /></button>
      : <Select label={channelNames[id] + '来源'} choices={devices[id]} value={track.device}
        onChange={device => { change({ device }); if (id === 'music') playAudio(false) }} />}</div>
    <div className="inline-field">
      <IconButton label={channelNames[id] + '静音切换'} onClick={mute}>{track.muted ? <VolumeX /> : <AudioLines />}</IconButton>
      <input type="range" aria-label={'设置' + channelNames[id] + '音量'} value={track.volume} onChange={e => set(Number(e.target.value))} />
      <small>{track.muted ? '已静音' : track.volume + '%'}</small>
    </div>
  </div>
}
