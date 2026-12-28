import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { ChevronDown, Clapperboard, Expand, FlipHorizontal2, ImagePlus, Maximize2, Minimize2, Pause, Play, RefreshCcw, Shrink, Volume2, VolumeX } from 'lucide-react'
import { useStudio } from '../core/studio'
import { duration, ratios, type Ratio } from '../core/model'
import { IconButton, StatusTag, Uploader } from './ui'
import type { AccessibleMedia } from '../core/storage'

function WindowFeed({ track, fit }: { track: MediaStreamTrack; fit: 'contain' | 'cover' }) {
  const { capture, prefs, status, notify } = useStudio()
  const video = useRef<HTMLVideoElement>(null)
  const hidden = status === 'paused' || track.muted
  const { stopWindow } = capture
  useLayoutEffect(() => {
    const element = video.current!
    const stream = new MediaStream([track])
    element.srcObject = stream
    void element.play().catch(error => {
      if (error.name === 'AbortError' || element.srcObject !== stream) return
      stopWindow()
      notify('无法播放共享画面，请重新选择窗口')
    })
    return () => { element.srcObject = null }
  }, [track, stopWindow, notify])
  return <>
    <video ref={video} className="feed active" data-feed={hidden ? undefined : ''} data-mirror={prefs.mirror}
      style={{ objectFit: fit }} hidden={hidden} muted autoPlay playsInline disablePictureInPicture aria-label="实时共享画面" />
    {hidden && <div className="no-source"><Pause />{status === 'paused' ? '捕获已暂停' : '正在等待窗口画面'}</div>}
  </>
}

function Feed({ item, last, paused, onBlock, sound }: {
  item: AccessibleMedia; last?: boolean; paused: boolean; onBlock: () => void; sound: boolean
}) {
  const { prefs, notify, playback } = useStudio()
  const video = useRef<HTMLVideoElement>(null)
  const { master, music } = prefs.channels
  const routeToMusic = music.device === '视频原声'
  const volume = master.volume / 100 * (routeToMusic ? music.volume / 100 : 1)
  const silent = !sound || !!last || master.muted || (routeToMusic && music.muted) ||
    (master.device === '仅背景音乐' && !routeToMusic)
  useEffect(() => {
    if (video.current) return playback.watch(video.current)
  }, [item.id, playback.watch])
  useEffect(() => {
    const elem = video.current
    if (!elem) return
    elem.volume = volume
    elem.muted = silent
    if (paused || last) elem.pause()
    else void elem.play().catch(e => {
      if (e.name !== 'AbortError') onBlock()
    })
  }, [paused, volume, silent, last, onBlock])
  const data = {
    'data-feed': '', 'data-mirror': String(prefs.mirror),
    className: 'feed ' + (last ? 'previous' : 'active'),
    style: { objectFit: prefs.fit },
    onError: () => notify('素材载入失败，请检查本地文件'),
  }
  return item.type === 'video'
    ? <video {...data} ref={video} playsInline loop muted={silent} src={item.src} aria-label={item.name} />
    : <img {...data} src={item.src} alt={item.name} draggable={false} />
}

