import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePushToTalk } from './pushToTalk'
import { useStudio } from './studio'
import { blockedMic, browserPermission, browserRestriction, macIssue, webIssue, type WaveIssue } from './waveAccess'
import { canUseMacMeter, listenMeter, meterInputs, type MeterLevel } from './waveMeter'
import type { SoundDevice } from './microphoneTypes'

type Input = { id: string; label: string }
type LocalInput = {
  id: string
  track: MediaStreamTrack
  analyser: AnalyserNode
  name: string
  muted: boolean
}
const aliases = new Set(['default', 'communications'])

// 对齐本机混音器的排除规则。浏览器的 default / communications 会随系统路由改变。
function virtual(name: string) {
  return /blackhole|virtual|loopback|monitor|soundflower|aggregate|stereomix|vb(audio|cable)|voicemeeter|cableoutput|多输出|立体声混音|回送|回环|虚拟|监听|聚合/i
    .test(name.replace(/[\s_-]/g, ''))
}

async function listInputs() {
  const devices = await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])
  const named = (devices ?? []).filter(d => d.kind === 'audioinput' && d.label.trim())
  const choices = named.filter(d => d.deviceId && !aliases.has(d.deviceId) && !virtual(d.label))
    .map(d => ({ id: d.deviceId, label: d.label }))
  return { named, choices }
}

function preferred(inputs: Input[], name?: string) {
  // Chrome 可能会在实体设备名后附加 USB 型号。
  return inputs.find(d => d.label === name || (name && d.label.startsWith(name + ' (')))
    ?? inputs.find(d => d.label.includes('USBAudio1.0')) ?? inputs[0]
}

const noMic = '未找到实体麦克风，请连接设备后在声波设置中选择'

// 仅在点击或按住说话时申请单独的分析轨道。授权可能在关麦、离开、混音器接管之后才返回。
async function connectLocal(signal: AbortSignal, id: string, preferredName?: string, known?: Input[]) {
  const context = new AudioContext()
  signal.addEventListener('abort', () => { void context.close().catch(() => {}) }, { once: true })
  if (context.state === 'suspended') void context.resume().catch(() => {})
  const { choices, named } = known?.length ? { choices: known, named: [] } : await listInputs()
  signal.throwIfAborted()
  let input = id ? choices.find(d => d.id === id) : preferred(choices, preferredName)
  if ((id && !input) || (!input && named.length && named.every(d => virtual(d.label)))) {
    throw new DOMException(noMic, 'NotFoundError')
  }

  // 未授权时可能没有设备名。授权后若是虚拟设备或会随系统切换的默认别名，只重选一次实体输入。
  for (let attempt = 0; attempt < 2; attempt++) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: {
      ...(input && { deviceId: { exact: input.id } }),
      echoCancellation: false, noiseSuppression: false, autoGainControl: false,
    } })
    const release = () => stream.getTracks().forEach(track => track.stop())
    if (signal.aborted) { release(); signal.throwIfAborted() }
    signal.addEventListener('abort', release, { once: true })
    const track = stream.getAudioTracks().find(t => t.readyState === 'live')
    if (!track) throw new DOMException(noMic, 'NotFoundError')
    const after = await listInputs()
    signal.throwIfAborted()
    const actual = track.getSettings().deviceId
    const device = after.named.find(d => d.deviceId === actual)
    const name = track.label || device?.label
    const alias = actual && aliases.has(actual) && after.choices.length > 0
    if (!name || virtual(name) || virtual(device?.label ?? '') || alias || (actual && input && actual !== input.id)) {
      release()
      if (input || !after.choices.length) break
      input = preferred(after.choices, preferredName)
      continue
    }
    if (track.readyState !== 'live') break
    const analyser = context.createAnalyser()
    analyser.fftSize = 2048
    const source = context.createMediaStreamSource(new MediaStream([track]))
    source.connect(analyser) // 没有连接扬声器、录制器或虚拟输出。
    signal.addEventListener('abort', () => { source.disconnect(); analyser.disconnect() }, { once: true })
    return { track, analyser, name, id: actual || input?.id || '', muted: track.muted }
  }
  throw new DOMException(noMic, 'NotFoundError')
}

