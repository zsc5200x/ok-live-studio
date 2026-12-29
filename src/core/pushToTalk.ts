import { useLayoutEffect, useRef } from 'react'
import { useStudio } from './studio'
import { singleKey } from './talkKey'

function editing(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable ||
    !!target.closest('input:not([type=range]), textarea, select, [role=textbox]'))
}

// 一个按键周期对应一个 signal。权限、扫描或设备连接晚到时不能恢复已经结束的收音。
export function usePushToTalk(startLocal: (signal: AbortSignal) => void) {
  const { prefs, status, dialog, bindingKey, remoteMix, microphone: { bridge }, notify } = useStudio()
  const { mode, key } = prefs.talk
  const silent = prefs.channels.mic.muted || !prefs.channels.mic.volume
  const blocked = mode === 'mix' && !!remoteMix
  const start = useRef(startLocal)
  useLayoutEffect(() => { start.current = startLocal })
  useLayoutEffect(() => {
    if (mode === 'manual' || bindingKey || status === 'paused' ||
        (dialog && dialog !== 'visualizer' && dialog !== 'microphone')) return
    let held: { code: string; controller: AbortController; timer?: number } | undefined
    const release = () => {
      if (!held) return
      const current = held
      held = undefined
      window.clearTimeout(current.timer)
      current.controller.abort()
    }
    const down = (e: KeyboardEvent) => {
      if (!e.isTrusted) return
      const reserve = key === 'Space' || /^F\d/.test(key)
      if (held) {
        if (held.code === e.code && reserve) e.preventDefault()
        if (e.code !== held.code) release()
        return
      }
      if (e.repeat || document.hidden || !document.hasFocus() || editing(e.target) || singleKey(e) !== key) return
      if (key === 'Space' && e.target instanceof Element && e.target.closest('button:focus-visible, a:focus-visible, [role=slider]:focus-visible')) return
      if (reserve) e.preventDefault()
      const controller = new AbortController()
      held = { code: e.code, controller }
      const begin = () => {
        if (controller.signal.aborted || document.hidden || !document.hasFocus() || editing(document.activeElement)) return release()
        if (silent || blocked) {
          notify(silent ? '请先在混音器中打开麦克风音量' : '另一页正在控制转发，请先在原页停止转发')
          return
        }
        if (mode === 'mix') void bridge.holdMic(controller.signal)
        else start.current(controller.signal)
      }
      // 留出组合键的时间，不拦截 ⌘C、⌘V 和系统切换应用等操作。
      if (['Meta', 'Control', 'Alt', 'Shift'].includes(key)) held.timer = window.setTimeout(begin, 180)
      else begin()
    }
    const up = (e: KeyboardEvent) => {
      if (held && (held.code === e.code || singleKey(e) === key)) release()
    }
    const listeners = new AbortController()
    const options = { capture: true, signal: listeners.signal }
    window.addEventListener('keydown', down, options)
    window.addEventListener('keyup', up, options)
    window.addEventListener('blur', release, { signal: listeners.signal })
    window.addEventListener('pagehide', release, options)
    window.addEventListener('pointerdown', release, options)
    document.addEventListener('focusin', e => { if (editing(e.target)) release() }, options)
    document.addEventListener('visibilitychange', release, options)
    document.addEventListener('compositionstart', release, options)
    return () => { listeners.abort(); release() }
  }, [mode, key, bindingKey, status, dialog, silent, blocked, bridge, notify])
}
