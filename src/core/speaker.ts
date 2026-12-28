import { useEffect, useRef, useState } from 'react'

export type SpeakerLevels = { rms: number; low: number; mid: number; high: number; time: number }
type MeterState =
  | { phase: 'idle' | 'connecting' | 'permission' | 'missing' | 'unavailable' }
  | { phase: 'ready'; name: string; isDefault: boolean }

export const canUseSpeaker = location.protocol === 'http:' &&
  ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) && /Mac/.test(navigator.platform)

// 原始音频不会进入页面。定时读取最近一帧的四个数值，避免每帧重新渲染工作台。
export function useSpeakerMeter(enabled: boolean) {
  const levels = useRef<SpeakerLevels>({ rms: 0, low: 0, mid: 0, high: 0, time: 0 })
  const [state, setState] = useState<MeterState>({ phase: 'idle' })
  const [retry, restart] = useState(0)
  useEffect(() => {
    if (!canUseSpeaker || !enabled) {
      setState({ phase: 'idle' })
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    let retryTimer: number | undefined
    let attempts = 0
    let receivedFrame = false
    const stop = () => {
      window.clearTimeout(retryTimer)
      controller.abort()
      levels.current.time = 0
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) restart(n => n + 1) }
    window.addEventListener('pagehide', stop)
    window.addEventListener('pageshow', restore)
    setState({ phase: 'connecting' })
    async function listen() {
      if (signal.aborted) return
      const response = await fetch('/api/audio/speaker-levels', {
        method: 'POST', signal, credentials: 'omit', mode: 'same-origin', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Studio-Output': 'built-in' },
      })
      if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
        throw new Error('meter unavailable')
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let pending = ''
      let connectedAt = 0
      // 静音时原生程序仍会每秒发一次零值。首用授权或编译期间没有设备信息，不能按断线处理。
      const watchdog = window.setInterval(() => {
        if (!connectedAt || document.hidden) return
        if (performance.now() - Math.max(connectedAt, levels.current.time) > 5000) {
          void reader.cancel().catch(() => {})
        }
      }, 2000)
      try {
        while (!signal.aborted) {
          const { done, value } = await reader.read()
          if (done) throw new Error('meter closed')
          const lines = (pending + value).split('\n')
          pending = lines.pop()!
          if (pending.length > 1024) throw new Error('invalid frame')
          for (const line of lines) {
            if (signal.aborted) return
            if (!line) continue
            const item = JSON.parse(line)
            if (Array.isArray(item) && item.length === 4 && item.every(v => Number.isInteger(v) && v >= 0 && v <= 65535)) {
              const [rms, low, mid, high] = item
              const time = performance.now()
              if (connectedAt) {
                receivedFrame = true
                if (time - connectedAt > 10000) attempts = 0
              }
              Object.assign(levels.current, {
                rms: rms / 65535, low: low / 65535, mid: mid / 65535, high: high / 65535, time,
              })
            } else if (typeof item?.speaker === 'string') {
              connectedAt ||= performance.now()
              setState({ phase: 'ready', name: item.speaker, isDefault: !!item.isDefault })
            } else if (item?.error === 'missing' || item?.error === 'permission') {
              setState({ phase: item.error })
              return
            } else throw new Error('invalid frame')
          }
        }
      } finally {
        window.clearInterval(watchdog)
        await reader.cancel().catch(() => {})
      }
    }
    function connect() {
      void listen().catch(() => {
        if (signal.aborted) return
        levels.current.time = 0
        // 只恢复已经收到过电平的连接。未授权、找不到设备或主动停止时不重试。
        if (!receivedFrame || attempts >= 2) {
          setState({ phase: 'unavailable' })
          return
        }
        setState({ phase: 'connecting' })
        retryTimer = window.setTimeout(connect, 1000 * ++attempts)
      })
    }
    queueMicrotask(connect)
    return () => {
      stop()
      window.removeEventListener('pagehide', stop)
      window.removeEventListener('pageshow', restore)
    }
  }, [enabled, retry])

  return { state, levels: levels.current, retry: () => restart(n => n + 1) }
}
