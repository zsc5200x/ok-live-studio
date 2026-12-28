import { useEffect, useState } from 'react'
import { useStudio } from './studio'
import type { Status } from './model'
import type { SpeechEngine } from './speechOptions'

// 两个朗读开关只控制虚拟麦克风。没有可用的虚拟输出时，不开启合成，也不退回本机播放。
export function useCommentForwarding() {
  const { microphone: { state: mix, bridge }, speech: { state, reader }, prefs, status, notify, remoteMix } = useStudio()
  const [checking, setChecking] = useState<{ engine: SpeechEngine; status: Status }>()
  const [lastOutput, setLastOutput] = useState('')
  const pending = !!checking || mix.pending === 'speech'
  const cloud = prefs.speech.engine === 'tencent'
  const allowed = !remoteMix && (!cloud || state.consent) && !state.blocked && status !== 'paused'
  const problem = mix.error || (mix.devices && !mix.devices.safe ? '请将 Mac 默认输出切到实体扬声器或耳机。'
    : mix.devices && !mix.output ? '未找到 BlackHole 2ch，请在麦克风配置中刷新设备。' : '')

  // 只用这条评论开始后的原生朗读电平确认输出，真人麦的声音和合成成功都不算转发。
  useEffect(() => {
    if (!mix.speech || !state.connected) return setLastOutput('')
    if (state.preview || state.phase !== 'playing') return
    const start = performance.now()
    const timer = window.setInterval(() => {
      const { time, voice, out } = bridge.levels
      if (time <= start || voice <= .001 || out <= .001) return
      window.clearInterval(timer)
      setLastOutput(new Date().toLocaleTimeString('zh-CN', { hour12: false }))
    }, 60)
    return () => window.clearInterval(timer)
  }, [mix.speech, state.connected, state.phase, state.preview, bridge])

  useEffect(() => {
    // 老版页面可能保留本机监听或单独外放的状态。只保留已绑定的转发，不影响真人麦。
    if (mix.monitor) bridge.listen(false)
    if (state.enabled && !mix.speech) reader.enable(false)

    // 卡片可以直接开启朗读。设备扫描期间允许取消，换引擎或结束直播后不再接通。
    if (!checking) return
    if (!allowed || checking.engine !== prefs.speech.engine || mix.pending || mix.speech ||
      (checking.status === 'live' && status === 'offline')) return setChecking(undefined)
    if (mix.loading) return
    setChecking(undefined)
    if (problem || !mix.output) {
      notify(problem || '虚拟麦克风不可用，已停止朗读。')
      return
    }
    bridge.enable('speech')
  }, [checking, prefs.speech.engine, status, mix.loading, mix.pending, mix.speech, mix.output, mix.monitor,
    state.enabled, problem, allowed, bridge, reader, notify])

  useEffect(() => {
    const cancel = () => setChecking(undefined)
    window.addEventListener('pagehide', cancel)
    return () => window.removeEventListener('pagehide', cancel)
  }, [])

  const change = (on: boolean) => {
    if (!on) {
      setChecking(undefined)
      bridge.disable('speech')
      if (state.preview) reader.stop()
      return
    }
    if (!allowed || pending || mix.pending || mix.speech) return
    reader.stop()
    if (mix.mic) bridge.enable('speech')
    else {
      setChecking({ engine: prefs.speech.engine, status })
      void bridge.refresh()
    }
  }
  return { pending, change, problem, lastOutput }
}
