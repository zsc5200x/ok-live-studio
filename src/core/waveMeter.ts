import { postMicrophone } from './microphoneRequest'
import { micHeader, type SoundDevice, type SoundDevices } from './microphoneTypes'

export const canUseMacMeter = window.top === window && location.protocol === 'http:' &&
  ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) && /Mac/.test(navigator.platform)

export async function meterInputs(signal: AbortSignal) {
  const devices: SoundDevices = await (await postMicrophone('devices', {}, signal)).json()
  return devices.inputs
}

export type MeterLevel = { mic: number; time: number }

// 这个会话只收到音量数值和授权状态，不调用混音器的 open/control，也不接收音频。
export async function listenMeter(input: SoundDevice, signal: AbortSignal, ready: (level: MeterLevel) => void,
  quietChanged: (quiet: boolean) => void) {
  if (!canUseMacMeter) throw Error('service')
  const response = await postMicrophone('meter', { input }, signal)
  const id = response.headers.get(micHeader)
  if (!id || !response.body || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
    throw Error('service')
  }
  signal.throwIfAborted()
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  const level: MeterLevel = { mic: 0, time: 0 }
  let rest = '', last = performance.now(), beat = last
  let started = false, quiet = false, lastSignal = 0
  const stop = () => {
    level.time = level.mic = 0
    void reader.cancel().catch(() => {})
    void postMicrophone('meter-control', { action: 'stop' }, undefined, id, true).catch(() => {})
  }
  signal.addEventListener('abort', stop, { once: true })
  const watchdog = window.setInterval(() => {
    if (performance.now() - last > 5000) void reader.cancel().catch(() => {})
  }, 1000)
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read()
      if (signal.aborted) return
      if (done) throw Error('interrupted')
      const lines = (rest + value).split('\n')
      rest = lines.pop()!
      if (rest.length > 256) throw Error('interrupted')
      for (const line of lines) {
        if (!line || signal.aborted) continue
        if (line.length > 256) throw Error('interrupted')
        const frame = JSON.parse(line)
        last = performance.now()
        if (Number.isInteger(frame) && frame >= 0 && frame <= 65535) {
          level.mic = frame / 65535
          level.time = last
          if (!started || frame > 0) lastSignal = last
          if (!started) { started = true; ready(level) }
          // 只有持续收到全零电平才提示无信号，安静的底噪仍然算输入，断流另行处理。
          const silent = last - lastSignal >= 3500
          if (quiet !== silent) { quiet = silent; quietChanged(quiet) }
        } else if (frame?.type !== 'waiting') throw Error(frame?.error ?? 'interrupted')
        if (last - beat >= 950) {
          beat = last
          void postMicrophone('meter-control', { action: 'beat' }, signal, id).catch(() => {
            if (!signal.aborted) void reader.cancel().catch(() => {})
          })
        }
      }
    }
  } finally {
    clearInterval(watchdog)
    signal.removeEventListener('abort', stop)
    if (!signal.aborted) stop()
  }
}
