import { useEffect, useLayoutEffect, useState } from 'react'
import type { AudioTrack, Message, Status } from './model'
import { integrations } from './ports'
import { previewText, speechText, type SpeechPrefs } from './speechOptions'
import { forgetSpeech, SpeechError } from './speechService'
import type { ReadingState } from './microphoneTypes'

type State = {
  enabled: boolean
  consent: boolean
  connected: boolean
  frozen: boolean
  blocked: string
  phase: 'idle' | 'loading' | 'playing'
  preview: boolean
  queued: number
  error: string
}
const initial: State = {
  enabled: false, consent: false, connected: false, frozen: false, blocked: '',
  phase: 'idle', preview: false, queued: 0, error: '',
}
const maxWaiting = 10
type Watch = (audio: HTMLMediaElement) => () => void
export type CommentOutput = {
  readonly monitor: boolean
  play: (blob: Blob, signal: AbortSignal, started: () => void) => Promise<void>
  listen: (enabled: boolean) => void
  detach: () => void
}

function play(audio: HTMLAudioElement, blob: Blob, signal: AbortSignal, started: () => void) {
  const url = URL.createObjectURL(blob)
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => finish(new SpeechError('audio')), 120000)
    const cancel = () => finish()
    function finish(error?: unknown) {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      audio.onended = audio.onerror = audio.onplaying = null
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(url)
      if (error) reject(error)
      else resolve()
    }
    signal.addEventListener('abort', cancel, { once: true })
    audio.onended = cancel
    audio.onerror = () => finish(new SpeechError('audio'))
    audio.onplaying = started
    audio.src = url
    audio.playbackRate = audio.defaultPlaybackRate
    void audio.play().catch(error => { if (!signal.aborted && audio.src === url) finish(error) })
  })
}

/** 每个工作台只有一个朗读队列。评论到达时直接入队，不从列表或暂停快照补读。 */
export class CommentReader {
  private state = initial
  private settings!: SpeechPrefs
  private volume = 0
  private queue: string[] = []
  private current?: AbortController
  private audio?: HTMLAudioElement
  private output?: CommentOutput
  private unwatch?: () => void
  private keyRevision?: string

  constructor(private watch: Watch, private commit: (state: State) => void, private notify: (text: string) => void) {}

  private patch(data: Partial<State>) {
    this.state = { ...this.state, ...data }
    this.commit(this.state)
  }

  configure(settings: SpeechPrefs, master: AudioTrack, status: Status) {
    const changed = this.settings && this.settings.engine !== settings.engine
    this.settings = settings
    this.volume = settings.volume * master.volume / 10000
    const blocked = status === 'paused' ? '直播已暂停'
      : master.muted || !master.volume ? '主输出已静音'
      : master.device !== '混合输出' ? '请将主输出切换为混合输出'
      : !settings.volume ? '朗读音量为零' : ''
    if (changed) this.reset()
    if (blocked && !this.state.blocked) this.stop()
    if (blocked !== this.state.blocked) this.patch({ blocked })
    if (this.audio) {
      this.audio.volume = this.volume
      this.audio.defaultPlaybackRate = this.audio.playbackRate = settings.speed
    }
  }

  private player() {
    if (!this.audio) {
      this.audio = new Audio()
      this.audio.volume = this.volume
      this.audio.defaultPlaybackRate = this.settings.speed
      this.unwatch = this.watch(this.audio)
    }
    return this.audio
  }

  stop = () => {
    this.current?.abort()
    this.current = undefined
    this.queue = []
    this.patch({ phase: 'idle', queued: 0, preview: false })
  }

  reset = () => {
    this.enable(false)
    this.keyRevision = undefined
    this.patch({ consent: false })
  }

  consent = (consent: boolean, keyRevision?: string) => {
    if (!consent) this.reset()
    else {
      this.keyRevision = keyRevision
      this.patch({ consent, error: '' })
    }
  }

  checkCredentials(revision?: string) {
    if (revision && this.keyRevision && this.keyRevision !== revision) {
      this.reset()
      this.notify('共享密钥已更改，请重新确认腾讯云合成。')
    }
  }