export default function LivePreview() {
  const { prefs, patch, scene, media, status, elapsed, preview, stage, full, fullscreen, nextScene,
    library, record, applyAsset, notify, toast, capture, source, sync } = useStudio()
  const [ratioOpen, toggleRatios] = useState(false)
  const [paused, setPaused] = useState(false)
  const [previous, setPrevious] = useState<AccessibleMedia>()
  const [current, setCurrent] = useState(media)
  const [videoSound, setVideoSound] = useState(false)
  const [filledWindow, setFilledWindow] = useState<string>()
  const windowTrack = capture.video
  const fit = windowTrack ? filledWindow === windowTrack.id ? 'cover' : 'contain' : prefs.fit
  function toggleFit() {
    const next = fit === 'cover' ? 'contain' : 'cover'
    if (windowTrack) setFilledWindow(next === 'cover' ? windowTrack.id : undefined)
    else patch({ fit: next })
    notify(next === 'contain' ? '完整显示画面' : '填满画面')
  }
  useEffect(() => {
    if (windowTrack) {
      setPrevious(undefined)
      setVideoSound(false)
    }
  }, [windowTrack])
  const effect = prefs.motion && prefs.transition !== 'cut' ? prefs.transition : 'cut'
  const speed = effect === 'cut' ? 0 : prefs.duration
  const blocked = useCallback(() => { setPaused(true); notify('请点击播放按钮继续预览') }, [notify])
  const [showBar, bar] = useState(false)
  const timer = useRef<number>(0)
  // 同步切换前后两层，保留视频当前帧，并避免快速切回时出现两个同名图层。
  if (current?.id !== media?.id) {
    setPrevious(media && speed ? current : undefined)
    setCurrent(media)
    setPaused(false)
    setVideoSound(false)
  }
  useEffect(() => {
    if (!previous) return
    const end = window.setTimeout(() => setPrevious(undefined), speed + 35)
    return () => clearTimeout(end)
  }, [previous, speed])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') toggleRatios(false) }
    document.addEventListener('keydown', esc)
    return () => { clearTimeout(timer.current); document.removeEventListener('keydown', esc) }
  }, [])
  useEffect(() => {
    if (full) {
      bar(true)
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => bar(false), 2200)
    }
  }, [full])
  function reveal() {
    bar(true)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => bar(false), 2400)
  }
  const video = !windowTrack && media?.type === 'video'
  return <section ref={preview} aria-label="直播画面预览" className={'preview ' + (full ? 'expanded ' : '') + (showBar || ratioOpen ? 'show-tools' : '')}
    onPointerMove={reveal} onTouchStart={reveal} onPointerLeave={() => { bar(false); toggleRatios(false) }}
    onDoubleClick={e => { if (!(e.target as Element).closest('button, .preview-toolbar')) void fullscreen() }}>
    <div ref={stage} className={'stage effect-' + (!windowTrack && previous ? effect : 'cut')} style={{
      '--aspect': ratios[prefs.ratio], '--speed': speed + 'ms',
    } as CSSProperties} onClick={() => { toggleRatios(false); reveal() }}>
      {windowTrack ? <WindowFeed track={windowTrack} fit={fit} /> : <>
        {previous && <Feed key={previous.id} item={previous} last paused sound={false} onBlock={blocked} />}
        {media && <Feed key={media.id} item={media} sound={videoSound} paused={paused || status === 'paused'} onBlock={blocked} />}
        {!media && library.ready && <div className="no-source"><Clapperboard />
          {source && sync !== 'local'
            ? <>当前浏览器没有这份素材<span>请在导入素材的浏览器中预览，或切换到内置场景</span></>
            : <>暂无可见画面<span>启用素材来源，或上传新的背景</span></>}
        </div>}
      </>}
    </div>
    <div className="preview-status">
      {status !== 'offline' && <span className="stage-badge"><StatusTag status={status} />{duration(elapsed)} · 模拟</span>}
      {record.recording && <span className="stage-badge"><i />录制中 {duration(record.recorded)}</span>}
    </div>
    {full && toast && <div className="toast">{toast}</div>}
    {video && paused && status !== 'paused' && <IconButton className="big-play" label="继续播放" onClick={() => setPaused(false)}><Play /></IconButton>}
    <div className="preview-toolbar" onPointerDown={e => { if (!(e.target as HTMLElement).closest('.ratio-selector')) toggleRatios(false) }}>
      {video && <>
        <IconButton label={paused ? '播放视频' : '暂停视频'} disabled={status === 'paused'} onClick={() => setPaused(!paused)}>
          {paused ? <Play /> : <Pause />}</IconButton>
        <IconButton label={videoSound ? '关闭视频原声' : '开启视频原声'} onClick={() => setVideoSound(!videoSound)}>
          {videoSound ? <Volume2 /> : <VolumeX />}</IconButton>
      </>}
      <span className="preview-name">{windowTrack ? '实时捕获' : scene.name}</span>
      <Uploader onAsset={applyAsset} label="更换直播背景" className="icon-button"><ImagePlus /></Uploader>
      <IconButton label="切换到下一场景" onClick={nextScene}><RefreshCcw /></IconButton>
      <IconButton label="水平镜像" aria-pressed={prefs.mirror} onClick={() => patch({ mirror: !prefs.mirror })}><FlipHorizontal2 /></IconButton>
      <IconButton label={fit === 'cover' ? '完整显示画面' : '填满画面'} onClick={toggleFit}>
        {fit === 'cover' ? <Shrink /> : <Expand />}
      </IconButton>
      <div className="ratio-selector">
        <button className="ratio-button" aria-label="调整预览比例" aria-expanded={ratioOpen} onClick={() => toggleRatios(!ratioOpen)}>
          {prefs.ratio}<ChevronDown />
        </button>
        {ratioOpen && <div className="ratio-menu">
          {(Object.keys(ratios) as Ratio[]).map(ratio => <button key={ratio} aria-pressed={ratio === prefs.ratio}
            onClick={() => { patch({ ratio }); toggleRatios(false); notify('预览比例 ' + ratio) }}>{ratio}</button>)}
        </div>}
      </div>
      <IconButton label={full ? '退出全屏' : '全屏预览'} onClick={fullscreen}>{full ? <Minimize2 /> : <Maximize2 />}</IconButton>
    </div>
  </section>
}
