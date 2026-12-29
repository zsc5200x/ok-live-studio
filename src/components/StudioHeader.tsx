import { useState } from 'react'
import { BookOpenText, Mic, FolderOpen, MessageCircle, ScanEye, SquarePen } from 'lucide-react'
import { useStudio } from '../core/studio'
import { ratios, type Ratio } from '../core/model'
import { mergeEdits } from '../core/preferences'
import { Actions, Avatar, IconButton, Modal, Select, Toggle } from './ui'
import MediaLibrary from './MediaLibrary'
import BrandMark from './BrandMark'

function Profile() {
  const { prefs, patch, close, notify } = useStudio()
  const [original] = useState(prefs.profile)
  const [name, setName] = useState(original.name)
  const [avatar, select] = useState(original.avatar)
  return <Modal title="主播资料" onClose={close}>
    <form className="form" onSubmit={e => {
      e.preventDefault()
      patch({ profile: mergeEdits(original, { name: name.trim(), avatar }, prefs.profile) })
      close(); notify('主播资料已更新')
    }}>
      <label className="field">主播昵称
        <input value={name} data-initial maxLength={12} onChange={e => setName(e.target.value)} />
      </label>
      <div className="field">选择头像<div className="avatar-grid">
        {Array.from({ length: 9 }, (_, i) => <button key={i} type="button" aria-label={'头像 ' + (i + 1)} aria-pressed={i === avatar}
          onClick={() => select(i)}><Avatar id={i} /></button>)}
      </div></div>
      <Actions cancel={close} confirm="保存资料" disabled={!name.trim()} />
    </form>
  </Modal>
}
function Preferences() {
  const { prefs, sync, patch, close, open } = useStudio()
  return <Modal title="工作台设置" onClose={close}>
    <p className="muted" role="status">{{
      local: '常用设置保存在当前浏览器中。',
      ready: '文案、场景、显示设置和 TTS 朗读参数已在本机浏览器间同步。',
      saving: '正在保存到本机工作台…',
      offline: '暂时无法连接本机工作台，将自动重试同步。',
    }[sync]}</p>
    {sync !== 'local' && <p className="muted">上传的素材、录制文件、评论连接和设备授权由各浏览器单独管理。腾讯云合成由发起页面确认，同一时间只由一个页面转发声音。</p>}
    <div className="settings-row">预览比例<Select label="选择预览比例" choices={Object.keys(ratios)} value={prefs.ratio}
      onChange={v => patch({ ratio: v as Ratio })} /></div>
    <div className="settings-row">画面适配<Select label="画面适配" choices={['填满画面', '完整显示']}
      value={prefs.fit === 'cover' ? '填满画面' : '完整显示'} onChange={v => patch({ fit: v === '填满画面' ? 'cover' : 'contain' })} /></div>
    <Toggle label="自动更新模拟数据" checked={prefs.running} onChange={running => patch({ running })} />
    <Toggle label="水平镜像" checked={prefs.mirror} onChange={mirror => patch({ mirror })} />
    <Toggle label="界面动效" checked={prefs.motion} onChange={motion => patch({ motion })} />
    <div className="actions">
      <button className="btn subtle" onClick={() => open('voiceOrb')}>语音球设置</button>
      <button className="btn subtle" onClick={() => open('mixer')}>混音设置</button>
      <button className="btn primary" onClick={close}>完成</button>
    </div>
  </Modal>
}
function HeaderEditor() {
  const { prefs, patch, close, notify } = useStudio()
  const [original] = useState(prefs.header)
  const [title, setTitle] = useState(original.title)
  const [subtitle, setSubtitle] = useState(original.subtitle)
  return <Modal title="编辑顶部文字" onClose={close}>
    <form className="form" onSubmit={e => {
      e.preventDefault()
      if (!title.trim()) return
      patch({ header: mergeEdits(original, { title: title.trim(), subtitle: subtitle.trim() }, prefs.header) })
      close(); notify('顶部文字已更新')
    }}>
      <label className="field">主标题
        <input data-initial maxLength={28} value={title} onChange={e => setTitle(e.target.value)} />
      </label>
      <label className="field">副标题
        <input maxLength={36} value={subtitle} onChange={e => setSubtitle(e.target.value)} />
      </label>
      <Actions cancel={close} confirm="保存文字" disabled={!title.trim()} />
    </form>
  </Modal>
}
export default function StudioHeader() {
  const { prefs, open, dialog, close } = useStudio()
  return <header className="studio-header">
    <a className="skip-link" href="#top">跳到工作区</a>
    <div className="logo-column">
      <IconButton label="关于智能直播工作台" className="brand" onClick={() => open('about')}>
        <BrandMark />
      </IconButton>
    </div>
    <button type="button" className="header-artwork" aria-label="编辑顶部文字" title="编辑顶部文字" onClick={() => open('header')}>
      <span className="header-artwork-title">{prefs.header.title}</span>
      {prefs.header.subtitle && <span className="header-artwork-subtitle"><span>{prefs.header.subtitle}</span></span>}
    </button>
    {dialog === 'header' && <HeaderEditor />}
    {dialog === 'settings' && <Preferences />}
    {dialog === 'account' && <Profile />}
    {(dialog === 'library' || dialog === 'recordings') && <MediaLibrary key={dialog} />}
    {dialog === 'about' && <Modal title="智能直播工作台" onClose={close}>
      <p className="muted">这里可以实时预览窗口和分析声音。开始直播只会启动本机计时，不会对外推流。系统监测使用模拟数据。</p>
      <div className="help-row"><ScanEye /><span>在“素材来源”里点“捕获窗口”选择共享画面，点“声音来源”选择语音球跟随的输出设备。</span></div>
      <div className="help-row"><Mic /><span>下方粒子跟随混音器里的真人麦克风。也可点“开启收音”单独查看人声律动，不会开启直播转发。</span></div>
      <div className="help-row"><MessageCircle /><span>点击“直播评论”旁的设置图标，粘贴抖音直播间链接即可接收评论。模拟模式下发送的内容仅在当前页面显示。</span></div>
      <div className="help-row"><FolderOpen /><span>上传图片或视频可替换当前画面。在“场景切换设置”里打开“全部场景”可编辑和排序。</span></div>
      <div className="help-row"><ScanEye /><span>双击预览进入全屏，将鼠标移至画面上可调整比例。</span></div>
      <div className="help-row"><SquarePen /><span>点应用图标切换服务卡，点卡片、顶部或底部的文字即可编辑。在“直播控制”里点“批量编辑”可修改直播资料。</span></div>
      <div className="help-row"><BookOpenText /><span>录制后可在本地录像中回看和下载无声视频。</span></div>
      <div className="actions">
        <button className="btn subtle" onClick={() => open('library')}>打开素材库</button>
        <button className="btn subtle" onClick={() => open('account')}>主播资料</button>
        <button className="btn subtle" onClick={() => open('settings')}>工作台设置</button>
        <button className="btn primary" onClick={close}>返回工作台</button>
      </div>
    </Modal>}
  </header>
}
