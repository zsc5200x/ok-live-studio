import { useEffect, useRef, useState, type DragEvent } from 'react'
import { ArrowDown, ArrowUp, Images, ChevronLeft, ChevronRight, Copy, Ellipsis, List, Pencil, Plus, Trash2, X } from 'lucide-react'
import { copyScene, newScene, visibleSource, type Scene } from '../core/model'
import { useStudio } from '../core/studio'
import { Actions, Avatar, Confirm, Heading, IconButton, MediaPicker, Modal, Thumb, Uploader } from './ui'

type Edit = { mode: 'add' } | { mode: 'edit' | 'remove'; scene: Scene }

function SceneCover({ cover, media }: { cover?: string; media?: string }) {
  const { library } = useStudio()
  if (cover?.startsWith('avatar:')) return <Avatar id={Number(cover.slice(7))} />
  return <Thumb media={library.find(cover ?? media)} />
}

function SceneForm({ edit, cancel }: { edit: Edit; cancel: () => void }) {
  const { prefs, patch, library, notify, updateScene } = useStudio()
  const active = edit.mode === 'add' ? undefined : edit.scene
  const [name, setName] = useState(active?.name ?? '')
  const [media, setMedia] = useState('dusk')
  const [cover, setCover] = useState(active?.cover)
  const [showCovers, setShowCovers] = useState(false)
  const [error, setError] = useState('')
  function submit() {
    if (!name.trim()) { setError('请填写场景名称'); return }
    if (active) {
      updateScene({ ...active, name: name.trim(), cover })
      notify('场景已更新')
    } else {
      const next = newScene(name.trim(), media, library.find(media)?.type === 'video' ? 'video' : 'background', cover)
      patch({ scenes: [...prefs.scenes, next], current: next.id })
      notify('已添加并切换到' + next.name)
    }
    cancel()
  }
  return <Modal title={active ? '编辑场景' : '添加场景'} onClose={cancel}>
    <form className="form" onSubmit={e => { e.preventDefault(); submit() }}>
      <label className="field">场景名称
        <input data-initial maxLength={20} value={name} onChange={e => setName(e.target.value)} placeholder="输入场景名称" />
      </label>
      {!active && <div className="field">场景画面<MediaPicker value={media} onChange={setMedia} /></div>}
      <div className="field">场景封面
        <div className="cover-editor">
          <div className="cover"><SceneCover cover={cover} media={active ? visibleSource(active)?.media : media} /></div>
          <Uploader types={['image']} label="上传场景封面" onAsset={item => setCover(item.id)} />
          <IconButton label="选择预设封面" aria-expanded={showCovers} onClick={() => setShowCovers(!showCovers)}><Images /></IconButton>
          {cover && <IconButton label="恢复自动封面" onClick={() => setCover(undefined)}><X /></IconButton>}
        </div>
        {showCovers && <div className="avatar-grid cover-options">
          {Array.from({ length: 9 }, (_, i) => <button key={i} type="button" aria-label={'预设封面 ' + (i + 1)}
            aria-pressed={cover === 'avatar:' + i} onClick={() => { setCover('avatar:' + i); setShowCovers(false) }}>
            <Avatar id={i} />
          </button>)}
        </div>}
        <small>默认跟随场景画面，单独设置封面只修改缩略图。</small>
      </div>
      {error && <p role="alert" className="error-text">{error}</p>}
      <Actions cancel={cancel} confirm={active ? '保存修改' : '添加场景'} />
    </form>
  </Modal>
}

