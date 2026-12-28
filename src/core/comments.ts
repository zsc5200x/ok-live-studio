import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { uid, type Message, type Preferences } from './model'
import type { ServiceApp } from './services'
import { integrations, type ChatConnection } from './ports'
import { roomIdPattern } from './douyinRoom'
import { commentNarration } from './commentNarration'

// 排练消息和直播平台沿用同一套 Message 结构，不写入个人设置。
const viewers = ['青柠', '小北', '七月', '松果', '阿哲', '小满', '星河', '海盐', '南风']
const questions: Record<ServiceApp, string[]> = {
  chatgpt: [
    '安装需要多久呀？', '怎么把文件发给它？', '手机和电脑能同步吗？', '能演示一下看图吗？',
    '安装完要重启吗？', '能直接上传表格吗？', '对话记录在哪找？', '怎么开启语音对话？',
    '一直重连要怎么处理？', '能帮我读文档吗？', '怎么开一个新对话？', '想看看怎么整理笔记',
  ],
  uu: [
    '两台电脑要都装吗？', '手机怎么连接电脑？', '画质在哪里调呀？', '远程能听到声音吗？',
    '能演示下横屏吗？', '平板也能连吗？', '怎么切换显示器？', '卡顿要先调哪一项？',
    '怎么结束这次连接？', '清晰度可以自己选吗？', '怎么调出键盘呀？', '鼠标怎么右键呢？',
  ],
  claude: [
    '怎么把文章改短一点？', '长文档能一起读吗？', '能示范一下写提纲吗？', '怎么让语气自然些？',
    '可以用中文提问吗？', '能把段落重新排序吗？', '怎么对比两版文案？', '想看看如何修改标题',
    '能提取会议要点吗？', '哪里可以传文档？', '能帮忙检查错字吗？', '能演示一下续写吗？',
  ],
  gemini: [
    '能看懂手写笔记吗？', '多张图怎么一起传？', '可以帮我看图表吗？', '手机也能识图吗？',
    '怎么提取图里的文字？', '能对比两张照片吗？', '长文可以做成表格吗？', '想看图片翻译',
    '怎么整理多份资料？', '能识别截图吗？', '图片可以放大看吗？', '能把数据分组吗？',
  ],
}
const chat = [
  '刚进来，讲到哪了？', '画面挺清楚的', '这一步跟上了', '刚才那招好实用',
  '我也来试试 👋', '刚才那一步在哪点？', '声音很清楚', '这下看懂了，谢谢',
  '第一次来，先学一下', '可以慢一点吗', '刚好在找这个教程', '可以把窗口放大点吗？',
  '我这边也找到了', '这一步能再演示一次吗？', '晚点还有演示吗？', '电脑上也试了一下',
  '这个小技巧记下了', '刚跟着操作了一遍', '有回放可以看吗？', '我去试试，等我一下',
]

const initialCount = 9
const commentLimit = 120
const interval = 5000

function viewerComment(index: number, app: ServiceApp, hostAvatar: number, time: number): Message {
  const pool = index % 2 ? chat : questions[app]
  const audienceSize = viewers.length - 1
  const slot = (index + Math.floor(index / audienceSize)) % audienceSize
  const avatar = slot >= hostAvatar ? slot + 1 : slot
  return {
    id: 'viewer-' + index, kind: 'normal', time, avatar, name: viewers[avatar],
    text: pool[Math.floor(index / 2) % pool.length],
  }
}

export function useSimulatedComments(app: ServiceApp, running: boolean, profile: Preferences['profile']) {
  const [messages, setMessages] = useState(() => {
    const now = Date.now()
    return Array.from({ length: initialCount }, (_, i) =>
      viewerComment(i, app, profile.avatar, now - (initialCount - 1 - i) * interval))
  })
  const next = useRef(initialCount)
  function receive(message: Message) {
    setMessages(history => [...history, message].slice(-commentLimit))
  }
  // 切换应用只影响接下来的提问，不重置计时器或已有记录。
  const tick = useEffectEvent(() => receive(viewerComment(next.current++, app, profile.avatar, Date.now())))
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(tick, interval)
    return () => clearInterval(timer)
  }, [running])

  function send(text: string) {
    receive({ ...profile, id: uid(), kind: 'own', time: Date.now(), text })
  }
  return { messages, send }
}

type Feed = ChatConnection & { messages: Message[]; total: number }
const lastRoomKey = 'ok-live-studio.comment-room'

function previousRoom(): Feed | null {
  try {
    const room = sessionStorage.getItem(lastRoomKey)
    if (room && roomIdPattern.test(room)) return { room, status: 'disconnected', messages: [], total: 0 }
  } catch { /* 禁用浏览器存储时仍可在本页连接。 */ }
  return null
}

export function useLiveComments(reader: { receive: (message: Message) => void; connected: (online: boolean) => void }) {
  const [feed, setFeed] = useState<Feed | null>(previousRoom)
  const current = useRef<AbortController | null>(null)

  function disconnect() {
    current.current?.abort()
    reader.connected(false)
    setFeed(previous => previous && { ...previous, status: 'disconnected', messages: [], total: 0 })
  }

  function simulate() {
    current.current?.abort()
    reader.connected(false)
    setFeed(null)
    try { sessionStorage.removeItem(lastRoomKey) } catch { /* 可选的本标签页记忆。 */ }
  }

  useEffect(() => {
    window.addEventListener('pagehide', disconnect)
    return () => {
      window.removeEventListener('pagehide', disconnect)
      current.current?.abort()
    }
  }, [])

  function connect(room: string) {
    current.current?.abort()
    reader.connected(false)
    const controller = new AbortController()
    current.current = controller
    const { signal } = controller
    // 同房间在线重连时保留列表，防止平台重复下发最近发言造成重复朗读。
    const resume = feed?.room === room && feed.status === 'online'
    const seen = resume ? new Set(feed.messages.map(entry => entry.id)) : null
    setFeed(resume ? { ...feed, status: 'reconnecting' } : { room, status: 'connecting', messages: [], total: 0 })
    const report = (connection: ChatConnection) => {
      if (signal.aborted) return
      reader.connected(connection.status === 'online')
      if (connection.status === 'online' || connection.status === 'offline') {
        try { sessionStorage.setItem(lastRoomKey, connection.room) } catch { /* 不影响订阅。 */ }
      }
      setFeed(previous => previous && {
        ...previous, ...connection, anchor: connection.anchor || previous.anchor,
      })
    }
    const provider = integrations.platform
    if (!provider) { report({ room, status: 'unavailable' }); return }

    // 高峰时将同一帧内的发言合并渲染，换房和关闭时丢弃旧订阅的待显示消息。
    const pending: Message[] = []
    let count = 0, timer = 0
    function flush() {
      timer = 0
      if (signal.aborted || !count) return
      const batch = pending.splice(0), received = count
      count = 0
      setFeed(previous => previous && {
        ...previous, total: previous.total + received, messages: previous.messages.concat(batch).slice(-commentLimit),
      })
    }
    signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
    void provider.subscribe(room, message => {
      if (signal.aborted || seen?.has(message.id)) return
      // 只给朗读队列拼接昵称，评论列表始终使用平台原文。
      const narration = commentNarration(message)
      if (narration) reader.receive({ ...message, text: narration })
      pending.push(message)
      if (pending.length > commentLimit) pending.shift()
      count++
      if (!timer) timer = window.setTimeout(flush, 60)
    }, signal, report).catch(() => report({ room, status: 'interrupted' }))
  }

  return { feed, connect, disconnect, simulate }
}
