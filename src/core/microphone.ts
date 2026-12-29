import { useEffect, useLayoutEffect, useState } from 'react'
import type { CommentOutput, CommentReader } from './commentSpeech'
import type { AudioTrack } from './model'
import type { SpeechPrefs } from './speechOptions'
import { postMicrophone as post } from './microphoneRequest'
import { pageId, workspace } from './workspace'
import { micHeader, type MixControl, type SoundDevice, type SoundDevices } from './microphoneTypes'

const messages: Record<string, string> = {
  service: '无法连接本机混音服务，请检查工作台和 Xcode 命令行工具。',
  platform: '虚拟麦克风需要在 Mac 上运行本机工作台服务。',
  output: '虚拟输出不可用，请检查 BlackHole 2ch 和系统输出，刷新设备后重试。',
  input: '真人麦克风不可用，请检查连接，刷新设备后重新开启。',
  permission: '未获得录音权限，请在系统设置的「隐私与安全性 → 麦克风」中允许本机工作台后重试。',
  busy: '另一个工作台页面正在使用虚拟麦克风，请在原页面停止后再试。',
  interrupted: '音频连接中断，已停止转发。请刷新设备后重新开启。',
  consent: '请先在 TTS 配置中确认使用腾讯云朗读。',
  invalid: '无法转发该语音，请检查朗读音色和设备。',
}
type Source = 'mic' | 'speech'
type State = {
  devices?: SoundDevices
  input?: SoundDevice
  output?: SoundDevice
  mic: boolean
  speech: boolean
  pending?: Source
  loading: boolean
  monitor: boolean
  priority: boolean
  error: string
}
const initial: State = { mic: false, speech: false, monitor: false, priority: true, loading: false, error: '' }
type Connection = { controller: AbortController; session?: string; timer?: number; last: number }

function encode(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const file = new FileReader()
    file.onload = () => resolve(String(file.result).split(',')[1])
    file.onerror = () => reject(Error('invalid'))
    file.readAsDataURL(blob)
  })
}

const same = (a: SoundDevice, b?: SoundDevice) =>
  a.id === b?.id && a.name === b.name && a.rate === b.rate && a.channels === b.channels

// 一次连接只属于当前页面。只有播放中的评论会将合成音频送回本机，麦克风样本始终留在 Core Audio。
class Microphone implements CommentOutput {
  private state = initial
  private connection?: Connection
  private scan?: AbortController
  private request = 0
  private seq = 0
  private clip = 0
  private finish?: () => void
  private gain = { mic: 0, speech: 0, speed: 1 }
  readonly levels = { mic: 0, voice: 0, out: 0, ducking: false, time: 0 }
  readonly bands = { rms: 0, low: 0, mid: 0, high: 0, time: 0 }

  constructor(private reader: CommentReader, private commit: (state: State) => void,
    private notify: (text: string) => void) {}

  private patch(data: Partial<State>) {
    this.state = { ...this.state, ...data }
    this.commit(this.state)
  }

  refresh = async () => {
    this.scan?.abort()
    const { signal } = this.scan = new AbortController()
    this.patch({ loading: true, error: '' })
    try {
      const devices: SoundDevices = await (await post('devices', {}, signal)).json()
      if (signal.aborted) return
      const { inputs, outputs } = devices
      const current = inputs.find(d => same(d, this.state.input))
      const selected = outputs.find(d => same(d, this.state.output))
      if (this.connection && (!selected || !devices.safe)) this.fail('output')
      else if (this.state.mic && !current) this.disable('mic')
      const input = current ?? inputs.find(d => d.name === 'USBAudio1.0') ?? inputs[0]
      this.patch({ devices, input, output: selected ?? outputs[0], loading: false })
    } catch (e) {
      if (!signal.aborted) this.patch({ loading: false, devices: undefined,
        error: messages[(e as Error).message] ?? messages.service })
    }
  }

