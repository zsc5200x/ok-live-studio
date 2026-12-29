import { useState } from 'react'
import { Aperture, ChevronLeft, ChevronRight, Clapperboard, Eye, EyeOff, Globe2, Image, Layers3, LockKeyhole, LockKeyholeOpen, Monitor, Pencil, Plus, Repeat2, Square, Trash2 } from 'lucide-react'
import { kinds, newSource, updateSource, type Kind, type Source } from '../core/model'
import { useStudio } from '../core/studio'
import { Actions, Confirm, Heading, IconButton, MediaPicker, Modal, Toggle } from './ui'
import SpeechTile from './SpeechTile'
import { OrbSourceTile } from './OrbSource'

const glyph = { camera: Aperture, video: Clapperboard, desktop: Monitor, image: Image, browser: Globe2, background: Layers3 }
const tips: Record<Kind, string> = {
  camera: '使用本地画面模拟摄像头，不会开启设备。',
  video: '可使用本地视频循环播放，也可以选择静态画面排练。',
  image: '选择图片作为当前场景的画面。',
  desktop: '在此选择备用画面。点“素材来源”中这张卡片的名称即可选择共享窗口。',
  browser: '在此选择备用画面。要显示实时网页，请点“素材来源”里的“捕获窗口”，再选择浏览器标签页。',
  background: '选择图片或视频作为场景背景。',
}

function Editor({ initial, cancel, remove, onAdded }: {
  initial?: Source; cancel: () => void; remove: (s: Source) => void; onAdded: (s: Source) => void
}) {
  const { updateScene, scene, notify } = useStudio()
  const [form, setForm] = useState(initial ?? (() => newSource('image')))
  const patch = (partial: Partial<Source>) => setForm(old => ({ ...old, ...partial }))
  function submit() {
    updateScene(updateSource(scene, { ...form, name: form.name.trim() }, form.visible && form.enabled))
    if (!initial) onAdded(form)
    cancel()
    notify(initial ? '素材来源已更新' : '已添加素材来源')
  }
  return <Modal title={initial ? '编辑素材来源' : '添加素材来源'} onClose={cancel}>
    <form className="form" onSubmit={e => { e.preventDefault(); submit() }}>
      {!initial && <div className="chips">
        {(Object.keys(kinds) as Kind[]).map(k => <button key={k} type="button" aria-pressed={form.kind === k}
          onClick={() => setForm(newSource(k))}>{kinds[k]}</button>)}
      </div>}
      <label className="field">素材名称
        <input data-initial maxLength={16} value={form.name} onChange={e => patch({ name: e.target.value })} />
      </label>
      <div className="field">
        <span>{kinds[form.kind]}画面</span>
        <small>{tips[form.kind]}</small>
        <MediaPicker value={form.media} imageOnly={form.kind === 'image'} onChange={media => patch({ media })} />
      </div>
      <div>
        <Toggle label="启用素材" checked={form.enabled} onChange={enabled => patch({ enabled })} />
        <Toggle label="显示在画面最上方" checked={form.visible} onChange={visible => patch({ visible })} />
        <Toggle label="锁定素材" checked={form.locked} onChange={locked => patch({ locked })} />
      </div>
      <Actions cancel={cancel} disabled={!form.name.trim()} confirm={initial ? '保存修改' : '添加素材'}>
        {initial && <button className="btn destructive" type="button" onClick={() => remove(initial)}><Trash2 />删除</button>}
      </Actions>
    </form>
  </Modal>
}

function sourceCards(sources: Source[]) {
  // 固定两个工作台入口，只重排卡片，不改变场景图层或用户编辑过的摄像头。
  const backdrop = sources.slice(0, 6).find(item => item.kind === 'background' &&
    item.name === kinds.background && !item.locked && item.enabled && item.visible &&
    (item.media === 'dusk' || item.media === 'standby'))
  const cards: (Source | 'orbSource' | 'speech')[] = sources.filter(item => item !== backdrop)
  const camera = cards.findIndex(item => typeof item !== 'string' && item.kind === 'camera')
  if (camera >= 0 && camera < 4) cards.splice(4, 0, ...cards.splice(camera, 1))
  cards.splice(1, 0, 'orbSource')
  cards.splice(5, 0, 'speech')
  return cards
}