export default function SceneManager() {
  const { prefs, scene, patch, chooseScene, notify, dialog, open, close } = useStudio()
  const [page, setPage] = useState(0)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [menu, setMenu] = useState(false)
  const [over, setOver] = useState('')
  const dragging = useRef('')
  const menuRef = useRef<HTMLDivElement>(null)
  const scenes = prefs.scenes
  const numPages = Math.ceil(scenes.length / 5)
  const currentPage = Math.min(page, numPages - 1)
  const tiles = scenes.slice(currentPage * 5, currentPage * 5 + 5)
  const chosen = scenes.findIndex(s => s.id === scene.id)
  useEffect(() => { setPage(Math.floor(chosen / 5)) }, [chosen])
  useEffect(() => {
    if (!menu) return
    const dismiss = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', key) }
  }, [menu])

  function move(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || to >= scenes.length) return
    const next = [...scenes]
    next.splice(to, 0, ...next.splice(from, 1))
    patch({ scenes: next })
    notify('场景顺序已更新')
  }
  function dragProps(item: Scene) {
    return {
      draggable: true,
      onDragStart(e: DragEvent) {
        dragging.current = item.id
        e.dataTransfer.setData('text/plain', item.id)
        e.dataTransfer.effectAllowed = 'move'
      },
      onDragOver(e: DragEvent) {
        if (!dragging.current) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setOver(item.id)
      },
      onDrop(e: DragEvent) {
        e.preventDefault()
        const from = scenes.findIndex(s => s.id === dragging.current)
        move(from, scenes.indexOf(item))
        dragging.current = ''; setOver('')
      },
      onDragEnd() { dragging.current = ''; setOver('') },
    }
  }
  function duplicate(item: Scene) {
    const dup = copyScene(item)
    const next = [...scenes]
    next.splice(next.indexOf(item) + 1, 0, dup)
    patch({ scenes: next, current: dup.id })
    setMenu(false)
    notify('已复制场景')
  }
  function remove(item: Scene) {
    if (scenes.length === 1) { notify('需要保留至少一个场景'); return }
    const next = scenes.filter(s => s.id !== item.id)
    patch({ scenes: next, current: item.id === scene.id ? next[Math.max(0, chosen - 1)].id : scene.id })
    setEdit(null)
    notify('场景已删除')
  }
  function request(action: Edit) {
    setMenu(false)
    if (action.mode === 'remove' && scenes.length === 1) { notify('需要保留至少一个场景'); return }
    setEdit(action)
  }

  return <section className="module scenes" aria-label="场景管理">
    <Heading title="场景管理">
      {numPages > 1 && <div className="pagination">
        <IconButton label="上一页场景" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft /></IconButton>
        {currentPage + 1}/{numPages}
        <IconButton label="下一页场景" disabled={currentPage + 1 === numPages} onClick={() => setPage(currentPage + 1)}><ChevronRight /></IconButton>
      </div>}
      <IconButton label="全部场景" onClick={() => open('scenes')}><List /></IconButton>
    </Heading>
    <div className="scene-grid">
      {tiles.map((item, i) =>
        <button key={item.id} type="button" className={'scene-tile tile-' + i + (over === item.id ? ' drop' : '')}
          aria-pressed={item.id === scene.id} title={item.name} aria-label={item.name}
          {...dragProps(item)} onClick={() => chooseScene(item.id)}
          onContextMenu={e => { e.preventDefault(); chooseScene(item.id); setMenu(true) }}>
          <SceneCover cover={item.cover} media={visibleSource(item)?.media} />
          <span className="tile-name">{item.name}</span>
        </button>)}
      <IconButton className="add-scene" label="添加场景" onClick={() => request({ mode: 'add' })}><Plus /></IconButton>
      <div className="scene-actions">
        {menu && <div className="float-menu" ref={menuRef}>
          <button onClick={() => request({ mode: 'edit', scene })}><Pencil />编辑场景</button>
          <button onClick={() => duplicate(scene)}><Copy />复制场景</button>
          <button onClick={() => { setMenu(false); open('scenes') }}><Ellipsis />全部场景</button>
        </div>}
        <IconButton label="删除当前场景" onClick={() => request({ mode: 'remove', scene })}><Trash2 /></IconButton>
      </div>
    </div>
    {dialog === 'scenes' && <Modal title="全部场景" wide onClose={close}>
      <p className="muted">拖动场景或使用箭头调整切换顺序。</p>
      <div className="scene-list">
        {scenes.map((item, i) => <div key={item.id} {...dragProps(item)} className={over === item.id ? 'drop' : ''}>
          <button className="scene-list-title" aria-pressed={item.id === scene.id} onClick={() => { chooseScene(item.id); close() }}>
            <div className="cover"><SceneCover cover={item.cover} media={visibleSource(item)?.media} /></div>
            <span>{item.name}</span>
          </button>
          <IconButton label={'上移' + item.name} onClick={() => move(i, i - 1)} disabled={!i}><ArrowUp /></IconButton>
          <IconButton label={'下移' + item.name} onClick={() => move(i, i + 1)} disabled={i === scenes.length - 1}><ArrowDown /></IconButton>
          <IconButton label={'编辑' + item.name} onClick={() => request({ mode: 'edit', scene: item })}><Pencil /></IconButton>
          <IconButton label={'复制' + item.name} onClick={() => duplicate(item)}><Copy /></IconButton>
          <IconButton label={'删除' + item.name} onClick={() => request({ mode: 'remove', scene: item })}><Trash2 /></IconButton>
        </div>)}
      </div>
      <div className="actions">
        <button className="btn subtle" onClick={() => request({ mode: 'add' })}><Plus />添加场景</button>
        <button className="btn primary" onClick={close}>完成</button>
      </div>
    </Modal>}
    {edit && (edit.mode === 'remove'
      ? <Confirm title="删除场景" label="确认删除" text={'将删除「' + edit.scene.name + '」及其素材设置，素材库中的文件会保留。'}
          cancel={() => setEdit(null)} onConfirm={() => remove(edit.scene)} />
      : <SceneForm edit={edit} cancel={() => setEdit(null)} />)}
  </section>
}