  // 松键后只撤销本次人声请求，不触碰评论的连接、队列或电平。
  holdMic = async (signal: AbortSignal) => {
    if (this.state.pending || this.state.mic || this.state.loading) {
      this.notify('音频设备正在连接，请稍后重新按键')
      return
    }
    if (!this.state.devices) await this.refresh()
    if (signal.aborted) return
    const { input, output, devices, error, pending, loading } = this.state
    if (pending || loading || !devices?.safe || !input || !output) {
      this.notify(error || (!input ? messages.input : messages.output))
      return
    }
    signal.addEventListener('abort', () => {
      if (this.state.pending === 'mic' || this.state.mic) this.disable('mic')
    }, { once: true })
    this.enable('mic')
  }

  select = (which: 'input' | 'output', id: number) => {
    if (this.state.pending || (which === 'input' ? this.state.mic : this.connection)) return
    const selected = this.state.devices?.[which === 'input' ? 'inputs' : 'outputs'].find(d => d.id === id)
    if (selected) this.patch({ [which]: selected, error: '' })
  }

  configure(mic: AudioTrack, master: AudioTrack, speech: SpeechPrefs) {
    this.gain = {
      mic: mic.muted ? 0 : Math.round(mic.volume),
      speech: master.muted || master.device !== '混合输出' ? 0 : Math.round(master.volume * speech.volume),
      speed: speech.speed,
    }
    this.updateGain()
  }

  private updateGain() {
    this.send({ action: 'gain', seq: ++this.seq, ...this.gain, priority: this.state.priority,
      request: this.request, mic: this.state.mic ? this.gain.mic : 0 })
  }

  get monitor() { return this.state.monitor }
  listen = (monitor: boolean) => {
    this.patch({ monitor })
    if (!monitor) this.reader.muteMonitor()
  }
  prioritize = (priority: boolean) => {
    this.patch({ priority })
    this.updateGain()
  }

  private send(data: MixControl, sent?: () => void) {
    const active = this.connection
    if (!active?.session) return
    // 即使电平仍在更新，个别控制请求（尤其关麦）长时间未返回也要切断连接。
    const timer = window.setTimeout(() => {
      if (active === this.connection) this.fail('interrupted')
    }, 3500)
    void post('control', data, active.controller.signal, active.session).then(() => {
      if (active === this.connection) sent?.()
    }).catch(e => {
      if (active === this.connection) this.fail((e as Error).message)
    }).finally(() => window.clearTimeout(timer))
  }

  private close() {
    const active = this.connection
    this.connection = undefined
    if (!active) return
    window.clearInterval(active.timer)
    active.controller.abort()
    if (active.session) void post('control', { action: 'stop' }, undefined, active.session, true).catch(() => {})
    Object.assign(this.levels, { mic: 0, voice: 0, out: 0, ducking: false, time: 0 })
    Object.assign(this.bands, { rms: 0, low: 0, mid: 0, high: 0, time: 0 })
  }

  private idle() {
    if (!this.state.mic && !this.state.speech && !this.state.pending) this.close()
  }

  private fail(code: string) {
    this.stop()
    const error = messages[code] ?? messages.interrupted
    this.patch({ error })
    this.notify(error)
  }

  stop = () => {
    this.close()
    if (this.state.speech) this.reader.enable(false)
    this.patch({ mic: false, speech: false, pending: undefined, error: '' })
  }

  dispose = () => {
    this.scan?.abort()
    this.stop()
  }

  detach = () => {
    this.patch({ speech: false })
    this.idle()
  }

  disable = (source: Source) => {
    if (this.state.pending === source) this.patch({ pending: undefined })
    if (source === 'speech') {
      if (this.state.speech) this.reader.enable(false)
    } else {
      this.patch({ mic: false })
      this.send({ action: 'mic', request: ++this.request, input: null })
    }
    this.idle()
  }

  enable = (source: Source) => {
    const { output, devices, pending, loading, input } = this.state
    if (!devices?.safe || !output || loading || pending || this.state[source] || (source === 'mic' && !input)) return
    this.patch({ pending: source, error: '' })
    if (this.connection?.session) return this.activate()
    const active = this.connection = { controller: new AbortController(), last: performance.now() }
    void this.connect(active, output).catch(e => {
      if (this.connection === active) this.fail((e as Error).message)
    })
  }