export default function SourceManager() {
  const { scene, source, updateScene, notify, capture, orbAudio } = useStudio()
  const [editing, edit] = useState<Source | 'new'>()
  const [removing, remove] = useState<Source>()
  const [page, setPage] = useState(0)
  // 同一场景可添加多张桌面卡片，共享操作只跟随发起选择的那张卡片。
  const [windowSource, setWindowSource] = useState<string>()
  const picking = capture.pending === 'window'
  const captureId = capture.video || picking ? windowSource : undefined
  const cards = sourceCards(scene.sources)
  const numPages = Math.ceil(cards.length / 6)
  const current = Math.max(0, Math.min(page, numPages - 1))
  function pickWindow(item: Source) {
    if (item.locked) { notify('请先解锁' + item.name); return }
    setWindowSource(item.id)
    void capture.start('window', undefined, !orbAudio.device)
  }
  function stopWindow() {
    capture.stopWindow()
    notify('已停止捕获，已恢复场景画面')
  }
  function change(item: Source, field: 'enabled' | 'visible' | 'locked') {
    if (field !== 'locked' && item.locked) { notify('请先解锁' + item.name); return }
    const value = field === 'visible' ? !(item.enabled && item.visible) : !item[field]
    const updated = { ...item, [field]: value }
    if (field === 'visible' && value) updated.enabled = true
    if (field === 'enabled' && value) updated.visible = true
    updateScene(updateSource(scene, updated, field !== 'locked' && value))
    const verb = { enabled: value ? '已启用' : '已停用', visible: value ? '已显示' : '已隐藏', locked: value ? '已锁定' : '已解锁' }
    notify(verb[field] + item.name)
  }
  function drop(item: Source) {
    if (item.id === captureId) capture.stopWindow()
    updateScene({ ...scene, sources: scene.sources.filter(s => s.id !== item.id), layers: scene.layers.filter(id => id !== item.id) })
    edit(undefined); remove(undefined)
    notify('已移除素材来源')
  }
  return <section className="module sources" aria-label="素材来源">
    <Heading title="素材来源">
      {numPages > 1 && <div className="pagination">
        <IconButton label="上一页素材" onClick={() => setPage(current-1)} disabled={!current}><ChevronLeft /></IconButton>
        {current+1}/{numPages}
        <IconButton label="下一页素材" onClick={() => setPage(current+1)} disabled={current + 1 === numPages}><ChevronRight /></IconButton>
      </div>}
      <IconButton label="添加素材来源" onClick={() => edit('new')}><Plus /></IconButton>
    </Heading>
    <div className="source-grid">
      {!scene.sources.length && <button className="empty-source" onClick={() => edit('new')}><Plus />添加素材来源</button>}
      {cards.slice(current*6,current*6+6).map(item => {
        if (item === 'orbSource') return <OrbSourceTile key="orbSource" />
        if (item === 'speech') return <SpeechTile key="speech" />
        const Icon = glyph[item.kind]
        const canCapture = item.kind === 'desktop' && (!captureId || captureId === item.id)
        const sharing = !!capture.video && item.id === captureId
        const action = sharing ? '更换窗口' : '捕获窗口'
        const customName = canCapture && !sharing && item.name !== kinds.desktop
        const isTop = sharing || (!capture.video && item.id === source?.id)
        const visible = item.visible && item.enabled
        const editItem = () => item.locked ? notify('请先解锁' + item.name) : edit(item)
        return <div className={'source-tile ' + item.kind + (isTop ? ' current' : '')} key={item.id} data-enabled={item.enabled} data-sharing={sharing}>
          <div className="source-line">
            {canCapture ? <button type="button" className="source-name capture-window" disabled={!!capture.pending}
              aria-label={customName ? action + ' · ' + item.name : action} aria-busy={picking}
              title={item.name + (sharing ? ' · 重新选择共享窗口' : orbAudio.device ? ' · 捕获窗口画面，保留语音球的声音来源' : ' · 选择窗口、标签页或屏幕，可同时共享音频')}
              onClick={() => pickWindow(item)}>
              <span>{picking ? '选择中' : customName ? item.name : action}</span>
              {sharing && <Repeat2 />}
            </button> : <button className="source-name" title={item.name + (isTop ? ' · 当前画面' : '')}
              aria-label={'编辑' + item.name} onClick={editItem}><span>{item.name}</span><Pencil /></button>}
            {!sharing && <IconButton label={(visible ? '隐藏' : '显示') + item.name} aria-pressed={visible} onClick={() => change(item, 'visible')}>
              {visible ? <Eye /> : <EyeOff />}
            </IconButton>}
          </div>
          {sharing ? <div className="source-line">
            <button type="button" className="source-name stop-window" onClick={stopWindow}>
              <span>停止捕获</span><Square />
            </button>
          </div> : <div className="source-line lower">
            <IconButton label={(item.locked ? '解锁' : '锁定') + item.name} aria-pressed={item.locked} onClick={() => change(item, 'locked')}>
              {item.locked ? <LockKeyhole /> : <LockKeyholeOpen />}
            </IconButton>
            <div className="source-extra">
              <IconButton label={'修改' + item.name} onClick={editItem}><Pencil /></IconButton>
              <IconButton label={'删除' + item.name} onClick={() => item.locked ? notify('请先解锁' + item.name) : remove(item)}><Trash2 /></IconButton>
            </div>
            <IconButton className="enable" label={(item.enabled ? '停用' : '启用') + item.name}
              aria-pressed={item.enabled} onClick={() => change(item, 'enabled')}><Icon /><i /></IconButton>
          </div>}
        </div>
      })}
    </div>
    {editing && <Editor initial={editing === 'new' ? undefined : editing} cancel={() => edit(undefined)} remove={remove}
      onAdded={item => setPage(Math.floor(sourceCards([...scene.sources, item]).indexOf(item) / 6))} />}
    {removing && <Confirm title="删除素材来源" label="确认删除"
      text={'将从「' + scene.name + '」移除「' + removing.name + '」，本地素材文件会保留。'}
      cancel={() => remove(undefined)} onConfirm={() => drop(removing)} />}
  </section>
}
