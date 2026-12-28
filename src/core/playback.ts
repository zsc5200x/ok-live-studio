import { useCallback, useEffect, useRef, useState } from 'react'

type OutputContext = AudioContext & { setSinkId?: (id: string) => Promise<void> }

// 只使用浏览器已经公开的输出设备。设备名不可见时跟随系统默认，不为枚举设备申请麦克风权限。
async function preferSpeaker(context: OutputContext) {
  if (!context.setSinkId || !navigator.mediaDevices?.enumerateDevices) return
  try {
    const outputs = (await navigator.mediaDevices.enumerateDevices())
      .filter(d => d.kind === 'audiooutput' && d.deviceId && !['default', 'communications'].includes(d.deviceId))
    const speaker = outputs.find(d => /mac\s*mini.*(?:扬声器|speakers?)/i.test(d.label)) ??
      outputs.find(d => /内置扬声器|built[- ]?in speakers?|^(?:iMac|MacBook.*)(?:扬声器| speakers?)/i.test(d.label))
    if (context.state !== 'closed') await context.setSinkId(speaker?.deviceId ?? '')
  } catch {
    if (context.state !== 'closed') await context.setSinkId('').catch(() => {})
  }
}

function createBus() {
  const context = new AudioContext()
  const analyser = context.createAnalyser()
  analyser.fftSize = 2048
  analyser.smoothingTimeConstant = .55
  analyser.connect(context.destination)
  const route = () => void preferSpeaker(context)
  route()
  navigator.mediaDevices?.addEventListener('devicechange', route)
  return {
    context, analyser, active: new Set<HTMLMediaElement>(),
    sources: new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>(),
    close() {
      navigator.mediaDevices?.removeEventListener('devicechange', route)
      analyser.disconnect()
      void context.close().catch(() => {})
    },
  }
}

/** 本地音乐和视频原声只播放一次，直接分析混合后的输出。共享音轨和麦克风永不接入这个播放通道。 */
export function usePlaybackMeter() {
  const bus = useRef<ReturnType<typeof createBus> | null>(null)
  const [analyser, setAnalyser] = useState<AnalyserNode>()
  useEffect(() => () => {
    bus.current?.close()
    bus.current = null
  }, [])

  const watch = useCallback((element: HTMLMediaElement) => {
    let disposed = false
    const audible = () => !disposed && !element.paused && !element.ended && !element.muted && element.volume > 0
    const stop = () => {
      const current = bus.current
      if (!current?.active.delete(element)) return
      current.sources.get(element)?.disconnect()
      if (!current.active.size) {
        setAnalyser(undefined)
        void current.context.suspend().catch(() => {})
      }
    }
    async function sync() {
      if (!audible()) return stop()
      try {
        const current = bus.current ??= createBus()
        const { context, sources, analyser } = current
        if (!current.active.size || context.state !== 'running') await context.resume()
        if (!audible() || context.state !== 'running' || current.active.has(element)) return
        const source = sources.get(element) ?? context.createMediaElementSource(element)
        sources.set(element, source)
        source.connect(analyser)
        current.active.add(element)
        setAnalyser(analyser)
      } catch { /* Web Audio 不可用时仍由媒体元素正常播放。 */ }
    }
    const events = ['playing', 'pause', 'ended', 'volumechange', 'emptied']
    for (const event of events) element.addEventListener(event, sync)
    void sync()
    return () => {
      disposed = true
      for (const event of events) element.removeEventListener(event, sync)
      stop()
      if (!element.isConnected) element.pause()
    }
  }, [])
  return { analyser, watch }
}
