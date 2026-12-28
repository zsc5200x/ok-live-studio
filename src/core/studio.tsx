import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useSimulation } from './simulation'
import { readPreferences, savePreferences, useLibrary, type AccessibleMedia } from './storage'
import { useRecording } from './recording'
import { useCapture } from './capture'
import { usePlaybackMeter } from './playback'
import { useCommentSpeech } from './commentSpeech'
import { useMicrophone } from './microphone'
import { newSource, statusLabel, updateSource, visibleSource, type DialogId, type Preferences, type Scene, type Status } from './model'

function useController() {
  const [prefs, setPrefs] = useState(readPreferences)
  const [dialog, open] = useState<DialogId>(null)
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number>(0)
  const notify = useCallback((text: string) => {
    clearTimeout(toastTimer.current)
    setToast(text)
    toastTimer.current = window.setTimeout(() => setToast(''), text.length > 20 ? 5200 : 2500)
  }, [])
  useEffect(() => () => clearTimeout(toastTimer.current), [])
  const patch = useCallback((partial: Partial<Preferences>) => setPrefs(p => ({ ...p, ...partial })), [])
  const storeFailed = useRef(false)
  useEffect(() => {
    const saved = savePreferences(prefs)
    if (!saved && !storeFailed.current) notify('无法保存设置，当前修改仅在本次打开时有效')
    storeFailed.current = !saved
  }, [prefs, notify])
  const save = () => notify(savePreferences(prefs) ? '设置已保存到本机' : '保存失败，请检查浏览器的存储权限')
  const scene = prefs.scenes.find(s => s.id === prefs.current)!
  const source = visibleSource(scene)
  const library = useLibrary(notify)
  const media = library.find(source?.media)
  const [status, setStatus] = useState<Status>('offline')
  const capture = useCapture(scene.id, source?.id, source?.media, status === 'paused', notify)
  const updateScene = (next: Scene) => setPrefs(p => ({
    ...p, scenes: p.scenes.map(s => s.id === next.id ? next : s),
  }))
  const applyAsset = (asset: AccessibleMedia) => {
    capture.stopWindow()
    const kind = asset.type === 'video' ? 'video' : 'background'
    const layer = scene.sources.find(s => s.kind === kind && !s.locked) ?? newSource(kind)
    updateScene(updateSource(scene, { ...layer, media: asset.id, enabled: true, visible: true }, true))
    notify('已更换当前场景画面')
  }
  const chooseScene = (id: string) => {
    const selected = prefs.scenes.find(s => s.id === id)
    if (!selected) return
    patch({ current: id })
    notify('当前场景 · ' + selected.name)
  }
  const nextScene = () => chooseScene(prefs.scenes[(prefs.scenes.indexOf(scene) + 1) % prefs.scenes.length].id)

  const [elapsed, setElapsed] = useState(0)
  const timing = useRef({ since: 0, accumulated: 0 })
  const changeStatus = (next: Status) => {
    if (next !== 'live') microphone.bridge.stop()
    if (next === 'offline') { capture.stopAll(); speech.reader.enable(false) }
    const now = performance.now()
    const log = timing.current
    if (status === 'live') log.accumulated += now - log.since
    if (next === 'live') {
      if (status === 'offline') log.accumulated = 0
      log.since = now
    }
    setElapsed(Math.floor(log.accumulated / 1000))
    setStatus(next)
    notify(next === 'offline' ? '模拟直播已结束' : '模拟直播 · ' + statusLabel[next])
  }
  useEffect(() => {
    if (status !== 'live') return
    const timer = setInterval(() => {
      const { accumulated, since } = timing.current
      setElapsed(Math.floor((accumulated + performance.now() - since) / 1000))
    }, 250)
    return () => clearInterval(timer)
  }, [status])

  const { stats, system, cheer } = useSimulation(prefs.running, status === 'paused')

  const preview = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)
  const fullscreen = useCallback(async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {})
      setFull(false)
    } else if (full) setFull(false)
    else {
      try { await preview.current?.requestFullscreen() }
      catch { /* 部分浏览器只能在视口内放大 */ }
      setFull(true)
    }
  }, [full])
  useEffect(() => {
    const sync = () => setFull(!!document.fullscreenElement)
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) setFull(false) }
    document.addEventListener('fullscreenchange', sync)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      document.removeEventListener('keydown', key)
    }
  }, [])
  const record = useRecording(stage, prefs.ratio, library.save, notify, () => open('recordings'))
  const [audioPlaying, playAudio] = useState(false)
  const playback = usePlaybackMeter()
  const speech = useCommentSpeech(prefs.speech, prefs.channels.master, status, playback.watch, notify)
  const microphone = useMicrophone(speech.reader, prefs.channels.mic, prefs.channels.master, prefs.speech, notify)
  return {
    prefs, patch, save, notify, toast, dialog, open, close: () => open(null),
    scene, source, media, updateScene, applyAsset, chooseScene, nextScene, library,
    status, changeStatus, elapsed, stats, system, cheer, capture,
    stage, preview, full, fullscreen, record, audioPlaying, playAudio, playback, speech, microphone,
  }
}
type Controller = ReturnType<typeof useController>
const Studio = createContext<Controller | null>(null)
export function StudioProvider({ children }: { children: ReactNode }) {
  const state = useController()
  return <Studio.Provider value={state}>{children}</Studio.Provider>
}
export function useStudio() {
  const state = useContext(Studio)
  if (!state) throw new Error('工作台尚未初始化')
  return state
}
