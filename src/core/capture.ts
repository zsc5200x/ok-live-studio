import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

type Input = 'window' | 'system' | 'mic'
type Sound = {
  from: Input
  track: MediaStreamTrack
  context: AudioContext
  analyser: AnalyserNode
}
type Selection = { video?: MediaStreamTrack; sound?: Sound }
type Request = { kind: Input; context?: AudioContext }

// 这些选项只是选择器提示。始终以用户选择后实际返回的轨道为准。
function displayOptions(windowPreview: boolean, withAudio: boolean) {
  return {
    video: windowPreview
      ? { displaySurface: 'window', frameRate: { ideal: 30 } }
      : { displaySurface: 'monitor' },
    audio: withAudio,
    systemAudio: 'include',
    windowAudio: windowPreview ? 'window' : 'system',
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
  }
}

function closeContext(context?: AudioContext) {
  if (context && context.state !== 'closed') void context.close().catch(() => {})
}

function release(old: Selection, next: Selection) {
  if (old.video && old.video !== next.video) {
    old.video.onended = old.video.onmute = old.video.onunmute = null
    old.video.stop()
  }
  if (old.sound && old.sound !== next.sound) {
    const { track, analyser, context } = old.sound
    track.onended = track.onmute = track.onunmute = null
    track.stop()
    analyser.disconnect()
    closeContext(context)
  }
}

function failure(kind: Input, error: unknown) {
  const name = error instanceof Error ? error.name : ''
  if (kind === 'mic') return name === 'NotFoundError' || name === 'OverconstrainedError'
    ? '未找到所选麦克风，请更换输入设备'
    : '无法接入麦克风，请检查设备和浏览器权限'
  if (name === 'AbortError') return '已取消共享'
  if (name === 'NotAllowedError') return '未获共享授权。如未出现选择框，请用桌面版 Chrome 打开工作台并检查录屏权限'
  if (name === 'NotReadableError') return '无法读取窗口，请检查系统录屏权限并确保目标窗口可见'
  if (name === 'NotFoundError') return '未找到可共享的画面，请先打开目标窗口'
  return '当前浏览器无法共享，请用桌面版 Chrome 打开工作台重试'
}