  private activate() {
    if (this.state.pending === 'speech') {
      const active = this.reader.route(this)
      this.patch({ speech: active, pending: undefined, error: active ? '' : messages.consent })
      this.idle()
    } else if (this.state.pending === 'mic' && this.state.input) {
      this.send({ action: 'mic', request: ++this.request, input: this.state.input })
    }
  }

  private async connect(active: Connection, output: SoundDevice) {
    const { signal } = active.controller
    const response = await post('open', { output, page: pageId }, signal)
    const session = response.headers.get(micHeader)
    if (!session || !response.body || !response.headers.get('content-type')?.includes('application/x-ndjson')) throw Error('service')
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let rest = ''
    let beat = performance.now()
    active.timer = window.setInterval(() => {
      if (performance.now() - active.last > 5000) this.fail('interrupted')
    }, 1000)
    try {
      while (!signal.aborted) {
        const { done, value } = await reader.read()
        if (signal.aborted) return
        if (done) throw Error('interrupted')
        const lines = (rest + value).split('\n')
        rest = lines.pop()!
        if (rest.length > 2048) throw Error('interrupted')
        for (const line of lines) {
          if (!line || signal.aborted) continue
          const msg = JSON.parse(line)
          active.last = performance.now()
          // 切到直播软件时浏览器可能限速后台定时器。收到原生电平帧后直接续租。
          if (active.session && active.last - beat >= 950) {
            beat = active.last
            this.send({ action: 'beat', activity: { mic: this.state.mic, reading: this.reader.activity } })
            // 控制页在后台也需要获取别的页面调整的音量、语速和凭证变更。
            if (document.hidden) void workspace.sync()
          }
          if (Array.isArray(msg) && msg.length === 8 && msg.every(n => Number.isInteger(n) && n >= 0 && n <= 65535)) {
            const [mic, voice, out, ducking, rms, low, mid, high] = msg
            Object.assign(this.levels, { mic: mic / 65535, voice: voice / 65535, out: out / 65535,
              ducking: !!ducking, time: active.last })
            Object.assign(this.bands, { rms: rms / 65535, low: low / 65535, mid: mid / 65535, high: high / 65535, time: active.last })
          } else if (msg.type === 'ready' && !active.session) {
            active.session = session
            this.updateGain()
            this.activate()
          } else if (msg.type === 'mic') {
            if (msg.request !== this.request) continue
            const error = msg.error ? messages[msg.error] ?? messages.input : ''
            this.patch({ mic: !!msg.active, error, ...(this.state.pending === 'mic' && { pending: undefined }) })
            if (msg.active) this.updateGain()
            if (error) this.notify(error)
            this.idle()
          } else if (msg.type === 'done') {
            if (msg.id === this.clip) this.finish?.()
          } else throw Error(msg.error ?? 'interrupted')
        }
      }
    } finally {
      window.clearInterval(active.timer)
      await reader.cancel().catch(() => {})
    }
  }

  async play(blob: Blob, signal: AbortSignal, started: () => void) {
    const wav = await encode(blob)
    if (signal.aborted) return
    if (!this.connection?.session || !this.state.speech) throw Error('interrupted')
    const id = ++this.clip
    return new Promise<void>(resolve => {
      const timer = window.setTimeout(() => this.fail('interrupted'), 155000)
      const cancel = () => {
        this.send({ action: 'cancel', id })
        finish()
      }
      const finish = this.finish = () => {
        window.clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        this.finish = undefined
        resolve()
      }
      signal.addEventListener('abort', cancel, { once: true })
      this.send({ action: 'play', id, wav }, () => { if (this.finish === finish) started() })
    })
  }
}

export function useMicrophone(reader: CommentReader, mic: AudioTrack, master: AudioTrack, speech: SpeechPrefs,
  notify: (text: string) => void) {
  const [state, setState] = useState(initial)
  const [bridge] = useState(() => new Microphone(reader, setState, notify))
  useLayoutEffect(() => bridge.configure(mic, master, speech), [bridge, mic, master, speech])
  useEffect(() => {
    window.addEventListener('pagehide', bridge.dispose)
    return () => {
      window.removeEventListener('pagehide', bridge.dispose)
      bridge.dispose()
    }
  }, [bridge])
  return { bridge, state }
}
