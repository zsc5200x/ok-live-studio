import type { Page } from '@playwright/test'
import { micEndpoint, micHeader, type MixActivity, type SoundDevices } from '../src/core/microphoneTypes'

declare global {
  interface Window {
    mixTest: {
      holdScan: boolean
      releaseScan: () => void
      delayReady: boolean
      mic: number
      freezeLevels: boolean
      voice: number
      commands: { action: string; id?: number; request?: number; mic?: number; speech?: number;
        input?: { id: number } | null; priority?: boolean; speed?: number; wav?: string }[]
      owner?: string
      activity?: MixActivity
      devices: SoundDevices
      open: number
      active: number
      plays: number
      scans: number
      browserMic: number
      wait: boolean
      deny: boolean
      message: (msg: object) => void
    }
  }
}

// 所有开麦/输出命令在页面内截获。第二道拦截保证测试脚本异常时也绝不访问真设备。
export async function mockMicrophone(page: Page, finishAfter = 0) {
  await page.route('**' + micEndpoint + '**', route => route.abort())
  await page.addInitScript(({ endpoint, header, finishAfter }) => {
    const t: Window['mixTest'] = window.mixTest = {
      holdScan: false, releaseScan() {}, delayReady: false, mic: 2200, freezeLevels: false, voice: 3200,
      commands: [], open: 0, active: 0, plays: 0, browserMic: 0, wait: false, deny: false, scans: 0, message() {},
      devices: {
        inputs: [{ id: 4, name: '外接麦克风', channels: 2, rate: 44100 }, { id: 7, name: 'USBAudio1.0', channels: 1, rate: 48000 }],
        outputs: [{ id: 9, name: 'BlackHole 2ch', channels: 2, rate: 48000 }], safe: true,
      },
    }
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function() {
      if (this instanceof HTMLAudioElement) t.plays++
      return play.call(this)
    }
    navigator.mediaDevices.getUserMedia = async () => { t.browserMic++; throw Error('禁止浏览器开麦') }
    const original = window.fetch
    window.fetch = async (url, init) => {
      if (typeof url !== 'string' || !url.startsWith(endpoint)) return original(url, init)
      const cmd = JSON.parse(String(init?.body))
      if (url === endpoint + 'devices') {
        t.scans++
        if (t.holdScan) await new Promise<void>(ok => { t.releaseScan = ok })
        return Response.json(t.devices)
      }
      if (url === endpoint + 'open') {
        if (cmd.output?.id !== 9 || t.active) return Response.json({ error: 'busy' }, { status: 409 })
        t.owner = cmd.page
        t.open++
        const body = new ReadableStream({
          start(controller) {
            t.active++
            let closed = false
            t.message = msg => {
              if (!closed) controller.enqueue(new TextEncoder().encode(JSON.stringify(msg) + '\n'))
            }
            const period = window.setInterval(() => {
              if (!t.freezeLevels) t.message([t.mic, t.voice, Math.min(65535, t.mic + t.voice), 0, 1800, 1000, 900, 300])
            }, 65)
            init?.signal?.addEventListener('abort', () => {
              if (!closed) {
                closed = true
                clearInterval(period)
                t.active--
                controller.close()
              }
            })
            if (!t.delayReady) t.message({ type: 'ready' })
          },
        })
        return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson', [header]: 'mix-fixture-only' } })
      }
      if (url !== endpoint + 'control' || new Headers(init?.headers).get(header) !== 'mix-fixture-only') throw Error('会话无效')
      if (cmd.action === 'beat') t.activity = cmd.activity
      if (cmd.action !== 'beat') t.commands.push({ ...cmd, ...(cmd.wav && { wav: cmd.wav.slice(0, 12) }) })
      if (cmd.action === 'play' && finishAfter) {
        const reply = t.message
        window.setTimeout(() => reply({ type: 'done', id: cmd.id }), finishAfter)
      }
      if (cmd.action === 'mic' && (!cmd.input || !t.wait)) {
        t.message({ type: 'mic', request: cmd.request, ...(cmd.input && t.deny ? { error: 'permission' } : { active: !!cmd.input }) })
      }
      return Response.json({ ok: true })
    }
  }, { endpoint: micEndpoint, header: micHeader, finishAfter })
}

// 持续收音的兼容性用例显式选择手动模式，按键用例保持产品默认设置。
export async function manualMode(page: Page) {
  await page.addInitScript(() => {
    const key = 'ok-live-studio.preferences.v1'
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ talk: { mode: 'manual', key: 'Meta' } }))
  })
}