export function useWaveMicrophone() {
  const { microphone: { state, bridge }, capture, prefs, status, dialog, open, notify } = useStudio()
  const [inputs, setInputs] = useState<Input[]>([])
  const [chosen, setChosen] = useState('')
  const [local, setLocal] = useState<LocalInput>()
  const [meter, setMeter] = useState<{ device: SoundDevice; level: MeterLevel }>()
  const [quiet, setQuiet] = useState(false)
  const [hardware, setHardware] = useState<SoundDevice[]>([])
  const [selected, setSelected] = useState<SoundDevice>()
  const [scanning, setScanning] = useState(false)
  const [revision, rescan] = useState(0)
  const [issue, setIssue] = useState<WaveIssue>()
  const [permission, setPermission] = useState<PermissionState>()
  const [pending, setPending] = useState(false)
  const [following, setFollowing] = useState(true)
  // 失败时仅在设置里展示另一种选择。主按钮始终沿用本页上一次成功的方式。
  const [mac, setMac] = useState(canUseMacMeter && prefs.talk.mode !== 'manual')
  const [lastMac, setLastMac] = useState(false)
  const owner = useRef<AbortController | null>(null)
  const mic = prefs.channels.mic
  const paused = status === 'paused'
  const silent = mic.muted || !mic.volume
  const sound = capture.sound
  const shared = sound?.from === 'mic' && sound.track.label && !virtual(sound.track.label) ? sound : undefined
  const linked = state.mic || !!shared
  const manual = prefs.talk.mode === 'manual'
  const settings = dialog === 'visualizer'
  const standalone = settings && prefs.talk.mode !== 'mix'
  const busy = state.pending === 'mic' || capture.pending === 'mic'
  const stopLocal = useCallback(() => {
    owner.current?.abort()
    owner.current = null
    setLocal(undefined)
    setMeter(undefined)
    setQuiet(false)
    setPending(false)
  }, [])

  useEffect(() => {
    window.addEventListener('pagehide', stopLocal)
    return () => {
      window.removeEventListener('pagehide', stopLocal)
      owner.current?.abort()
    }
  }, [stopLocal])

  useLayoutEffect(() => {
    if (linked) { stopLocal(); setIssue(undefined) }
    else setFollowing(true)
  }, [linked, stopLocal])
  useLayoutEffect(() => {
    if (status === 'offline') stopLocal()
  }, [status, stopLocal])
  useLayoutEffect(() => {
    if (local) local.track.enabled = !paused && !silent
    if ((pending || meter) && (paused || silent)) stopLocal()
  }, [local, meter, paused, silent, pending, stopLocal])

  // 查询网站权限不会请求音轨。已被阻止的窗口直接展示恢复选项，避免反复申请。
  useEffect(() => {
    if (linked || (!settings && !canUseMacMeter)) return
    const controller = new AbortController()
    void browserPermission().then(access => {
      if (!access || controller.signal.aborted) return
      const update = () => {
        setPermission(access.state)
        if (access.state === 'granted') setIssue(old => old === blockedMic ? undefined : old)
      }
      update()
      access.addEventListener?.('change', update, { signal: controller.signal })
    })
    return () => controller.abort()
  }, [linked, settings])

  useEffect(() => {
    if (linked || !standalone || mac) return
    let revision = 0
    const refresh = async () => {
      const request = ++revision
      const { choices } = await listInputs()
      if (request !== revision) return
      setInputs(choices)
      setChosen(id => choices.some(d => d.id === id) ? id : '')
    }
    void refresh()
    navigator.mediaDevices?.addEventListener?.('devicechange', refresh)
    return () => {
      revision++
      navigator.mediaDevices?.removeEventListener?.('devicechange', refresh)
    }
  }, [standalone, linked, local, mac, permission])

  useEffect(() => {
    if (!standalone || linked || !mac || meter || pending) return
    const controller = new AbortController()
    const { signal } = controller
    setScanning(true)
    void meterInputs(signal).then(devices => {
      if (signal.aborted) return
      const physical = devices.filter(d => !virtual(d.name))
      setHardware(physical)
      setSelected(old => physical.find(d => d.id === old?.id && d.name === old.name)
        ?? physical.find(d => d.id === state.input?.id) ?? physical.find(d => d.name.includes('USBAudio1.0')) ?? physical[0])
      if (!physical.length) setIssue(macIssue(Error('input')))
    }).catch(error => {
      if (signal.aborted) return
      setHardware([])
      setSelected(undefined)
      setIssue(macIssue(error))
    }).finally(() => { if (!signal.aborted) setScanning(false) })
    return () => controller.abort()
  }, [standalone, linked, mac, meter, pending, state.input, revision])

  function fail(problem: WaveIssue) {
    stopLocal()
    setIssue(problem)
    if (problem.offerMac) setMac(canUseMacMeter)
    if (problem.offerMac || mac) open(previous => previous ?? 'visualizer')
    else notify(problem.title)
  }

  useLayoutEffect(() => {
    if (manual) {
      setMac(lastMac)
      return
    }
    stopLocal()
    if (state.mic || state.pending === 'mic') bridge.disable('mic')
    if (capture.sound?.from === 'mic' || capture.pending === 'mic') capture.stopSound()
    setMac(canUseMacMeter)
    setIssue(undefined)
  }, [prefs.talk.mode, stopLocal, bridge])

  usePushToTalk(signal => {
    if (linked || busy) return
    signal.addEventListener('abort', stopLocal, { once: true })
    void start(mac, chosen)
  })

  async function start(useMac: boolean, id: string) {
    stopLocal()
    setIssue(undefined)
    setMac(useMac)
    const controller = new AbortController()
    owner.current = controller
    const { signal } = controller
    setPending(true)
    if (useMac) {
      try {
        let device = selected
        if (!device && !manual) {
          const inputs = (await meterInputs(signal)).filter(d => !virtual(d.name))
          signal.throwIfAborted()
          device = inputs.find(d => d.id === state.input?.id) ?? inputs.find(d => d.name.includes('USBAudio1.0')) ?? inputs[0]
          setHardware(inputs)
          setSelected(device)
        }
        if (!device) throw Error('input')
        const input = device
        await listenMeter(input, signal, level => {
          if (signal.aborted) return
          setLastMac(true)
          setMeter({ device: input, level })
          setPending(false)
        }, setQuiet)
      } catch (error) {
        if (!signal.aborted) fail(macIssue(error))
      }
      return
    }
    try {
      const restriction = browserRestriction()
      if (restriction) return fail(restriction)
      const input = await connectLocal(signal, id, state.input?.name, settings ? inputs : undefined)
      if (signal.aborted) return
      const { track } = input
      const refresh = () => setLocal({ ...input, muted: track.muted })
      track.addEventListener('mute', refresh, { signal })
      track.addEventListener('unmute', refresh, { signal })
      track.addEventListener('ended', () => { stopLocal(); notify('麦克风已断开') }, { signal })
      setLastMac(false)
      setLocal(input)
      setPending(false)
    } catch (error) {
      if (signal.aborted) return
      const access = await browserPermission()
      if (signal.aborted) return
      setChosen('')
      setPermission(access?.state)
      fail(webIssue(error, access?.state))
    }
  }

  const source = state.mic ? 'mixer' : shared ? 'shared' : meter ? 'mac' : local ? 'local' : 'idle'
  const muted = silent || (!state.mic && !!(shared ? shared.track.muted : local?.muted))
  const active = source !== 'idle' && following
  const device = linked ? state.mic ? state.input?.name : shared?.track.label : meter?.device.name ?? local?.name
  const enabled = active && !paused && !muted
  return {
    active, linked, pending, source, muted, paused, device, busy, issue, permission, quiet,
    mac, lastMac, canUseMacMeter, scanning: mac && scanning,
    refresh() { setIssue(undefined); rescan(n => n + 1) },
    inputs: mac ? hardware.map(d => ({ id: String(d.id), label: d.name })) : inputs,
    canSelect: (manual || !active) && !pending && !paused && (mac ? !meter && !scanning && !!hardware.length : !!inputs.length && !(local && silent)),
    levels: enabled ? state.mic ? bridge.levels : meter?.level : undefined,
    analyser: enabled && !state.mic ? (shared ?? local)?.analyser : undefined,
    deviceId: mac ? String(selected?.id ?? '') : local?.id || chosen || preferred(inputs, state.input?.name)?.id || '',
    select(id: string) {
      if (mac) return setSelected(hardware.find(d => String(d.id) === id))
      setChosen(id)
      if (manual && local && !silent && !paused) void start(false, id)
    },
    method(useMac: boolean) {
      if (active || pending || !canUseMacMeter) return
      setIssue(undefined)
      if (!useMac) setLastMac(false)
      setMac(useMac)
    },
    toggle() {
      if (!manual) return open('visualizer')
      if (linked) setFollowing(!following)
      else if (pending || local || meter) stopLocal()
      else if (silent) notify('请先在混音器中打开麦克风音量')
      else if (!paused && !busy) {
        if (!settings && !lastMac && permission === 'denied' && canUseMacMeter) return fail(browserRestriction() ?? blockedMic)
        void start(settings ? mac : lastMac, chosen)
      }
    },
  }
}