  get activity(): ReadingState {
    const { enabled, frozen, blocked, connected, phase } = this.state
    return !enabled ? 'off' : frozen || blocked ? 'paused' : !connected ? 'waiting' : phase
  }

  enable = (enabled: boolean) => {
    if (enabled && this.settings.engine === 'tencent' && !this.state.consent) return
    if (enabled) this.player()
    else {
      this.stop()
      const old = this.output
      this.output = undefined
      old?.detach()
    }
    this.patch({ enabled, error: '' })
  }

  // 切换播放目的地时不带走本地试听、已经排队或正在合成的旧评论。
  route = (output: CommentOutput) => {
    if (this.settings.engine === 'tencent' && !this.state.consent) return false
    this.stop()
    this.output = output
    this.enable(true)
    return true
  }

  muteMonitor = () => {
    if (this.output && !this.state.preview && this.audio) this.audio.muted = true
  }

  connected = (connected: boolean) => {
    if (!connected) this.stop()
    this.patch(connected ? { connected } : { connected, frozen: false })
  }

  freeze = (frozen: boolean) => {
    if (frozen) this.stop()
    this.patch({ frozen })
  }

  receive = (message: Message) => {
    const { enabled, connected, frozen, blocked } = this.state
    if (!enabled || !connected || frozen || blocked || message.kind !== 'normal') return
    const text = speechText(message.text)
    if (!text) return
    if (!this.current) void this.read(text, false)
    else {
      // 高峰期仅保留最近的待播评论，正在播放的那条不会被打断。
      if (this.queue.length === maxWaiting) this.queue.shift()
      this.queue.push(text)
      if (this.state.queued !== this.queue.length) this.patch({ queued: this.queue.length })
    }
  }

  preview = () => {
    if (!this.current && !this.state.blocked) void this.read(previewText, true)
  }

  private async read(text: string, preview: boolean) {
    const controller = this.current = new AbortController()
    const { signal } = controller
    const audio = this.player()
    this.patch({ phase: 'loading', queued: this.queue.length, preview, error: '' })
    try {
      if (!integrations.speech) throw new SpeechError('service')
      const voice = this.settings[this.settings.engine]
      const blob = await integrations.speech.synthesize(text, voice, signal, this.state.consent, this.keyRevision)
      if (signal.aborted) return
      const output = preview ? undefined : this.output
      const started = () => { if (!signal.aborted && this.current === controller) this.patch({ phase: 'playing' }) }
      audio.muted = false
      if (output) {
        await Promise.all([
          output.play(blob, signal, started),
          output.monitor && play(audio, blob, signal, () => {}).catch(() => {
            if (signal.aborted) return
            output.listen(false)
            this.notify('本机监听无法播放，已关掉监听。评论仍会转发。')
          }),
        ])
      } else await play(audio, blob, signal, started)
    } catch (error) {
      if (signal.aborted) return
      const reason = error instanceof SpeechError ? error.message : error instanceof DOMException && error.name === 'NotAllowedError'
        ? '浏览器阻止了播放，请在 TTS 配置中点击试听' : '朗读失败，请检查本机服务后重新试听'
      this.reset()
      this.patch({ error: reason })
      this.notify(reason)
      return
    }
    if (signal.aborted) return
    this.current = undefined
    const next = this.queue.shift()
    if (next) void this.read(next, false)
    else this.patch({ phase: 'idle', preview: false, queued: 0 })
  }

  dispose = () => {
    this.reset()
    this.unwatch?.()
    this.audio = undefined
    forgetSpeech()
  }
}

export function useCommentSpeech(settings: SpeechPrefs, master: AudioTrack, status: Status, watch: Watch,
  notify: (text: string) => void) {
  const [state, setState] = useState(initial)
  const [reader] = useState(() => new CommentReader(watch, setState, notify))
  useLayoutEffect(() => reader.configure(settings, master, status), [reader, settings, master, status])
  useEffect(() => {
    window.addEventListener('pagehide', reader.dispose)
    return () => {
      window.removeEventListener('pagehide', reader.dispose)
      reader.dispose()
    }
  }, [reader])
  return { reader, state }
}
