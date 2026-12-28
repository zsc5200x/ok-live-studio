import { memo, useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, LoaderCircle, MessageCircle, Pause, Play, Radio, RotateCw, Send, Settings, X } from 'lucide-react'
import { useLiveComments, useSimulatedComments } from '../core/comments'
import { chatStatusText, isListening } from '../core/douyin'
import { hourMinute, type Message } from '../core/model'
import { useStudio } from '../core/studio'
import { Avatar, Heading, IconButton } from './ui'
import CommentSettings from './CommentSettings'

const CommentRow = memo(function CommentRow({ message, live }: { message: Message; live: boolean }) {
  const own = message.kind === 'own'
  return <div className="comment-row" data-own={own} data-color={message.avatar % 5} title={hourMinute(message.time)}>
    {live ? <span className="viewer-initial" aria-hidden="true">{Array.from(message.name)[0]}</span>
      : <Avatar id={message.avatar} />}
    <div className="comment-content">
      <bdi className="comment-name">{message.name}</bdi>
      {own && message.name !== '主播' && <small>主播</small>}
      <bdi className="comment-text">{message.text}</bdi>
    </div>
  </div>
})

export default function CommentPanel() {
  const { prefs, status, dialog, open, close, speech } = useStudio()
  const { feed, connect, disconnect, simulate } = useLiveComments(speech.reader)
  const [paused, setPaused] = useState(false)
  const [frozen, setFrozen] = useState<typeof feed>(null)
  const blocked = !prefs.running || status === 'paused'
  const playing = feed ? feed.status === 'online' && !frozen : !blocked && !paused
  const simulated = useSimulatedComments(prefs.services.selected, !feed && playing, prefs.profile)
  const shown = feed?.status === 'online' && frozen ? frozen : feed
  const messages = shown?.messages ?? simulated.messages
  const [draft, setDraft] = useState('')
  const [unread, setUnread] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const composing = useRef(false)
  const latest = messages.at(-1)?.id
  const total = shown?.total
  const previousTotal = useRef(0)

  function goToLatest() {
    following.current = true
    setUnread(0)
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }
  function changeSource(change: () => void) {
    setFrozen(null)
    composing.current = false
    following.current = true
    previousTotal.current = 0
    setUnread(0)
    change()
  }
  // 下播或关闭页面时释放暂停快照，以免旧消息留在已断开的列表中。
  useLayoutEffect(() => {
    if (feed?.status !== 'online') setFrozen(null)
  }, [feed?.status])
  // 翻阅历史时按实际到达的消息条数累计未读，回到底部后再自动跟随。
  useLayoutEffect(() => {
    const added = total === undefined ? 1 : Math.max(0, total - previousTotal.current)
    previousTotal.current = total ?? 0
    if (following.current) goToLatest()
    else setUnread(n => n + added)
  }, [latest, total])
  useLayoutEffect(() => {
    const box = list.current!
    let width = box.clientWidth, height = box.clientHeight
    function trackScroll() {
      // 换行导致的滚动事件可能先于尺寸通知，保留用户此前的跟随状态。
      if (box.clientWidth !== width || box.clientHeight !== height) return
      following.current = box.scrollHeight - height - box.scrollTop < 4
      if (following.current) setUnread(0)
    }
    const observer = new ResizeObserver(() => {
      width = box.clientWidth
      height = box.clientHeight
      if (following.current) goToLatest()
      else trackScroll()
    })
    box.addEventListener('scroll', trackScroll)
    observer.observe(box)
    return () => {
      box.removeEventListener('scroll', trackScroll)
      observer.disconnect()
    }
  }, [])

  const control = !prefs.running ? '已关闭自动更新模拟数据' : status === 'paused' ? '直播暂停中'
    : paused ? '继续模拟评论' : '暂停模拟评论'
  const count = unread > 99 ? '99+' : unread
  const showSettings = () => open('comments')
  const online = feed?.status === 'online'
  const listening = feed && isListening(feed.status)
  const pending = listening && !online && feed.status !== 'offline'
  const retry = () => { if (feed) changeSource(() => connect(feed.room)) }
  const stop = () => changeSource(disconnect)
  const label = feed ? chatStatusText[feed.status][0] : '模拟'
  const hint = feed && chatStatusText[feed.status][1]
  return <section className="module comments" aria-label="直播评论">
    <Heading title="直播评论">
      {unread > 0 && <button type="button" className="new-comments" aria-label={count + ' 条新评论'}
        onClick={() => { goToLatest(); list.current?.focus({ preventScroll: true }) }}>
        <ArrowDown />{count}<span>条新评论</span>
      </button>}
      <button className="comment-mode" type="button" data-playing={playing} data-status={feed?.status}
        aria-label="直播评论设置" title="直播评论设置" aria-description={label} aria-haspopup="dialog" onClick={showSettings}>
        {label}{(feed ? online && frozen : !playing) && <span>已暂停</span>}<Settings />
      </button>
      {!feed ? <IconButton label={control} disabled={blocked} onClick={() => setPaused(!paused)}>
        {playing ? <Pause /> : <Play />}
      </IconButton> : online
        ? <IconButton label={frozen ? '继续显示评论' : '暂停显示评论'} onClick={() => {
          speech.reader.freeze(!frozen)
          setFrozen(frozen ? null : feed)
        }}>
          {frozen ? <Play /> : <Pause />}
        </IconButton>
        : listening ? <IconButton label="断开直播间" onClick={stop}><X /></IconButton>
          : <IconButton label="重新连接直播间" onClick={retry}><RotateCw /></IconButton>}
    </Heading>
    <div className="comment-body">
      <div className="comment-log" ref={list} role="log" aria-label="评论列表" aria-relevant="additions"
        tabIndex={0} onKeyDown={e => {
          if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
          if (e.key !== 'Home' && e.key !== 'End') return
          // 直接定位首尾，防止浏览器的键盘滚动动画在发言后把列表往回拉。
          e.preventDefault()
          if (e.key === 'End') goToLatest()
          else {
            following.current = e.currentTarget.scrollHeight <= e.currentTarget.clientHeight
            e.currentTarget.scrollTop = 0
          }
        }}>
        {feed && !messages.length && <div className="comment-empty" role="status">
          {pending ? <LoaderCircle className="spin" /> : <MessageCircle />}
          <span>{frozen && online ? '已暂停显示评论' : hint}</span>
        </div>}
        {messages.map(message => <CommentRow key={message.id} message={message} live={!!feed} />)}
      </div>
      {feed ? <button type="button" className="comment-room" onClick={showSettings} title={feed.room}
        aria-label="查看或更换抖音直播间">
        <Radio /><bdi>{feed.anchor || feed.room}</bdi>
        <span>{online ? (frozen ? '待显示 ' + (feed.total - frozen.total) : '只读') : label}</span>
      </button> : <form className="comment-compose" onSubmit={e => {
        e.preventDefault()
        if (composing.current || !draft.trim()) return
        following.current = true
        simulated.send(draft.trim())
        setDraft('')
      }}>
        <input aria-label="输入评论" placeholder="说点什么…" maxLength={120} autoComplete="off" enterKeyHint="send"
          value={draft} onChange={e => setDraft(e.target.value)}
          onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }} />
        <button type="submit" title="发送本地评论" aria-label="发送评论" disabled={!draft.trim()}><Send /></button>
      </form>}
    </div>
    {dialog === 'comments' && <CommentSettings feed={feed} onClose={close}
      connect={room => changeSource(() => connect(room))} disconnect={stop} simulate={() => changeSource(simulate)} />}
  </section>
}
