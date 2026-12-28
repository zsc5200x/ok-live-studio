import { useState } from 'react'
import { Check, Link2, LockKeyhole, Radio, Unplug } from 'lucide-react'
import type { ChatConnection } from '../core/ports'
import { chatStatusText, isListening } from '../core/douyin'
import { parseDouyinRoom, roomIdPattern } from '../core/douyinRoom'
import { Modal } from './ui'

type Props = {
  feed: ChatConnection | null
  onClose: () => void
  connect: (room: string) => void
  disconnect: () => void
  simulate: () => void
}

export default function CommentSettings({ feed, onClose, connect, disconnect, simulate }: Props) {
  const [value, setValue] = useState(() => {
    if (!feed) return ''
    return roomIdPattern.test(feed.room) ? 'https://live.douyin.com/' + feed.room : feed.room
  })
  const room = parseDouyinRoom(value)
  const active = feed && isListening(feed.status)
  const same = feed && feed.room === room
  const invalid = value.trim().length > 0 && !room
  const action = !same ? (active ? '更换直播间' : '连接直播间') : active ? '完成' : '重新连接'

  return <Modal title="直播评论设置" onClose={onClose}>
    {location.protocol === 'file:' ? <>
      <p className="muted">接收抖音评论需要本机工作台服务。单文件版可以继续使用模拟评论。</p>
      <div className="actions">
        <button type="button" className="btn subtle" onClick={onClose}>关闭设置</button>
        <a className="btn primary" href="http://127.0.0.1:5173/" target="_blank" rel="noreferrer">打开本机工作台</a>
      </div>
    </> : <form className="comment-settings" onSubmit={e => {
      e.preventDefault()
      if (!room) return
      if (!(active && same)) connect(room)
      onClose()
    }}>
      <div className="room-field">
        <label htmlFor="douyin-link">抖音直播间链接</label>
        <span><LockKeyhole />只读</span>
      </div>
      <div className="room-input">
        <Link2 />
        <input data-initial id="douyin-link" type="text" autoComplete="off" autoCapitalize="none" spellCheck={false}
          aria-describedby="room-hint" aria-invalid={invalid} maxLength={4096}
          placeholder="粘贴直播间链接或房间号" enterKeyHint="go" value={value}
          onChange={e => setValue(e.target.value)} />
      </div>
      <div id="room-hint" className="room-hint" aria-live="polite" data-invalid={invalid}>
        {invalid ? '请输入有效的抖音直播间链接或数字房间号'
          : room ? roomIdPattern.test(room) ? <><Check />已识别房间 <bdi>{room}</bdi></>
            : <><Check />已识别抖音短链接，连接时解析房间</>
            : '也可以直接粘贴包含直播间链接的抖音分享文案。'}
      </div>
      <div className="room-source">
        <Radio />
        <div>
          <strong>{feed ? (feed.anchor || '抖音直播间') : '当前使用模拟评论'}</strong>
          <p>{feed ? feed.status === 'online' ? '已连接 · 仅接收观众文字评论' : chatStatusText[feed.status][1]
            : '连接后只显示直播间评论，随时可以切回模拟。'}</p>
        </div>
        {feed && <button type="button" onClick={() => { simulate(); onClose() }}>切回模拟</button>}
      </div>
      <div className="actions">
        {active ? <button type="button" className="btn destructive" onClick={() => { disconnect(); onClose() }}>
          <Unplug />断开连接</button> : <button type="button" className="btn subtle" onClick={onClose}>取消</button>}
        {same && feed.status === 'online' && <button type="button" className="btn subtle"
          title="保留当前评论列表，重新连接本直播间" onClick={() => { connect(feed.room); onClose() }}>重连</button>}
        <button className="btn primary" disabled={!room} type="submit">{action}</button>
      </div>
    </form>}
  </Modal>
}
