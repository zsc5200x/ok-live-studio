import { expect, type Page } from '@playwright/test'

export const endpoint = '/api/douyin/comments'
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
export const mode = (page: Page) => page.locator('.comment-mode')
export const rows = (page: Page) => page.locator('.comment-row')
export const input = (page: Page) => page.getByLabel('抖音直播间链接')
export const status = (status: string, room = '123456') => ({ type: 'status', status, room, anchor: '测试主播' })
export const comment = (id: string, text = '文字评论') => ({ type: 'comment', name: '访客甲', text, id })

declare global {
  interface Window {
    testStreams: {
      room: string
      closed: boolean
      write: (data: object[]) => void
      finish: () => void
    }[]
  }
}

// 仅测试页替换评论传输层。浏览器仍然执行真实的逐行解码、去重、暂停、取消和重连逻辑。
export async function setup(page: Page, url = '/') {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(path => {
    const native = window.fetch
    window.testStreams = []
    window.fetch = (url, init) => {
      if (url !== path) return native(url, init)
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const pipe = {
            room: JSON.parse(String(init?.body)).room,
            closed: false,
            write(events: object[]) {
              if (pipe.closed) return
              const raw = new TextEncoder().encode(events.map(item => JSON.stringify(item) + '\n').join(''))
              const split = raw.findIndex(c => c >= 128) + 1
              if (split) controller.enqueue(raw.slice(0, split))
              controller.enqueue(raw.slice(split))
            },
            finish() { pipe.closed = true; controller.close() },
          }
          window.testStreams.push(pipe)
          init?.signal?.addEventListener('abort', () => {
            if (!pipe.closed) controller.error(new DOMException('Aborted', 'AbortError'))
            pipe.closed = true
          })
        },
      })
      return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } }))
    }
  }, endpoint)
  await page.goto(url)
  await expect(mode(page)).toHaveText('模拟')
}

export async function connect(page: Page, link = '123456') {
  await button(page, '直播评论设置').click()
  await input(page).fill(link)
  await button(page, '连接直播间').click()
}

export async function emit(page: Page, ...items: object[]) {
  await page.evaluate(data => window.testStreams.at(-1)!.write(data), items)
}

// 单频测试信号，使用浏览器真实解码器、混音通道与音频分析器。
export function signal() {
  const hz = 48000
  const wav = Buffer.alloc(44 + hz * 2)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(hz, 24)
  wav.writeUInt32LE(hz * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(hz * 2, 40)
  for (let i = 0; i < hz; i++) wav.writeInt16LE(Math.round(6000 * Math.sin(i * 2 * Math.PI * 440 / hz)), 44 + i * 2)
  return { name: '测试信号.wav', mimeType: 'audio/wav', buffer: wav }
}
