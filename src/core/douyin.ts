import { uid, type Message } from './model'
import { roomIdPattern } from './douyinRoom'
import type { ChatConnection, ChatProvider, ChatStatus } from './ports'

export const chatStatusText: Record<ChatStatus, [string, string]> = {
  preparing: ['准备中', '正在准备本机评论服务，首次连接需要一点时间'],
  connecting: ['连接中', '正在连接抖音直播间…'],
  online: ['抖音', '已连接，等待观众发言'],
  offline: ['未开播', '主播暂未开播，开播后会自动接收评论'],
  ended: ['已下播', '直播已结束，可在下次开播时重新连接'],
  reconnecting: ['重连中', '连接中断，正在重新连接…'],
  disconnected: ['已断开', '已断开抖音直播间'],
  restricted: ['受限', '平台限制访问，请确认直播间可公开查看'],
  unknown: ['待确认', '暂时无法确认直播状态，请稍后重试'],
  not_found: ['未找到', '找不到直播间，请检查房间号或链接'],
  timeout: ['超时', '连接超时，请检查网络后重试'],
  interrupted: ['已中断', '直播连接中断，请重试'],
  short_link: ['解析失败', '短链接未指向可识别的直播间，请粘贴电脑端直播网址'],
  unavailable: ['服务异常', '本机评论服务不可用，请检查工作台服务和 Go 环境'],
  busy: ['繁忙', '本机连接过多，请先断开其他标签页的直播间'],
}

export function isListening(status: ChatStatus) {
  return ['preparing', 'connecting', 'reconnecting', 'online', 'offline'].includes(status)
}

function parseComment(item: Record<string, unknown>): Message | null {
  const name = typeof item.name === 'string' ? item.name.trim() : ''
  const text = typeof item.text === 'string' ? item.text.trim() : ''
  if (!name || !text || name.length > 512 || text.length > 8192) return null
  const id = typeof item.id === 'string' && /^\d{1,20}$/.test(item.id) ? item.id : uid()
  const time = typeof item.time === 'number' && item.time > 0 && item.time <= Date.now() + 60000 ? item.time : Date.now()
  let avatar = 0
  for (const letter of name) avatar = (avatar * 31 + letter.charCodeAt(0)) % 5
  return { id, name, text, avatar, kind: 'normal', time }
}

// 一行一个事件。保留跨网络分块的 UTF-8 字符和半条消息，断开时中止整个流。
async function stream(room: string, receive: (message: Message) => void, signal: AbortSignal,
  report: (connection: ChatConnection) => void): Promise<ChatStatus> {
  if (location.protocol === 'file:') return 'unavailable'
  let response: Response
  try {
    response = await fetch('/api/douyin/comments', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room }), signal, credentials: 'omit', mode: 'same-origin', redirect: 'error',
    })
  } catch { return 'interrupted' }
  if (response.status === 429) return 'busy'
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
    return 'unavailable'
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = '', online = false
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read()
      if (done) break
      const lines = (pending + value).split('\n')
      pending = lines.pop()!
      if (pending.length > 65536) return 'interrupted'
      for (const line of lines) {
        if (!line || signal.aborted) continue
        const item = JSON.parse(line)
        if (!item || typeof item !== 'object') continue
        if (item.type === 'status' && Object.hasOwn(chatStatusText, item.status)) {
          if (item.room && (!roomIdPattern.test(item.room) || (roomIdPattern.test(room) && item.room !== room))) {
            return 'interrupted'
          }
          const status: ChatStatus = item.status
          if (!isListening(status)) return status
          room = item.room ?? room
          const anchor = typeof item.anchor === 'string' ? item.anchor.trim().slice(0, 100) : undefined
          online = status === 'online'
          report({ room, status, anchor })
        } else if (online && item.type === 'comment') {
          const message = parseComment(item)
          if (message) receive(message)
        }
      }
    }
  } catch { return 'interrupted' }
  finally { await reader.cancel().catch(() => {}) }
  return 'interrupted'
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const timer = window.setTimeout(finish, ms)
    function finish() {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    signal.addEventListener('abort', finish, { once: true })
  })
}

export const douyinProvider: ChatProvider = {
  async subscribe(room, receive, signal, report) {
    const seen = new Set<string>()
    let attempts = 0
    while (!signal.aborted) {
      const result = await stream(room, message => {
        if (seen.has(message.id)) return
        seen.add(message.id)
        if (seen.size > 360) seen.delete(seen.values().next().value!)
        receive(message)
      }, signal, state => {
        room = state.room
        report?.(state)
      })
      if (signal.aborted) return
      // 只恢复意外断开的传输。平台限制、房间不存在、未开播等状态不反复重试。
      if (result !== 'interrupted' || attempts >= 2) {
        report?.({ room, status: result })
        return
      }
      report?.({ room, status: 'reconnecting' })
      await delay(++attempts * 3000, signal)
    }
  },
  async send() { throw new Error('抖音直播评论仅支持接收') },
}