/** 只在当前页面持有轨道。窗口附带的声音跟随窗口，单独接入的声音可跨场景使用。 */
export function useCapture(sceneId: string, sourceId: string | undefined, mediaId: string | undefined,
  paused: boolean, notify: (message: string) => void) {
  const active = useRef<Selection>({})
  const request = useRef<Request | null>(null)
  const [selection, setSelection] = useState<Selection>({})
  const [pending, setPending] = useState<Input>()

  const commit = useCallback((next: Selection) => {
    release(active.current, next)
    active.current = next
    setSelection(next)
  }, [])

  const cancelPending = useCallback(() => {
    closeContext(request.current?.context)
    request.current = null
    setPending(undefined)
  }, [])

  const stopWindow = useCallback(() => {
    if (request.current?.kind === 'window') cancelPending()
    const { video, sound } = active.current
    if (video) commit({ sound: sound?.from === 'window' ? undefined : sound })
  }, [cancelPending, commit])

  const stopSound = useCallback(() => {
    cancelPending()
    commit({ video: active.current.video })
  }, [cancelPending, commit])

  const stopAll = useCallback(() => {
    cancelPending()
    commit({})
  }, [cancelPending, commit])

  // 切换场景或顶层素材时，在下一帧绘制、录制之前撤下临时窗口。
  useLayoutEffect(() => { stopWindow() }, [sceneId, sourceId, mediaId, stopWindow])
  useLayoutEffect(() => {
    if (selection.video) selection.video.enabled = !paused
    if (selection.sound) selection.sound.track.enabled = !paused
  }, [selection, paused])
  useEffect(() => {
    window.addEventListener('pagehide', stopAll)
    return () => {
      window.removeEventListener('pagehide', stopAll)
      closeContext(request.current?.context)
      request.current = null
      release(active.current, {})
      active.current = {}
    }
  }, [stopAll])

  const start = useCallback(async (kind: Input, deviceId?: string, windowAudio = true) => {
    if (request.current) return
    const devices = navigator.mediaDevices
    if (kind === 'mic' ? !devices?.getUserMedia : !devices?.getDisplayMedia) {
      notify(kind === 'mic' ? '当前浏览器不支持麦克风收音' : '此处无法共享，请用桌面版 Chrome 打开工作台')
      return
    }
    const pickingWindow = kind === 'window'
    const oldSound = active.current.sound
    const withAudio = !pickingWindow || (windowAudio && (!oldSound || oldSound.from === 'window'))
    const ticket: Request = { kind }
    request.current = ticket
    setPending(kind)
    let stream: MediaStream | undefined
    try {
      // 在同一次用户点击内唤起选择器和音频上下文，等待授权时保留旧画面。
      const choosing = kind === 'mic'
        ? devices.getUserMedia({ audio: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        } })
        : devices.getDisplayMedia(displayOptions(pickingWindow, withAudio))
      if (withAudio) {
        try {
          ticket.context = new AudioContext()
          if (ticket.context.state === 'suspended') void ticket.context.resume().catch(() => {})
        } catch { /* 仍然可以单独显示画面 */ }
      }
      stream = await choosing
      if (request.current !== ticket) return
      const video = pickingWindow ? stream.getVideoTracks().find(t => t.readyState === 'live') : active.current.video
      const audio = withAudio && stream.getAudioTracks().find(t => t.readyState === 'live')
      if (pickingWindow && !video) {
        notify('未获取到可用的窗口画面，请重新选择')
        return
      }
      const next: Selection = { video }
      if (pickingWindow && active.current.sound?.from !== 'window') next.sound = active.current.sound
      if (audio && ticket.context) {
        const context = ticket.context
        try {
          const analyser = context.createAnalyser()
          analyser.fftSize = 2048
          analyser.smoothingTimeConstant = .62
          analyser.minDecibels = -82
          analyser.maxDecibels = -12
          // 只接分析器，不连接扬声器，以免回声。
          context.createMediaStreamSource(new MediaStream([audio])).connect(analyser)
          next.sound = { from: kind, track: audio, analyser, context }
          ticket.context = undefined
        } catch { /* 音轨无法分析时仍允许显示窗口 */ }
      }
      const noSound = audio ? '无法分析声音，请检查浏览器音频支持' :
        kind === 'mic' ? '麦克风未提供音频' : '未收到声音，请选标签页或整个屏幕并勾选共享音频'
      if (!pickingWindow && !next.sound) {
        notify(noSound)
        return
      }
      const refresh = () => setSelection({ ...active.current })
      if (pickingWindow && video) {
        video.onmute = video.onunmute = refresh
        video.onended = () => {
          if (active.current.video !== video) return
          const { sound } = active.current
          commit({ sound: sound?.from === 'window' ? undefined : sound })
          notify('窗口共享已结束，已恢复场景画面')
        }
      }
      if (audio && next.sound?.track === audio) {
        audio.onmute = audio.onunmute = refresh
        audio.onended = () => {
          if (active.current.sound?.track !== audio) return
          commit({ video: active.current.video })
          notify('声音采集已结束')
        }
      }
      commit(next)
      if (pickingWindow) notify(!withAudio ? '已捕获窗口，沿用当前声音来源' :
        next.sound ? '已捕获窗口和共享音频' : '已捕获窗口。' + noSound)
      else notify(kind === 'mic' ? '已接入麦克风' : '已接入电脑声音')
    } catch (error) {
      if (request.current === ticket) notify(failure(kind, error))
    } finally {
      // 仅收音时立即丢弃画面，也清理用户切景后才返回的授权结果。
      for (const track of stream?.getTracks() ?? []) {
        if (track !== active.current.video && track !== active.current.sound?.track) track.stop()
      }
      closeContext(ticket.context)
      if (request.current === ticket) {
        request.current = null
        setPending(undefined)
      }
    }
  }, [commit, notify])

  return { ...selection, pending, start, stopWindow, stopSound, stopAll }
}
